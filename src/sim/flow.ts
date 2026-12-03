/** 毎日・毎月の出来事、注文と入荷の発生、トラック */
import { config, DAY, HOUR } from './config'
import { dayIndex, daysInMonth, isBusinessDay, monthKey, nextBusinessDay, secOfDay, toDate } from './calendar'
import { baseFees, issueInvoices, postRecords, record } from './billing'
import { changeSatisfaction, replenish } from './customers'
import { cash, plForMonth } from './ledger'
import { monthlyCredit } from './funding'
import { dailyCycle, monthlyFee } from './wms'
import { fiscalYearEnd, monthEndCosts } from './finance'
import { card, notify, once } from './notify'
import { checkProgress, monthCards } from './progress'
import { schedule } from './queue'
import * as rng from './rng'
import type { ClientMonth, Customer, GameState, Kpi, MonthStat, Order, StageLot } from './types'
import { resetMonthHours } from './staff'
import { dispatchWork, retryBackorders } from './work'
import { slotsByCustomer, orderById } from './warehouse'
import { b2bLines, demandMult, endTemps, expirySweep, part2, peakNotice, peakOf, returnsBacklog } from './part2'
import { accuracy, checkForecast, planPartTime, planRelocations, replenishMult } from './ai'
import { checkRank, judgeChallenges, newChallenges } from './career'
import { compact } from './compact'
import { carrierOf, asnNo, orderNo } from './codes'
import { trail, tx, wmsOn } from './trace'
import { isMonday, weeklyVoices } from './voices'
import { ERAS, eraOf, techMonth, techWorks } from './tech'
import { interceptOrder, officeDay, officeNight } from './office'

const SH = config.staff.shift

export function emptyKpi(): Kpi {
  return {
    ordersShipped: 0, onTime: 0, late: 0, misShip: 0, caughtAtCheck: 0, shortageFound: 0, stocktakeDiff: 0, backorders: 0,
    workSec: { walk: 0, search: 0, pick: 0, pack: 0, inspect: 0, putaway: 0, other: 0 },
    laborHours: 0, overtimeHours: 0, unitsShipped: 0, unitsInspected: 0,
    returns: 0, returnsDone: 0, returnsLost: 0, expired: 0, expiryComplaints: 0, b2bOrders: 0, b2bRejected: 0, aiMiss: 0, peakLate: 0, waitSec: 0,
  }
}

/** その日の出来事を予約する（fromT より後のものだけ）。pt：AI の人員計画で変えたパートの時間 */
export function scheduleDay(s: GameState, day: number, fromT: number, pt: { start: number; end: number } | null = null): void {
  const at = (sec: number, kind: Parameters<typeof schedule>[2], data?: Parameters<typeof schedule>[3]) => {
    const t = day * DAY + sec
    if (t > fromT) schedule(s, t, kind, data)
  }
  if (isBusinessDay(day)) {
    at(SH.start, 'shiftStart')
    at(pt?.start ?? config.staff.parttime.start, 'partStart')
    at(SH.lunchStart, 'lunchStart')
    at(SH.lunchEnd, 'lunchEnd')
    at(pt?.end ?? config.staff.parttime.end, 'partEnd')
    const pk = pickupSec(s, day)
    at(pk - 10 * 60, 'pickupArrive')
    at(pk, 'pickup')
    at(SH.end, 'shiftEnd')
    at(SH.overtimeEnd, 'overtimeEnd')
    if (toDate(day * DAY).dow === 1) at(11 * HOUR, 'inquiry')
  }
  const g = toDate(day * DAY)
  if (g.d === 25) at(10 * HOUR, 'payday')
  at(DAY - 60, 'dayClose')
  if (g.d === daysInMonth(g.y, g.m)) at(DAY - 30, 'monthEnd')
  schedule(s, (day + 1) * DAY, 'dayStart')
}

