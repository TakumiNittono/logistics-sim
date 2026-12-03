/**
 * 第2部：新しい困りごと（docs/07 §1〜4）
 *  - 返品：出荷した物の一部が戻ってくる。検品して良品は棚へ、不良は荷主へ。
 *  - 賞味期限：期限の近い物から出す（FEFO）。紙だと古い物が棚に残り、期限切れの物を出してしまう。
 *  - 繁忙期：月によって注文が増える。人を前もって手配する。
 *  - 法人出荷：ケースでまとめて、納品書をつけて、納品期限（1/3 ルール）を守る。
 * どれも「紙では回るが、量が増えると崩れる」→ WMS の機能で解ける、の順に体験させる。
 */
import { config, DAY, HOUR } from './config'
import { addBusinessDays, dayIndex, toDate } from './calendar'
import { record } from './billing'
import { changeSatisfaction } from './customers'
import { post } from './ledger'
import { card, notify, once } from './notify'
import { schedule } from './queue'
import * as rng from './rng'
import type { Customer, GameState, Order, Slot, StageLot, Worker } from './types'
import { b2cMinDays } from './cold'
import { addEffect, has, scanOn } from './wms'
import { newWorker } from './staff'

const P = config.part2

export function part2(s: GameState): boolean {
  return !!s.career?.part2
}

// ───────────── 繁忙期 ─────────────

export function peakOf(m: number): { mult: number; name: string } | null {
  return P.peaks.find((p) => p.m === m) ?? null
}

/** 今日の注文の倍率（第2部から） */
export function demandMult(s: GameState, t = s.time): number {
  if (!part2(s)) return 1
  return peakOf(toDate(t).m)?.mult ?? 1
}

/** 月初：来月が繁忙期なら知らせる */
export function peakNotice(s: GameState): void {
  if (!part2(s)) return
  const g = toDate(s.time)
  const next = peakOf((g.m % 12) + 1)
  if (next && once(s, `peak:${g.y}-${g.m}`, 0)) {
    notify(s, `来月は「${next.name}」。注文がいつもの約 ${next.mult} 倍になります。人の手配（パート・派遣）と、荷主への多めの入荷のお願いを今のうちに`, 'warn')
    card(s, 'peak')
  }
  const now = peakOf(g.m)
  if (now && once(s, `peakNow:${g.y}-${g.m}`, 0)) notify(s, `今月は「${now.name}」。注文が約 ${now.mult} 倍です`, 'info')
}

// ───────────── 派遣（繁忙期の助っ人） ─────────────

export function hireTemp(s: GameState, days: number): Worker {
  const t = P.temp
  post(s, '派遣会社への手数料', [['expRecruit', t.fee, 0], ['cash', 0, t.fee]], { tag: '採用費' })
  const n = s.staff.filter((w) => w.tempUntilT !== undefined).length + 1
  const start = addBusinessDays(dayIndex(s.time), 1) * DAY
  const w = newWorker(s, 'parttime', `派遣${n}`, start)
  w.tempUntilT = start + days * DAY
  w.color = '#8d6e63'
  s.staff.push(w)
  notify(s, `派遣の ${w.name}さんを ${days}日間お願いしました（時給 ${t.hourly.toLocaleString()}円・明日から）`, 'good')
  card(s, 'temp')
  return w
}

/** 期間が終わった派遣さんは来なくなる（毎朝） */
export function endTemps(s: GameState): void {
  for (const w of s.staff) if (w.tempUntilT !== undefined && w.firedT === null && s.time >= w.tempUntilT) w.firedT = s.time
}

// ───────────── 返品 ─────────────

/** 集荷の時：この注文が戻ってくるかを決めて予約する（中身は実際に送った物） */
export function maybeReturn(s: GameState, o: Order, c: Customer): void {
  if (!part2(s) || o.reship || o.b2b || !c.returnRate) return
  if (!rng.chance(s, c.returnRate + (s.tech?.prefetch ? 0.02 : 0))) return
  const lines = o.picked.map((p) => `${p.skuId}:${p.qty}`).join(',')
  if (!lines) return
  const at = s.time + rng.int(s, P.returns.daysMin, P.returns.daysMax) * DAY
  schedule(s, Math.floor(at / DAY) * DAY + 11 * HOUR + rng.int(s, 0, 4 * HOUR), 'returnArrive', { c: c.id, lines })
}

/** 返品が届いた：入荷場に「返品」の山として置く */
export function returnArrive(s: GameState, customerId: string, lines: string): void {
  const c = s.customers.find((x) => x.id === customerId)
  if (!c) return
  let cell = s.staging.reduce((a, l) => Math.max(a, l.cell + 1), 0)
  for (const part of lines.split(',')) {
    const [skuId, q] = part.split(':')
    const qty = Number(q)
    if (!s.skus[skuId] || !(qty > 0)) continue
    // 契約が終わった荷主の返品は、そのまま荷主へ転送（倉庫には入れない）
    if (c.status !== 'active') continue
    s.counters.unitsIn[skuId] = (s.counters.unitsIn[skuId] ?? 0) + qty
    const sku = s.skus[skuId]
    const lot: StageLot = {
      id: `lot${s.idSeq++}`, inboundId: `ret-${c.id}`, customerId: c.id, skuId, cases: 1, actual: qty, book: null,
      state: 'unchecked', cell: cell++, ret: true, t: s.time,
      exp: sku.shelfDays ? dayIndex(s.time) + Math.round(sku.shelfDays * 0.4) : undefined,
    }
    s.staging.push(lot)
    s.kpi.returns = (s.kpi.returns ?? 0) + qty
  }
  if (once(s, `ret:${c.id}`, dayIndex(s.time))) notify(s, `${c.name} の返品が届きました。検品して、良品は棚へ、不良は荷主へ返します`, 'info')
  card(s, 'returns')
}

/** 返品の検品にかかる時間（1 個あたり） */
export function returnInspectSec(s: GameState, w: Worker): number {
  return scanOn(s, w, 'returns') ? P.returns.inspectSecScan : P.returns.inspectSec
}

/**
 * 返品の検品が終わった：良品は棚入れ待ちに、不良は荷主へ返す（倉庫から出る）。
 * 紙だと、在庫に戻したことを帳簿に書き忘れることがある（棚にあるのに帳簿にない）。
 */
export function inspectReturn(s: GameState, w: Worker, lot: StageLot): void {
  const c = s.customers.find((x) => x.id === lot.customerId)!
  let good = 0
  for (let i = 0; i < lot.actual; i++) if (rng.chance(s, P.returns.goodRate)) good++
  const bad = lot.actual - good
  if (bad > 0) s.counters.unitsRemoved[lot.skuId] = (s.counters.unitsRemoved[lot.skuId] ?? 0) + bad
  const scan = scanOn(s, w, 'returns')
  if (scan) addEffect(s, 'returns', lot.actual * (P.returns.inspectSec - P.returns.inspectSecScan), P.returns.lostRate)
  const lost = !scan && rng.chance(s, P.returns.lostRate)
  lot.actual = good
  lot.book = lost ? 0 : good
  lot.state = 'checked'
  if (lost) s.kpi.returnsLost = (s.kpi.returnsLost ?? 0) + 1
  s.kpi.returnsDone = (s.kpi.returnsDone ?? 0) + good + bad
  record(s, c.id, 'returns', good + bad, (good + bad) * (c.returnFee ?? P.returns.fee))
  if (good === 0) {
    s.staging = s.staging.filter((l) => l !== lot)
  }
}