export function dayStart(s: GameState): void {
  const day = dayIndex(s.time)
  s.flows = {}
  endTemps(s)
  // 今日の注文の数を先に決める（AI の人員計画が、それを予測してパートの時間を組むため）
  const mult = demandMult(s)
  const plan: { c: Customer; n: number }[] = []
  for (const c of s.customers) {
    if (c.status !== 'active' || c.ordersFromT === null || s.time < c.ordersFromT) continue
    plan.push({ c, n: rng.poisson(s, (c.monthlyOrders * c.growth * mult) / 30.4) })
  }
  const pt = planPartTime(s, day, plan.reduce((a, x) => a + x.n, 0))
  scheduleDay(s, day, s.time, pt)
  s.daily.cashDayStart = cash(s)
  retryBackorders(s)
  dailyCycle(s)
  expirySweep(s)
  returnsBacklog(s)
  planRelocations(s)
  officeDay(s)
  if (isMonday(s)) weeklyVoices(s)
  if (toDate(s.time).d === 1) {
    s.daily.cashMonthStart = cash(s)
    peakNotice(s)
  }
  // 荷主の補充：繁忙期（今月か来月）なら多めに。荷主も少しは見込むが、AI 予測があればもっと正確に
  const g = toDate(s.time)
  const peakAhead = Math.max(mult, part2(s) ? (peakOf((g.m % 12) + 1)?.mult ?? 1) : 1)
  for (const { c, n } of plan) {
    const times: number[] = []
    for (let i = 0; i < n; i++) times.push(day * DAY + rng.int(s, 0, DAY - 120))
    times.sort((a, b) => a - b)
    for (const t of times) schedule(s, t, 'orderArrive', { c: c.id })
    // 週に1回（顧客ごとに曜日が違う）、在庫が減った商品を補充してくる
    const idx = s.customers.indexOf(c)
    if (isBusinessDay(day) && toDate(s.time).dow === 1 + (idx % 5)) replenish(s, c, replenishMult(s, peakAhead))
  }
  for (const c of s.customers)
    if (c.status === 'prospect' && s.time >= c.expiresT) {
      c.status = 'expired'
      notify(s, `${c.name} の見積の期限が切れました`, 'info')
    }
}

export function orderArrive(s: GameState, customerId: string): void {
  const c = s.customers.find((x) => x.id === customerId)
  if (!c || c.status !== 'active') return
  // 出荷開始は、最初の入荷を棚に入れ終わってから（荷主はそれまで通販サイトで「入荷待ち」にしておく）。
  // 2 週間たっても終わらなければ、待ちきれずに始めてしまう
  const first = s.inbounds.find((i) => i.customerId === c.id && i.initial)
  if (first && first.status !== 'done' && s.time - first.arriveT < 14 * DAY) {
    if (once(s, `startWait:${c.id}`, dayIndex(s.time)))
      notify(s, `${c.name}：最初の入荷がまだ棚に入り終わっていないので、出荷開始を待ってもらっています（検品・棚入れを急ぎましょう）`, 'info')
    return
  }
  const lines: Order['lines'] = []
  const day = dayIndex(s.time)
  if (c.b2b) {
    // 法人：ケースでまとめて。前日までの注文を翌営業日に納品
    lines.push(...b2bLines(s, c))
    const o: Order = { id: `o${s.idSeq++}`, customerId: c.id, lines, receivedT: s.time, dueDay: nextBusinessDay(day + 1), status: 'waiting', picked: [], wrong: false, reship: false, shippedT: null, b2b: true }
    if (interceptOrder(s, c, o)) return
    s.orders.push(o)
    orderIn(s, c, o, 'client')
    dispatchWork(s)
    return
  }
  const nLines = rng.next(s) < 0.72 ? 1 : rng.next(s) < 0.85 ? 2 : 3
  const skus = c.skuIds.map((id) => s.skus[id])
  for (let i = 0; i < nLines; i++) {
    const sku = rng.weighted(s, skus, (x) => x.weight)
    if (lines.some((l) => l.skuId === sku.id)) continue
    const r = rng.next(s)
    lines.push({ skuId: sku.id, qty: r < 0.82 ? 1 : r < 0.96 ? 2 : 3 })
  }
  const dueDay = isBusinessDay(day) && secOfDay(s.time) < cutoffSec(s) ? day : nextBusinessDay(day + 1)
  const o: Order = { id: `o${s.idSeq++}`, customerId: c.id, lines, receivedT: s.time, dueDay, status: 'waiting', picked: [], wrong: false, reship: false, shippedT: null }
  if (interceptOrder(s, c, o)) return
  s.orders.push(o)
  orderIn(s, c, o, 'ec')
  dispatchWork(s)
}

/** 注文データが届いた記録（WMS があれば EDI で WMS へ、なければ紙に印刷して手で管理） */
function orderIn(s: GameState, c: Customer, o: Order, from: 'ec' | 'client'): void {
  const units = o.lines.reduce((a, l) => a + l.qty, 0)
  const text = `${c.name}：注文 ${orderNo(o.id)}（${o.lines.length}行・${units}個${o.b2b ? '・法人' : ''}）`
  tx(s, { kind: 'order', who: from === 'ec' ? '通販サイト' : c.name, from, to: wmsOn(s) ? 'wms' : 'paper', text: wmsOn(s) ? `受注データを受信 ${text}` : `注文メールを紙に印刷 ${text}`, ref: o.id, table: '受注', after: '新規' })
  trail(o, s.time, 'order', from === 'ec' ? '通販サイト' : c.name, wmsOn(s) ? `注文データが WMS に届いた（${orderNo(o.id)}）` : `注文を紙で受けた（${orderNo(o.id)}）`)
}

/** 集荷の時刻（自動運転トラックがあれば 18:30。雪の日は来ない＝翌日の朝 9 時前） */
export function pickupSec(s: GameState, day: number): number {
  return techWorks(s, 'autoTruck', day * DAY + 12 * HOUR) ? 18.5 * HOUR : config.operations.pickup
}

/** 注文の締め（先読み出荷があれば 16 時） */
export function cutoffSec(s: GameState): number {
  return s.tech?.prefetch ? 16 * HOUR : config.operations.cutoff
}

const TRUCK_DRIVE = 40

export function inboundArrive(s: GameState, id: string): void {
  const ib = s.inbounds.find((x) => x.id === id)
  if (!ib || ib.status !== 'scheduled') return
  const c = s.customers.find((x) => x.id === ib.customerId)
  if (!c || c.status !== 'active') {
    ib.status = 'done'
    return
  }
  ib.status = 'arrived'
  const cases = ib.lines.reduce((a, l) => a + l.cases, 0)
  const unloadT = s.time + TRUCK_DRIVE + config.operations.truckUnloadBase + cases * 8
  const size = cases <= 12 ? '2t' : cases <= 60 ? '4t' : '10t'
  const bay = s.trucks.filter((t) => t.kind === 'inbound' && t.leaveT > s.time).length
  s.trucks.push({ id: `tr${s.idSeq++}`, kind: 'inbound', inboundId: ib.id, arriveT: s.time, leaveT: unloadT + 60, driveSec: TRUCK_DRIVE, size, bay, load: cases })
  schedule(s, unloadT, 'inboundUnloaded', { id: ib.id })
  tx(s, { kind: 'arrive', who: '入荷トラック', from: 'client', to: wmsOn(s) ? 'wms' : 'paper', text: `${asnNo(ib.id)} のトラックが到着（${cases}箱）。荷下ろし開始`, ref: ib.id, table: '入荷予定', before: '予定', after: '到着' })
  notify(s, `${c.name} の入荷トラックが着きました（${cases}箱）`, 'info')
}