/** 毎朝：何日も手つかずの返品があると、荷主が困る（返品管理があれば自動で報告するので困らない） */
export function returnsBacklog(s: GameState): void {
  const today = dayIndex(s.time)
  const old = new Map<string, number>()
  for (const l of s.staging) {
    if (!l.ret || l.state !== 'unchecked' || s.time - (l.t ?? s.time) < P.returns.slowDays * DAY) continue
    old.set(l.customerId, (old.get(l.customerId) ?? 0) + 1)
  }
  if (has(s, 'returns')) return
  for (const [cid, n] of old) {
    const c = s.customers.find((x) => x.id === cid)
    if (!c || c.status !== 'active') continue
    // 紙だと「返品どうなった？」の問い合わせに答えられない
    if (once(s, `retslow:${cid}`, today)) {
      changeSatisfaction(c, -0.5)
      notify(s, `${c.name}：「返品の処理はどうなっていますか？」（${P.returns.slowDays}日以上 手つかずが ${n}件）`, 'warn')
    }
  }
}

// ───────────── 賞味期限 ─────────────

/** 入荷する物の期限（第2部から記録が始まる） */
export function inboundExp(s: GameState, skuId: string, arriveT: number): number | undefined {
  const sku = s.skus[skuId]
  if (!part2(s) || !sku.shelfDays) return undefined
  // 店舗向けの荷主には、メーカーも新しい物を送る（1/3 ルールを守れるように）
  const b2b = s.customers.find((c) => c.id === sku.customerId)?.b2b
  const lo = b2b ? 0.85 : P.expiry.freshMin
  const hi = b2b ? 0.97 : P.expiry.freshMax
  const f = lo + rng.next(s) * (hi - lo)
  return dayIndex(arriveT) + Math.round(sku.shelfDays * f)
}

/** その区画から、この注文に出してよいか（期限の残り） */
export function shippable(s: GameState, sl: Slot, o: Order): boolean {
  if (sl.exp === undefined || sl.exp === null) return true
  const left = sl.exp - dayIndex(s.time)
  if (o.b2b) {
    const sku = sl.skuId ? s.skus[sl.skuId] : null
    return left >= (sku?.shelfDays ?? 0) * P.expiry.b2bMinShare
  }
  const id = sl.skuId ?? sl.bookSkuId
  return left >= b2cMinDays(id ? s.skus[id] : null)
}

/**
 * 棚に入れる時の期限の記録。区画は「奥の古い層（exp・expQty 個）」と「手前の新しい層（exp2）」の 2 層で表す。
 * 新しい物を足すと手前に積まれる。3 つ目の期限は手前の層にまとめる（古い方に寄せる）。
 * 必ず actual を増やす前に呼ぶ。
 */
export function mergeExp(sl: Slot, exp: number | undefined | null, qty: number): void {
  // 空の棚に入れる時は、前に入っていた物の期限を消す（棚が空いた時に、入荷予定があって消し忘れていた）
  if (sl.actual <= 0) {
    sl.exp = null
    sl.expQty = 0
    sl.exp2 = null
  }
  if (exp === undefined || exp === null) return
  const cur = sl.exp
  if (sl.actual <= 0 || cur === undefined || cur === null) {
    sl.exp = exp
    sl.expQty = qty
    sl.exp2 = null
    return
  }
  const old = Math.min(sl.expQty ?? sl.actual, sl.actual)
  if (exp === cur) sl.expQty = old + qty
  else if (exp < cur) {
    // 足す物の方が古い（返品など）：古い層を入れ替え、今までの物は手前の層へ
    sl.exp2 = sl.exp2 == null ? cur : Math.min(sl.exp2, cur)
    sl.exp = exp
    sl.expQty = qty
  } else {
    sl.expQty = old
    sl.exp2 = sl.exp2 == null ? exp : Math.min(sl.exp2, exp)
  }
}

/**
 * 区画から q 個取り出す時、どの層から取るか。戻り値は取った物のいちばん古い期限。
 * 期限管理あり（FEFO）：奥の古い層から。なし：手前（新しい層）から取ってしまう → 古い物が残る。
 * 必ず actual を減らす前に呼ぶ。
 */