export function inboundUnloaded(s: GameState, id: string): void {
  const ib = s.inbounds.find((x) => x.id === id)
  if (!ib || ib.status !== 'arrived') return
  ib.status = 'unloaded'
  let cell = s.staging.reduce((a, l) => Math.max(a, l.cell + 1), 0)
  for (const l of ib.lines) {
    s.counters.unitsIn[l.skuId] = (s.counters.unitsIn[l.skuId] ?? 0) + l.actual
    // 4箱ずつの山に分ける（1回の検品の単位）
    let casesLeft = l.cases
    let actualLeft = l.actual
    const sku = s.skus[l.skuId]
    const piles = Math.ceil(l.cases / 4)
    let k = 0
    while (casesLeft > 0) {
      const n = Math.min(4, casesLeft)
      const a = casesLeft === n ? actualLeft : Math.min(actualLeft, n * sku.unitsPerCase)
      const lot: StageLot = { id: `lot${s.idSeq++}`, inboundId: ib.id, customerId: ib.customerId, skuId: l.skuId, cases: n, actual: a, book: null, state: 'unchecked', cell: cell++, exp: l.exp }
      // 冷凍・冷蔵（ADR-0058）：外に出した時刻から温度が上がり始める。期限が 2 種類なら後ろの箱は別の期限。壊れた箱は最後の山に
      if (sku.temp) {
        lot.t = s.time
        if (l.exp2 !== undefined && k >= Math.max(1, Math.floor(piles / 2))) lot.exp = l.exp2
        if (l.broken && k === piles - 1) lot.broken = Math.min(l.broken, a)
      }
      s.staging.push(lot)
      casesLeft -= n
      actualLeft -= a
      k++
    }
  }
  dispatchWork(s)
}

/** 集荷：運送会社ごとに車が来る。荷物の量で車の大きさが変わる（法人の出荷はハヤテ運輸の大きい車） */
export function pickupArrive(s: GameState): void {
  const n = { hayate: 0, koguma: 0 }
  for (const p of s.parcels) {
    const o = orderById(s, p.orderId)
    if (o) n[carrierOf(o).id]++
  }
  const b2b = s.customers.some((c) => c.status === 'active' && c.b2b)
  const sz = (k: number, big: boolean) => (big || k > 120 ? '4t' : k > 30 ? '2t' : '軽バン')
  s.trucks.push({ id: `tr${s.idSeq++}`, kind: 'carrier', carrier: 'koguma', arriveT: s.time, leaveT: s.time + 20 * 60, driveSec: 30, size: sz(n.koguma, false), bay: 0, load: n.koguma })
  if (n.hayate > 0 || b2b) s.trucks.push({ id: `tr${s.idSeq++}`, kind: 'carrier', carrier: 'hayate', arriveT: s.time - 3 * 60, leaveT: s.time + 20 * 60, driveSec: 30, size: sz(n.hayate, b2b), bay: 1, load: n.hayate })
}

/**
 * 受けてから 7 日たっても出せなかった注文は、お客さんがキャンセルする。
 * - 倉庫のせい（手が回らない・入荷した物をまだ棚に入れていない）→ 荷主の満足度が下がる（遅れの罰と二重にならないよう小さめ）
 * - 荷主のせい（荷主の在庫がそもそも足りない）→ 満足度は下がらない
 */
const CANCEL_DAYS = 7
function cancelStale(s: GameState): void {
  const limit = s.time - CANCEL_DAYS * DAY
  const gone = s.orders.filter((o) => (o.status === 'waiting' || o.status === 'backorder') && o.receivedT < limit)
  if (gone.length === 0) return
  // 入荷場・届いたトラックにある商品（＝倉庫の中にはあるのに、まだ棚に入っていない）
  const inHouse = new Set<string>()
  for (const l of s.staging) inHouse.add(l.skuId)
  for (const ib of s.inbounds) if (ib.status === 'arrived') for (const l of ib.lines) inHouse.add(l.skuId)
  const ours = (o: (typeof gone)[number]) => o.status === 'waiting' || o.lines.some((l) => inHouse.has(l.skuId))
  const per = new Map<string, number>()
  let mine = 0
  for (const o of gone)
    if (ours(o)) {
      mine++
      per.set(o.customerId, (per.get(o.customerId) ?? 0) + 1)
    }
  const ids = new Set(gone.map((o) => o.id))
  s.orders = s.orders.filter((o) => !ids.has(o.id))
  for (const [cid, n] of per) {
    const c = s.customers.find((x) => x.id === cid)
    if (c) changeSatisfaction(c, -Math.min(3, Math.ceil(n / 10)))
  }
  s.counters.cancelledOrders = (s.counters.cancelledOrders ?? 0) + gone.length
  s.kpi.cancelled = (s.kpi.cancelled ?? 0) + mine
  if (mine > 0) {
    const staged = s.staging.length
    const why = staged > 0 ? `入荷場に棚入れ待ちが ${staged} 山あります。検品・棚入れが追いついていません` : '出荷の人手が足りていません'
    notify(s, `❌ ${CANCEL_DAYS} 日たっても出せなかった注文 ${mine} 件がキャンセルされました（荷主の満足度が下がりました）。${why} → 人を増やすか、受ける荷主を減らす`, 'bad')
  }
  if (gone.length > mine)
    notify(s, `荷主の在庫切れで出せなかった注文 ${gone.length - mine} 件が取り消されました（荷主側の在庫不足なので、満足度は下がりません）`, 'info')
}

/** 荷主の満足度が危ない時は、解約される前に知らせる（週に 1 回まで） */
function warnSatisfaction(s: GameState): void {
  const sat = config.customers.satisfaction
  const week = Math.floor(dayIndex(s.time) / 7)
  for (const c of s.customers) {
    if (c.status !== 'active' || c.satisfaction >= 40) continue
    if (!once(s, `satw:${c.id}`, week)) continue
    const k = s.kpi
    const why = [k.late > 0 && `遅れ ${k.late} 件`, k.misShip > 0 && `誤出荷 ${k.misShip} 件`, (k.cancelled ?? 0) > 0 && `キャンセル ${k.cancelled} 件`].filter(Boolean).join('・')
    notify(
      s,
      `⚠️ ${c.name} の満足度が ${Math.round(c.satisfaction)} です（今月：${why || '目立つ問題なし'}）。月末に ${sat.terminateBelow} 未満で途中解約、契約更新の時に ${sat.churnBelow} 未満なら更新されません。締めどおりに出せば毎日少しずつ戻ります`,
      'bad',
    )
  }
}

export function dayClose(s: GameState): void {
  officeNight(s)
  // 保管料：今日、何かが置いてあった区画の数 × 日割り単価
  const used = slotsByCustomer(s)
  for (const c of s.customers) {
    const n = used[c.id] ?? 0
    if (c.status === 'active' && n > 0) record(s, c.id, 'storage', n, n * c.prices.storagePerSlotDay)
  }
  postRecords(s)
  cancelStale(s)
  warnSatisfaction(s)
  s.trucks = s.trucks.filter((t) => t.leaveT + t.driveSec > s.time)
  checkForecast(s)
  checkProgress(s)
}

export function monthEnd(s: GameState): void {
  const month = monthKey(s.time)
  const cashBefore = s.daily.cashMonthStart ?? cash(s)
  baseFees(s)
  postRecords(s)
  issueInvoices(s)
  const fee = monthlyFee(s)
  monthEndCosts(s)
  const pl = plForMonth(s, month)
  const stat: MonthStat = {
    month, kpi: s.kpi, wms: s.company.wms === 'active', labels: s.company.labelsDone, wmsEffect: s.wms.effect, wmsFee: fee,
    billingLeak: Math.round(s.wms.billingLeak), accuracy: Math.round(accuracy(s) * 10000) / 10000, revenue: pl.totalRevenue, profit: pl.profit,
  }
  const cm = clientMonth(s, month)
  if (cm) stat.clients = cm
  // 月の記録には荷主別の時間を 2 重に残さない（clients に入れた）
  if (stat.kpi.custSec) stat.kpi = { ...stat.kpi, custSec: undefined }
  s.months.push(stat)
  techMonth(s)
  const era = eraOf(s)
  if (era > (s.era ?? 1)) {
    s.era = era
    const e = ERAS[era - 1]
    notify(s, `🌅 新しい時代「${e.name}」が来ました：${e.theme}。新しい困りごと：${e.problems}。建設・設備 →「技術・時代」に新しい技術が出ています`, 'good')
    card(s, `era${era}`)
  }
  s.kpi = emptyKpi()
  s.wms.effect = {}
  s.wms.billingLeak = 0
  monthlyCredit(s, pl.profit)
  // 第2部：ランクと毎月の挑戦（docs/07 §6）
  checkRank(s, pl.totalRevenue)
  if (s.career.part2) {
    judgeChallenges(s, stat)
    newChallenges(s)
  }
  pruneRecords(s)
  for (const c of s.customers) monthlyCustomer(s, c)
  resetMonthHours(s)
  monthCards(s, month, cashBefore)
  fiscalYearEnd(s)
  compact(s)
  checkProgress(s)
}