export function takeExp(s: GameState, sl: Slot, q: number): number | null | undefined {
  if (sl.exp === undefined || sl.exp === null || q <= 0) return sl.exp
  const old = Math.min(sl.expQty ?? sl.actual, sl.actual)
  const front = sl.actual - old
  let fromOld: number
  if (has(s, 'lot') || sl.exp2 == null || front <= 0) fromOld = Math.min(old, q)
  else fromOld = Math.max(0, q - front)
  const taken = fromOld > 0 ? sl.exp : (sl.exp2 ?? sl.exp)
  const leftOld = old - fromOld
  if (sl.actual - q <= 0) {
    sl.exp = null
    sl.expQty = 0
    sl.exp2 = null
    if (sl.rcv != null) sl.rcv = null
  } else if (leftOld <= 0) {
    sl.exp = sl.exp2 ?? sl.exp
    sl.expQty = sl.actual - q
    sl.exp2 = null
  } else sl.expQty = leftOld
  return taken
}

/**
 * 出荷した物の期限を確かめる（集荷の直前）。期限管理がないと、古すぎる物をそのまま出してしまう。
 * 一般のお客さん：期限が近い → 文句。法人：納品期限を過ぎている → 受け取り拒否で戻ってくる。
 */
export function checkShippedExpiry(s: GameState, o: Order, c: Customer): void {
  if (!part2(s)) return
  const today = dayIndex(s.time)
  let bad = false
  for (const p of o.picked) {
    const sku = s.skus[p.skuId]
    if (!sku.shelfDays || p.exp === undefined || p.exp === null) continue
    const left = p.exp - today
    if (o.b2b ? left < sku.shelfDays * P.expiry.b2bMinShare : left < b2cMinDays(sku)) bad = true
  }
  if (!bad) return
  if (o.b2b) {
    // 店の受け入れで拒否される → まるごと戻ってくる
    s.kpi.b2bRejected = (s.kpi.b2bRejected ?? 0) + 1
    changeSatisfaction(c, -4)
    const lines = o.picked.map((p) => `${p.skuId}:${p.qty}`).join(',')
    schedule(s, s.time + 2 * DAY, 'returnArrive', { c: c.id, lines })
    notify(s, `${c.name}：納品先の店で「納品期限（1/3 ルール）を過ぎている」と受け取りを断られました。全部戻ってきます`, 'bad')
    card(s, 'oneThird')
    return
  }
  if (!rng.chance(s, P.expiry.complainRate)) return
  s.kpi.expiryComplaints = (s.kpi.expiryComplaints ?? 0) + 1
  s.progress.incidents++
  changeSatisfaction(c, -3)
  post(s, `${c.name}：期限の近い商品を送ったお詫び（クーポン代）`, [['expMisship', 500, 0], ['cash', 0, 500]], { tag: '誤出荷の対応' })
  if (once(s, `expc:${c.id}`, today)) notify(s, `${c.name} のお客さんから「賞味期限ぎりぎりの商品が届いた」と苦情。古い物が棚に残っています`, 'bad')
  card(s, 'fefo')
}

/**
 * 毎朝：期限の見回り。
 * 期限管理あり → 出荷できなくなる 1 週間前に荷主へ連絡して返す（損なし。防いだミスに数える）。
 * 期限管理なし → 期限が切れた物は、見つけた時（ピッキング・棚卸）に廃棄。弁償の半分を負担。
 */