/** その月に請求した分を、荷主・種類ごとに（荷主別の採算・ADR-0060）。作業時間は今月の kpi から */
function clientMonth(s: GameState, month: string): Record<string, ClientMonth> | null {
  const inv = new Set(s.invoices.filter((i) => i.month === month).map((i) => i.id))
  const out: Record<string, ClientMonth> = {}
  const get = (cid: string) => (out[cid] ??= { rev: {}, qty: {}, sec: 0 })
  for (const r of s.workRecords) {
    if (r.invoiceId === null || !inv.has(r.invoiceId)) continue
    const x = get(r.customerId)
    x.rev[r.kind] = (x.rev[r.kind] ?? 0) + r.amount
    x.qty[r.kind] = (x.qty[r.kind] ?? 0) + r.qty
  }
  for (const [cid, sec] of Object.entries(s.kpi.custSec ?? {})) get(cid).sec = Math.round(sec)
  return Object.keys(out).length ? out : null
}

/** 入金まで終わった古い作業実績は消す（売上は仕訳に残っている）。セーブを小さく保つ */
function pruneRecords(s: GameState): void {
  const paid = new Set(s.invoices.filter((i) => i.paidT !== null && s.time - i.paidT > 62 * DAY).map((i) => i.id))
  if (paid.size === 0) return
  const keep = []
  for (const r of s.workRecords) {
    if (r.invoiceId !== null && paid.has(r.invoiceId)) {
      s.counters.archivedRevenue = (s.counters.archivedRevenue ?? 0) + r.amount
      if (r.kind === 'pickpack') s.counters.archivedPickpack = (s.counters.archivedPickpack ?? 0) + r.qty
    } else keep.push(r)
  }
  s.workRecords = keep
}

function monthlyCustomer(s: GameState, c: Customer): void {
  if (c.status !== 'active' || c.startT === null) return
  const sat = config.customers.satisfaction
  if (c.monthMisShip === 0 && c.stats.shipped > 0) changeSatisfaction(c, sat.cleanMonth)
  c.monthMisShip = 0
  if (c.satisfaction >= sat.growAbove) c.growth = Math.min(2, c.growth * (1 + sat.growthPerMonth))
  const months = Math.floor((s.time - c.startT) / (30.4 * DAY))
  if (months >= c.contractMonths) {
    if (c.satisfaction < sat.churnBelow) endCustomer(s, c, '満足度が低く、契約を更新してもらえませんでした')
    else {
      c.startT = s.time
      notify(s, `${c.name} との契約が更新されました`, 'good')
    }
  } else if (c.satisfaction < sat.churnBelow && months >= c.contractMonths - 1) {
    notify(s, `${c.name} の満足度が低く、来月で契約が終わりそうです`, 'warn')
  }
  if (c.status === 'active' && c.satisfaction < sat.terminateBelow) endCustomer(s, c, '満足度が下がりすぎて、途中で解約されました')
}

export function endCustomer(s: GameState, c: Customer, why: string): void {
  c.status = 'ended'
  c.endT = s.time
  const gone = (sku: string, n: number) => (s.counters.unitsRemoved[sku] = (s.counters.unitsRemoved[sku] ?? 0) + n)
  for (const sl of Object.values(s.slots)) {
    if (sl.skuId && s.skus[sl.skuId].customerId === c.id) {
      gone(sl.skuId, sl.actual)
      sl.actual = 0
      sl.skuId = null
    }
    if (sl.bookSkuId && s.skus[sl.bookSkuId].customerId === c.id) {
      sl.book = 0
      sl.bookSkuId = null
    }
  }
  for (const l of s.staging) if (l.customerId === c.id && l.state !== 'moving') gone(l.skuId, l.actual)
  s.staging = s.staging.filter((l) => l.customerId !== c.id || l.state === 'moving')
  s.orders = s.orders.filter((o) => o.customerId !== c.id || o.status === 'shipped' || o.status === 'picking' || o.status === 'packed')
  notify(s, `${c.name}：${why}。預かっていた商品は引き取られました`, 'bad')
  card(s, 'churn')
}