export function expirySweep(s: GameState): void {
  if (!part2(s)) return
  const today = dayIndex(s.time)
  const lotOn = has(s, 'lot')
  let returned = 0
  for (const sl of Object.values(s.slots)) {
    if (sl.exp === undefined || sl.exp === null || sl.actual <= 0 || !sl.skuId) continue
    const sku = s.skus[sl.skuId]
    if (!sku.shelfDays) continue
    const left = sl.exp - today
    if (lotOn && left < b2cMinDays(sku) + 7 && sl.outgoing === 0 && sl.incoming === 0) {
      // 荷主に返す（倉庫から出る）
      s.counters.unitsRemoved[sl.skuId] = (s.counters.unitsRemoved[sl.skuId] ?? 0) + sl.actual
      returned += sl.actual
      addEffect(s, 'lot', 0, Math.max(1, Math.round(sl.actual / 3)))
      s.kpi.expired = (s.kpi.expired ?? 0) + sl.actual
      if (sl.bookSkuId === sl.skuId) sl.book = Math.max(0, sl.book - sl.actual)
      sl.actual = 0
      sl.skuId = null
      sl.exp = null
      sl.expQty = 0
      sl.exp2 = null
      if (sl.rcv != null) sl.rcv = null
      if (sl.book <= 0) {
        sl.book = 0
        sl.bookSkuId = null
      }
    } else if (!lotOn && left < 0 && sl.outgoing === 0 && sl.incoming === 0 && rng.chance(s, 0.15)) {
      // 誰かが気づいて、奥の期限切れの層だけ捨てる（気づくまでに時間がかかる）
      const c = s.customers.find((x) => x.id === sku.customerId)
      const n = Math.min(sl.expQty ?? sl.actual, sl.actual)
      const loss = Math.round((n * sku.value) / 2)
      s.counters.unitsRemoved[sl.skuId] = (s.counters.unitsRemoved[sl.skuId] ?? 0) + n
      s.kpi.expired = (s.kpi.expired ?? 0) + n
      if (loss > 0) post(s, `期限切れの商品 ${sku.name} ${n}個を廃棄（荷主と半分ずつ負担）`, [['expCompensation', loss, 0], ['cash', 0, loss]], { tag: '商品の弁償' })
      if (c) changeSatisfaction(c, -2)
      if (once(s, `expired:${sku.customerId}`, today)) notify(s, `棚の奥で期限切れの ${sku.name} が見つかり、廃棄しました（${loss.toLocaleString()}円を負担）。手前の新しい物から取っていて、古い物が残っていました`, 'bad')
      card(s, 'fefo')
      // 捨てたのは帳簿に書かない（紙）→ 帳簿は多いまま。在庫のズレの原因にもなる
      sl.actual -= n
      if (sl.actual <= 0) {
        sl.skuId = null
        sl.exp = null
        sl.expQty = 0
        sl.exp2 = null
      } else {
        sl.exp = sl.exp2 ?? null
        sl.expQty = sl.actual
        sl.exp2 = null
      }
    }
  }
  if (returned > 0 && once(s, 'lotret', today)) notify(s, `期限管理：出荷期限が近い ${returned}個を荷主へ返しました（荷主にはひと月前から知らせ済み）`, 'info')
}

// ───────────── 法人出荷 ─────────────

/** 法人の注文：何行もあって、ケース単位 */
export function b2bLines(s: GameState, c: Customer): Order['lines'] {
  const skus = c.skuIds.map((id) => s.skus[id])
  const n = rng.int(s, 3, 8)
  const lines: Order['lines'] = []
  for (let i = 0; i < n; i++) {
    const sku = rng.weighted(s, skus, (x) => x.weight)
    if (lines.some((l) => l.skuId === sku.id)) continue
    lines.push({ skuId: sku.id, qty: sku.unitsPerCase * rng.int(s, 1, 2) })
  }
  return lines
}

/** 法人の注文の書類（納品書・出荷案内）の時間 */
export function b2bPaperSec(s: GameState): number {
  if (has(s, 'b2b')) {
    addEffect(s, 'b2b', P.b2b.paperSec - P.b2b.paperSecWms)
    return P.b2b.paperSecWms
  }
  return P.b2b.paperSec
}

export const HOURLY_TEMP = P.temp.hourly
