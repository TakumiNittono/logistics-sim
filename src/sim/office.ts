/**
 * 事務所の仕事（WMS の「例外処理」）。docs/08 §13・ADR-0047。
 *
 * 本物の WMS の事務所の仕事は、うまく流れている時はほとんど何もしない。仕事になるのは「流れが止まった時」：
 * - 受注取込エラー（商品コードが WMS のマスタにない）
 * - 受注連携の停止（通販サイトから注文データが届かない）
 * - 出荷取消の依頼（荷主から「この注文を止めて」）
 * - 引当できない注文（帳簿の在庫が足りない）→ 荷主と相談
 * - 在庫差異の承認（数えたら帳簿と違う。直すには承認が要る）
 * - 送り状が発行できない（住所の不備）
 *
 * プレイヤーは WMS 画面「要対応（TOP010）」で、自分で対応を選ぶ。選ばずに期限が来ると、
 * 事務所が遅れて気づいた時の対応になる（たいてい遅れや手戻りが出る）。
 * 設定「事務所に任せる」をオンにすると、事務員がふつうの対応を少し遅れてする。
 *
 * WMS が稼働している時だけ起きる（紙の時代は、そもそも止まったことに気づけない）。
 */
import { orderById } from './warehouse'
import { DAY, HOUR } from './config'
import { addBusinessDays, dayIndex, fmtTime, isBusinessDay, nextBusinessDay, secOfDay } from './calendar'
import { addInbound, changeSatisfaction, weeklyDemand } from './customers'
import { post } from './ledger'
import { notify, once } from './notify'
import { schedule } from './queue'
import * as rng from './rng'
import { locCode, orderNo } from './codes'
import { trail, tx, wmsOn } from './trace'
import { has } from './wms'
import { dateOf } from './cold'
import type { Customer, GameState, Order, Slot, StageLot } from './types'

export type OfficeKind = 'importError' | 'linkDown' | 'cancelReq' | 'allocShort' | 'adjust' | 'labelError' | 'dateRev' | 'recall'

export type OfficeItem = {
  id: string
  kind: OfficeKind
  /** 起きた時刻 */
  t: number
  /** 画面に出る時刻（連携停止は、しばらくしてから「注文が来ていない」と気づく） */
  visibleT: number
  /** この時までに対応しないと、事務所が遅れて気づいた時の対応になる */
  due: number
  customerId: string
  status: 'open' | 'waiting' | 'done'
  /** 対象の注文 */
  orderIds?: string[]
  /** まだ WMS に取り込めていない注文（取込エラー・連携停止） */
  held?: Order[]
  /** 取込エラー：WMS が知らない商品コード */
  badCode?: string
  /** 取込エラーの元の商品 */
  skuId?: string
  /** 在庫差異：区画ごとの帳簿と 1 回目に数えた数 */
  slots?: { id: string; book: number; counted: number }[]
  rackCode?: string
  /** 日付逆転：止めている入荷の山と、その期限・棚にある一番新しい期限（日の番号）。回収：対象のロットの期限 */
  lotId?: string
  lotExp?: number
  shelfExp?: number
  /** 回収：このロットを送ったかもしれない出荷（件数） */
  shippedN?: number
  /** 見て「あとで」を押した（時間を止めるのをやめる） */
  seen?: boolean
  choice?: string
  by?: 'you' | 'auto' | 'late'
  /** 結果（何が起きたか）と、本物の現場ならどうするか */
  result?: string
  good?: boolean
  doneT?: number
}

export type OfficeState = {
  items: OfficeItem[]
  /** 連携が止まっている荷主 → その項目 */
  down: Record<string, string>
  /** 変換を登録済みの荷主（同じ取込エラーはもう起きない） */
  mapped: Record<string, number>
  stats: { you: number; auto: number; late: number; good: number }
}

export const OFFICE = {
  /** 1 日あたりの起きやすさ（倉庫全体）。注文が多いほど少し増えるが、上限あり */
  perDay: { cancelReq: 0.3, linkDown: 0.08, labelError: 0.25, recall: 0.04 },
  /** 注文 1 件ごとの取込エラーの確率 */
  importError: 0.0012,
  /** 取込エラーがある間、同じ荷主の次の注文も同じ商品を含む確率（新商品が売れている） */
  importRepeat: 0.25,
  /** 1 回目に数えた時の数え間違い */
  countMiss: 0.15,
  /** 返送（配達止め・宛先不明）の運賃 */
  returnFee: 900,
  /** 事務所に任せた時の、事務員が対応するまでの時間 */
  autoDelay: 40 * 60,
}

const KEEP = 60

export function office(s: GameState): OfficeState {
  s.office ??= { items: [], down: {}, mapped: {}, stats: { you: 0, auto: 0, late: 0, good: 0 } }
  return s.office
}

export function officeOn(s: GameState): boolean {
  return s.phase === 'running' && wmsOn(s)
}

const auto = (s: GameState) => !!s.settings.officeAuto

/** 画面に出ている、まだ対応していない項目 */
export function openItems(s: GameState): OfficeItem[] {
  return (s.office?.items ?? []).filter((i) => i.status === 'open' && i.visibleT <= s.time)
}

/** 時間を止める理由になる項目（まだ見ていない） */
export function unseenItems(s: GameState): OfficeItem[] {
  if (auto(s) || s.settings.pauseOnOffice === false) return []
  return openItems(s).filter((i) => !i.seen)
}

function cust(s: GameState, id: string): Customer {
  return s.customers.find((c) => c.id === id)!
}

function add(s: GameState, it: Omit<OfficeItem, 'id' | 'status'>): OfficeItem {
  const o = office(s)
  const item: OfficeItem = { ...it, id: `of${s.idSeq++}`, status: 'open' }
  o.items.push(item)
  const done = o.items.filter((x) => x.status === 'done')
  if (done.length > KEEP) {
    const drop = new Set(done.slice(0, done.length - KEEP).map((x) => x.id))
    o.items = o.items.filter((x) => !drop.has(x.id))
  }
  schedule(s, Math.max(item.due, s.time + 60), 'office', { a: 'due', id: item.id })
  if (auto(s)) schedule(s, Math.max(item.visibleT, s.time) + OFFICE.autoDelay, 'office', { a: 'auto', id: item.id })
  else if (item.visibleT <= s.time) notify(s, `🗂️ 事務所に仕事：${title(s, item)}（WMS 画面 → 要対応）`, 'warn')
  else schedule(s, item.visibleT, 'office', { a: 'show', id: item.id })
  return item
}

// ───────────── 起きる ─────────────

/** 毎朝：今日起きることの時刻を決める */
export function officeDay(s: GameState): void {
  if (!officeOn(s) || !isBusinessDay(dayIndex(s.time))) return
  const active = s.customers.filter((c) => c.status === 'active').length
  if (active === 0) return
  const scale = Math.min(2, 0.6 + active * 0.12)
  const day = dayIndex(s.time) * DAY
  for (const [k, p] of Object.entries(OFFICE.perDay)) {
    let n = 0
    let q = p * scale
    while (q > 0 && n < 3) {
      if (rng.chance(s, Math.min(1, q))) n++
      q -= 1
    }
    for (let i = 0; i < n; i++) schedule(s, day + 9.5 * HOUR + rng.int(s, 0, 6 * HOUR), 'office', { a: 'gen', k })
  }
}

/**
 * 注文データが届いた時：連携が止まっていれば届かない（WMS に入らない）。
 * 商品コードが WMS に登録されていなければ取込エラーで止まる。戻り値 true なら、注文はまだ WMS に入っていない
 */
export function interceptOrder(s: GameState, c: Customer, o: Order): boolean {
  if (!officeOn(s)) return false
  const st = office(s)
  const downId = st.down[c.id]
  if (downId) {
    const it = st.items.find((x) => x.id === downId)
    if (it && it.status !== 'done') {
      it.held!.push(o)
      return true
    }
    delete st.down[c.id]
  }
  if (o.b2b || o.reship) return false
  const err = st.items.find((x) => x.kind === 'importError' && x.customerId === c.id && x.status !== 'done')
  if (err) {
    if (o.lines.some((l) => l.skuId === err.skuId) || rng.chance(s, OFFICE.importRepeat)) {
      if (!o.lines.some((l) => l.skuId === err.skuId)) o.lines.push({ skuId: err.skuId!, qty: 1 })
      err.held!.push(o)
      tx(s, { kind: 'error', who: '通販サイト', from: 'ec', to: 'wms', ref: o.id, ok: false, table: '受注取込エラー', text: `受注取込エラー：${orderNo(o.id)} の商品コード「${err.badCode}」が商品マスタにない` })
      return true
    }
    return false
  }
  if ((st.mapped[c.id] ?? 0) > s.time - 30 * DAY) return false
  if (!rng.chance(s, OFFICE.importError)) return false
  // 倉庫全体で 1 日 1 件まで（新商品の登録漏れは、そう毎日は起きない）
  if (s.daily.importError === dayIndex(s.time)) return false
  s.daily.importError = dayIndex(s.time)
  const line = o.lines[0]
  const sku = s.skus[line.skuId]
  const badCode = `${sku.id.split('-').pop()!.toUpperCase().replace('S', 'S-0')}`
  tx(s, { kind: 'error', who: '通販サイト', from: 'ec', to: 'wms', ref: o.id, ok: false, table: '受注取込エラー', text: `受注取込エラー：${orderNo(o.id)} の商品コード「${badCode}」が商品マスタにない` })
  add(s, { kind: 'importError', t: s.time, visibleT: s.time, due: dueOf(s, o), customerId: c.id, held: [o], badCode, skuId: sku.id })
  return true
}

/** 注文の締め（その日の集荷に間に合わせる最後の時刻：14 時。過ぎていれば 1 時間後） */
function dueOf(s: GameState, o: Order): number {
  const cut = o.dueDay * DAY + 14 * HOUR
  return Math.max(cut, s.time + HOUR)
}

/** 引当できなかった注文（荷主の在庫が足りない）：荷主ごとにまとめて 1 件 */
export function onBackorder(s: GameState, o: Order): void {
  if (!officeOn(s) || o.boWh || o.reship) return
  const st = office(s)
  const it = st.items.find((x) => x.kind === 'allocShort' && x.customerId === o.customerId && x.status === 'open')
  if (it) {
    if (!it.orderIds!.includes(o.id)) it.orderIds!.push(o.id)
    return
  }
  // 同じ荷主で、さっき対応したばかりなら、しばらくは出さない（毎日同じ相談をしない）
  const recent = st.items.some((x) => x.kind === 'allocShort' && x.customerId === o.customerId && x.t > s.time - 7 * DAY)
  if (recent) return
  // 倉庫全体で 1 日 1 件まで（ほかの欠品は、荷主の週 1 回の補充を待つ）
  const today = st.items.filter((x) => x.kind === 'allocShort' && dayIndex(x.t) === dayIndex(s.time)).length
  if (today >= 1) return
  const due = addBusinessDays(dayIndex(s.time), 1) * DAY + 17 * HOUR
  add(s, { kind: 'allocShort', t: s.time, visibleT: s.time, due, customerId: o.customerId, orderIds: [o.id] })
}

/** 循環棚卸でズレを見つけた：事務所の承認が要る（それまでその区画は引当・棚入れを止める）。戻り値 true なら承認待ちにした */
export function onCountDiff(s: GameState, rackCode: string, diffs: Slot[]): boolean {
  if (!officeOn(s) || auto(s) || diffs.length === 0) return false
  // その日の承認待ちがあれば、そこにまとめる（1 日 1 枚の在庫調整申請）。多すぎる分は現場リーダーがその場で直す
  const open = office(s).items.find((x) => x.kind === 'adjust' && x.status === 'open' && dayIndex(x.t) === dayIndex(s.time))
  if (open && open.slots!.length >= 12) return false
  const slots = diffs.map((sl) => {
    sl.hold = true
    const miss = rng.chance(s, OFFICE.countMiss)
    const counted = Math.max(0, sl.actual + (miss ? (rng.chance(s, 0.5) ? 1 : -1) : 0))
    return { id: sl.id, book: sl.book, counted }
  })
  if (open) {
    open.slots!.push(...slots)
    if (!open.rackCode!.split('・').includes(rackCode)) open.rackCode += `・${rackCode}`
    return true
  }
  const cid = s.skus[diffs[0].skuId ?? diffs[0].bookSkuId ?? '']?.customerId ?? s.customers[0]?.id ?? ''
  const due = addBusinessDays(dayIndex(s.time), 1) * DAY + 17 * HOUR
  add(s, { kind: 'adjust', t: s.time, visibleT: s.time, due, customerId: cid, slots, rackCode })
  return true
}

function gen(s: GameState, k: string): void {
  if (!officeOn(s)) return
  const st = office(s)
  const active = s.customers.filter((c) => c.status === 'active')
  if (k === 'cancelReq') {
    const cands = s.orders.filter((o) => !o.reship && !o.b2b && o.status !== 'shipped' && s.time - o.receivedT < DAY && !o.stop)
    if (cands.length === 0) return
    // 頼まれるのは、たいてい頼んだばかりの注文（まだ出荷前）
    const o = rng.pick(s, cands)
    const pickupT = Math.max(o.dueDay * DAY + 17 * HOUR, s.time + HOUR)
    tx(s, { kind: 'order', who: cust(s, o.customerId).name, from: 'client', to: 'wms', ref: o.id, table: '出荷取消依頼', text: `出荷取消の依頼：${orderNo(o.id)}（お客さんが注文を取り消した）` })
    add(s, { kind: 'cancelReq', t: s.time, visibleT: s.time, due: pickupT, customerId: o.customerId, orderIds: [o.id] })
  } else if (k === 'linkDown') {
    const free = active.filter((c) => !c.b2b && !st.down[c.id])
    if (free.length === 0) return
    const c = rng.pick(s, free)
    const it = add(s, { kind: 'linkDown', t: s.time, visibleT: s.time + 90 * 60, due: s.time + 90 * 60 + 2 * HOUR, customerId: c.id, held: [] })
    st.down[c.id] = it.id
  } else if (k === 'recall') {
    genRecall(s)
  } else if (k === 'labelError') {
    const cands = s.orders.filter((o) => o.status === 'packed' && !o.hold && !o.stop && !o.b2b)
    if (cands.length === 0) return
    const o = rng.pick(s, cands)
    const it = add(s, { kind: 'labelError', t: s.time, visibleT: s.time, due: Math.max(dayIndex(s.time) * DAY + 17 * HOUR, s.time + 30 * 60), customerId: o.customerId, orderIds: [o.id] })
    o.hold = it.id
    tx(s, { kind: 'label', who: 'WMS', from: 'wms', to: 'printer', ref: o.id, ok: false, table: '送り状', text: `送り状を発行できない：${orderNo(o.id)} の住所に番地がない（運送会社のシステムが受け付けない）` })
  }
}

// ───────────── 対応の選び方 ─────────────

export type OfficeChoice = { id: string; label: string; desc: string }

export function choicesOf(s: GameState, it: OfficeItem): OfficeChoice[] {
  switch (it.kind) {
    case 'importError':
      return [
        { id: 'ask', label: '荷主に確認して、商品コードの対応表に登録してから取り込む', desc: '返事まで約 1 時間。以後、同じエラーは起きない' },
        { id: 'guess', label: '似たコードの商品だと思って、自分で直して取り込む', desc: 'すぐ取り込める。ただし本当に同じ商品かは分からない' },
        { id: 'reject', label: '取り込まずに荷主へ差し戻す', desc: '注文は取り消しになる' },
      ]
    case 'linkDown':
      return [
        { id: 'both', label: '荷主に注文の CSV を出してもらって手で取り込み、同時にシステム会社へ再接続を頼む', desc: '30 分で今までの注文が入る。連携も直る' },
        { id: 'vendor', label: 'システム会社に再接続だけ頼む', desc: '直るまで約 3 時間。その間の注文は直ってから入る' },
        { id: 'wait', label: '様子を見る（そのうち戻るはず）', desc: '何もしない' },
      ]
    case 'cancelReq': {
      const o = orderById(s, it.orderIds![0])
      const where = !o ? '（もう見つからない）' : o.status === 'waiting' || o.status === 'backorder' ? '（まだ引当前）' : o.status === 'picking' ? '（ピッキング中）' : o.status === 'packed' ? '（梱包済・集荷待ち）' : '（出荷済み）'
      const list = [{ id: 'cancel', label: `WMS で出荷を取り消す ${where}`, desc: o?.status === 'shipped' ? '出荷済みなので、運送会社に配達を止めて返送してもらう（運賃がかかる）' : o?.status === 'picking' ? '梱包台で止めて、取った物を棚に戻す' : o?.status === 'packed' ? '箱を開けて、棚に戻す' : '引当前なので、取り消すだけ' }]
      list.push({ id: 'refuse', label: '「もう作業に入っているので止められない」と返す', desc: 'そのまま出荷する' })
      return list
    }
    case 'allocShort':
      return [
        { id: 'rush', label: '荷主に急ぎの入荷をお願いする', desc: '荷主が急ぎ便で送る（明日の午後に届く予定）' },
        { id: 'split', label: 'ある商品だけ先に出す（分納）', desc: '2 行以上の注文だけ。出荷が 2 回になるので、出荷料も 2 回分' },
        { id: 'wait', label: 'ふだんの補充を待つ', desc: '荷主の週 1 回の補充で入るまで出せない' },
      ]
    case 'adjust':
      return [
        { id: 'recount', label: 'もう一度数えてから承認する（2 回数える）', desc: '20 分かかる。合っている数で帳簿を直す' },
        { id: 'approve', label: '1 回目に数えた数で承認する', desc: 'すぐ直る' },
        { id: 'reject', label: '承認しない（帳簿のまま）', desc: 'ズレは残る' },
      ]
    case 'labelError':
      return [
        { id: 'ask', label: '荷主に住所を確認して、直してから送り状を出す', desc: '返事まで約 45 分。集荷に間に合えば今日出る' },
        { id: 'ship', label: '番地なしのまま出す（運送会社に任せる）', desc: 'すぐ出せる' },
      ]
    case 'dateRev':
      return [
        { id: 'ask', label: '棚に入れる前に、荷主に確認する', desc: '返事まで約 1 時間。その間この山は入荷場で待つ' },
        { id: 'put', label: 'そのまま棚に入れる', desc: 'すぐ入る。荷主には言わない' },
      ]
    case 'recall': {
      const list: OfficeChoice[] = []
      if (has(s, 'lot')) list.push({ id: 'lot', label: `WMS でこのロット（期限 ${dateOf(it.lotExp!)}）だけ止めて、送った先を調べる`, desc: '30 分。ほかのロットは出荷を続けられる' })
      list.push({ id: 'all', label: `${s.skus[it.skuId!]?.name ?? ''} を全部止める`, desc: has(s, 'lot') ? '安全。でも問題のないロットも 4 時間出せない' : 'ロット（期限）を記録していないので、どれが対象か分からない。4 時間止めて、全部の箱の期限を見て回る' })
      list.push({ id: 'none', label: '様子を見る', desc: '何もしない' })
      return list
    }
  }
}

export function title(s: GameState, it: OfficeItem): string {
  const c = cust(s, it.customerId)?.name ?? ''
  switch (it.kind) {
    case 'importError':
      return `受注取込エラー：${c} の注文 ${it.held!.length} 件（商品コード「${it.badCode}」がマスタにない）`
    case 'linkDown':
      return `受注件数の異常：${c} の注文が ${fmtTime(it.t)} から 1 件も届いていない`
    case 'cancelReq':
      return `出荷取消の依頼：${c}（${orderNo(it.orderIds![0])}）`
    case 'allocShort':
      return `引当できない注文：${c} ${it.orderIds!.length} 件（荷主の在庫が足りない）`
    case 'adjust':
      return `在庫差異の承認：ラック ${it.rackCode} の ${it.slots!.length} 区画が帳簿と違う`
    case 'labelError':
      return `送り状エラー：${orderNo(it.orderIds![0])} の住所に番地がない`
    case 'dateRev':
      return `日付逆転：${c} の ${s.skus[it.skuId!]?.name ?? ''}（届いた期限 ${dateOf(it.lotExp!)} ＜ 棚の期限 ${dateOf(it.shelfExp!)}）`
    case 'recall':
      return `回収の連絡：${c} の ${s.skus[it.skuId!]?.name ?? ''}（期限 ${dateOf(it.lotExp!)} のロット）`
  }
}

/** 本物の現場の考え方（対応した後に見せる） */
export const LESSON: Record<OfficeKind, string> = {
  importError: '本物の現場では、知らないコードを推測で直さない。荷主に確認して「荷主のコード ↔ WMS のコード」の対応表（変換マスタ）に登録する。推測で直すと、誤出荷の元になる。',
  linkDown: '連携が止まると、注文は「エラー」にもならず、ただ来なくなる。だから WMS は荷主ごとの受注件数を見張り、いつもより少ないと知らせる。まず CSV の手取込で出荷を止めず、並行して直してもらう。',
  cancelReq: 'WMS があれば、注文がいまどの段階か（引当前・ピッキング中・梱包済）がすぐ分かり、出荷前なら止められる。紙だと「どこにあるか」から探すことになり、たいてい間に合わない。',
  allocShort: '引当は「帳簿の在庫を注文に割り当てる」こと。割り当てられない注文は倉庫の判断で出さず、荷主と相談する（急ぎ入荷・分納・お客さんへの連絡）。急ぐほど荷主の売上を守れる。',
  adjust: '在庫を直す（在庫調整）は、帳簿の数を変える＝荷主の資産の数を変えること。だから 1 人の数え直しだけで決めず、2 回数えて承認する。調整の記録と理由は、荷主へ報告する。',
  dateRev: '日付逆転＝前に入った物より、期限の古い物が届くこと。お店（スーパー・コンビニ）は、前より古い日付を受け取らないことが多い。WMS は検品で期限を読むので気づける。棚に入れる前に荷主に確認して、入れるか返すかを決めてもらう。',
  recall: '回収で大事なのは「どのロットを・どこに送ったか」がすぐ分かること。WMS で入荷と出荷のたびに期限（ロット）を記録していれば、そのロットだけ止めて、送り先の一覧を荷主に渡せる。記録がないと、全部止めて 1 箱ずつ見るしかない。',
  labelError: '住所の不備は、出す前に直すのが一番安い。出してしまうと「宛先不明」で戻ってきて、運賃が往復かかり、お客さんにも届かない。',
}

// ───────────── 対応する ─────────────

/** プレイヤー（または事務員）が対応を選んだ */
export function act(s: GameState, id: string, choice: string, by: 'you' | 'auto' | 'late' = 'you'): { ok: boolean; reason?: string } {
  const it = s.office?.items.find((x) => x.id === id)
  if (!it || it.status !== 'open') return { ok: false, reason: 'もう対応済みです' }
  if (!choicesOf(s, it).some((c) => c.id === choice)) return { ok: false, reason: 'その対応は選べません' }
  it.choice = choice
  it.by = by
  const st = office(s)
  st.stats[by]++
  const c = cust(s, it.customerId)
  switch (it.kind) {
    case 'importError':
      if (choice === 'ask') wait(s, it, HOUR)
      else if (choice === 'guess') {
        // 3 回に 1 回は、似ているが別の商品だった（＝誤出荷になる）
        const wrong = rng.chance(s, 0.35)
        for (const o of it.held!) {
          if (wrong) o.wrongData = true
          release(s, o, `${it.badCode} を自分で直して取り込んだ`)
        }
        finish(s, it, !wrong, wrong ? `取り込んで出荷へ。…実は「${it.badCode}」は別の新商品でした。お客さんに違う物が届き、クレームになります` : `取り込んで出荷へ。今回はたまたま同じ商品でした（次も当たるとは限りません）`)
      } else {
        s.counters.cancelledOrders = (s.counters.cancelledOrders ?? 0) + it.held!.length
        changeSatisfaction(c, -2)
        finish(s, it, false, `注文 ${it.held!.length} 件を差し戻しました。荷主はお客さんに謝ることになり、満足度が下がりました`)
      }
      break
    case 'linkDown':
      if (choice === 'both') wait(s, it, 30 * 60)
      else if (choice === 'vendor') wait(s, it, 3 * HOUR)
      else wait(s, it, nextBusinessDay(dayIndex(s.time) + 1) * DAY + 9 * HOUR - s.time)
      break
    case 'cancelReq': {
      const o = orderById(s, it.orderIds![0])
      if (choice === 'refuse' || !o) {
        if (o && o.status !== 'shipped') {
          changeSatisfaction(c, -1)
          finish(s, it, false, `${orderNo(o.id)} はそのまま出荷しました。お客さんは受け取りを断り、荷主の手間とお金がかかります（満足度 −1）`)
          o.refused = true
        } else finish(s, it, false, '対象の注文が見つかりませんでした')
        break
      }
      finish(s, it, o.status !== 'shipped', cancelOrder(s, o, 'office'))
      break
    }
    case 'allocShort': {
      const orders = it.orderIds!.map((x) => orderById(s, x)).filter((o): o is Order => !!o && o.status === 'backorder')
      if (choice === 'rush') {
        const lines = rushLines(s, c, orders)
        if (lines.length) {
          const arrive = nextBusinessDay(dayIndex(s.time) + 1) * DAY + 13 * HOUR
          addInbound(s, c, lines, arrive)
          finish(s, it, true, `荷主が急ぎ便で ${lines.length} 品目を送ってくれます（${fmtTime(arrive)} 着）。届いて棚に入れば、止まっていた注文が動きます`)
        } else finish(s, it, true, 'もう入荷予定に入っていました')
      } else if (choice === 'split') {
        let n = 0
        for (const o of orders) if (splitOrder(s, o)) n++
        finish(s, it, n > 0, n > 0 ? `${n} 件を分けて、ある商品だけ先に出します（残りは入荷待ち）` : '分けて出せる注文はありませんでした（どれも 1 行だけ、またはどの商品も足りない）。急ぎの入荷を頼む方がよかった')
      } else finish(s, it, false, '週 1 回の補充を待ちます。その間、お客さんは待たされます')
      break
    }
    case 'adjust':
      if (choice === 'recount') wait(s, it, 20 * 60)
      else if (choice === 'approve') {
        let miss = 0
        for (const x of it.slots!) {
          const sl = s.slots[x.id]
          if (!sl) continue
          if (x.counted !== sl.actual) miss++
          fixSlot(s, sl, x.counted)
        }
        finish(s, it, miss === 0, miss === 0 ? `${it.slots!.length} 区画の帳簿を直しました。1 回目の数は合っていました` : `帳簿を直しました。…でも ${miss} 区画は 1 回目の数え間違いで、まだ実物と違います`)
      } else {
        for (const x of it.slots!) if (s.slots[x.id]) s.slots[x.id].hold = false
        finish(s, it, false, '帳簿のままにしました。ズレは残り、ピッキングで「帳簿にあるのに棚にない」が起きます')
      }
      break
    case 'dateRev': {
      const lot = s.staging.find((l) => l.id === it.lotId)
      if (choice === 'ask') wait(s, it, HOUR)
      else {
        if (lot) lot.hold = undefined
        if (c.b2b) {
          changeSatisfaction(c, -2)
          finish(s, it, false, 'そのまま棚に入れました。お店に前より古い日付が届き、受け取りを断られました（満足度 −2）')
        } else {
          changeSatisfaction(c, -1)
          finish(s, it, false, 'そのまま棚に入れました。あとで荷主から「なんで言ってくれなかったの」と言われました（満足度 −1）')
        }
      }
      break
    }
    case 'recall': {
      const targets = it.slots!.map((x) => s.slots[x.id]).filter((x): x is Slot => !!x)
      if (choice === 'lot') {
        for (const sl of targets) sl.hold = true
        wait(s, it, 30 * 60)
      } else if (choice === 'all') {
        for (const sl of slotsOfSku(s, it.skuId!)) sl.hold = true
        wait(s, it, 4 * HOUR)
      } else {
        changeSatisfaction(c, -5)
        finish(s, it, false, `何もしないうちに、対象のロットも出荷されました。荷主はお客さん全員に連絡して回収することになり、信用を大きく失いました（満足度 −5）`)
      }
      break
    }
    case 'labelError': {
      const o = orderById(s, it.orderIds![0])
      if (choice === 'ask') wait(s, it, 45 * 60)
      else {
        if (o) {
          o.hold = undefined
          o.badAddress = true
        }
        finish(s, it, false, `${o ? orderNo(o.id) : ''} を番地なしで出しました。数日後「宛先不明」で戻ってきます（往復の運賃がかかる）`)
      }
      break
    }
  }
  return { ok: true }
}

function wait(s: GameState, it: OfficeItem, sec: number): void {
  it.status = 'waiting'
  schedule(s, s.time + Math.max(60, sec), 'office', { a: 'res', id: it.id })
}

function finish(s: GameState, it: OfficeItem, good: boolean, result: string): void {
  it.status = 'done'
  it.good = good
  it.result = result
  it.doneT = s.time
  if (good && it.by === 'you') office(s).stats.good++
}

/** 時間のかかる対応が終わった */
function resolve(s: GameState, it: OfficeItem): void {
  if (it.status !== 'waiting') return
  const c = cust(s, it.customerId)
  const st = office(s)
  switch (it.kind) {
    case 'importError':
      for (const o of it.held!) release(s, o, `荷主に確認：「${it.badCode}」は WMS の ${s.skus[it.skuId!].name} と同じ商品。対応表に登録して取り込んだ`)
      st.mapped[c.id] = s.time
      finish(s, it, it.by !== 'late', `荷主に確認して対応表に登録し、${it.held!.length} 件を取り込みました${it.by === 'late' ? '。気づくのが遅れたので、締めに間に合わなかった注文があります' : ''}`)
      break
    case 'linkDown': {
      delete st.down[c.id]
      const n = it.held!.length
      for (const o of it.held!) release(s, o, it.choice === 'both' ? 'CSV を手で取り込んだ（連携が止まっていた間の注文）' : '連携が直って届いた（止まっていた間の注文）')
      const lateN = it.held!.filter((o) => o.dueDay < dayIndex(s.time) || (o.dueDay === dayIndex(s.time) && secOfDay(s.time) > 15 * HOUR)).length
      const good = it.choice === 'both' && it.by !== 'late'
      finish(s, it, good, `${n} 件の注文が WMS に入りました。${it.choice === 'both' ? '連携も直りました。' : ''}${lateN > 0 ? `うち ${lateN} 件は締めに間に合いません。` : ''}`)
      break
    }
    case 'adjust': {
      for (const x of it.slots!) if (s.slots[x.id]) fixSlot(s, s.slots[x.id], s.slots[x.id].actual)
      finish(s, it, it.by !== 'late', `2 回数えて、${it.slots!.length} 区画の帳簿を実物に合わせました。調整の記録を荷主に報告します`)
      break
    }
    case 'dateRev': {
      const lot = s.staging.find((l) => l.id === it.lotId)
      if (lot) lot.hold = undefined
      finish(s, it, it.by !== 'late', `荷主に確認しました。「この商品は通販で売るので、入れてかまわない」と了承をもらい、棚に入れます${it.by === 'late' ? '（確認が遅れたので、その間この山は入荷場で待っていました）' : ''}`)
      break
    }
    case 'recall': {
      let n = 0
      for (const x of it.slots!) {
        const sl = s.slots[x.id]
        if (sl) n += takeOut(s, sl, it.lotExp!)
      }
      for (const sl of slotsOfSku(s, it.skuId!)) sl.hold = false
      for (const x of it.slots!) if (s.slots[x.id]) s.slots[x.id].hold = false
      const where = it.choice === 'lot' ? `WMS の出荷記録から、このロットを送ったかもしれないお客さん ${it.shippedN} 件の一覧を荷主に渡しました` : has(s, 'lot') ? 'ほかのロットも止めていたので、その間の出荷が遅れました' : '期限を記録していないので、どのお客さんに送ったかは分かりません。荷主は、この商品を買った全員に連絡することになります'
      finish(s, it, it.choice === 'lot' || (!has(s, 'lot') && it.by !== 'late'), `期限 ${dateOf(it.lotExp!)} のロット ${n} 個を止めて、荷主へ返しました。${where}`)
      break
    }
    case 'labelError': {
      const o = orderById(s, it.orderIds![0])
      if (o) o.hold = undefined
      const ontime = o && o.status === 'packed' && secOfDay(s.time) < 17 * HOUR && dayIndex(s.time) <= o.dueDay
      finish(s, it, !!ontime, o ? `住所を直して送り状を出しました。${ontime ? '今日の集荷に間に合います' : '今日の集荷には間に合わず、明日出します'}` : '対象の注文が見つかりませんでした')
      break
    }
  }
}

/** 期限が来た：対応していなければ、事務所が遅れて気づいた時の対応 */
function expire(s: GameState, it: OfficeItem): void {
  if (it.status !== 'open') return
  const late = (choice: string) => act(s, it.id, choice, 'late')
  switch (it.kind) {
    case 'importError': return void late('ask')
    case 'linkDown': return void late('vendor')
    case 'cancelReq': {
      // 気づいた時には出荷済み → お客さんが受け取らず、戻ってくる
      const o = orderById(s, it.orderIds![0])
      if (o && o.status !== 'shipped') o.refused = true
      else if (o) {
        o.refused = true
        afterShip(s, o, cust(s, it.customerId))
      }
      it.status = 'done'
      it.by = 'late'
      it.good = false
      it.doneT = s.time
      it.result = '依頼に気づかないまま出荷しました。お客さんは受け取りを断り、荷物は戻ってきます（往復の運賃・満足度 −2）'
      office(s).stats.late++
      changeSatisfaction(cust(s, it.customerId), -2)
      return
    }
    case 'allocShort': return void late('wait')
    case 'adjust': return void late('approve')
    case 'labelError': return void late('ask')
    case 'dateRev': return void late('ask')
    case 'recall': return void late('all')
  }
}

/** 時刻に合わせた処理（engine の 'office' イベント） */
export function onOfficeEvent(s: GameState, d: Record<string, number | string>): void {
  if (d.a === 'gen') return gen(s, String(d.k))
  const it = s.office?.items.find((x) => x.id === d.id)
  if (!it) return
  if (d.a === 'res') return resolve(s, it)
  if (d.a === 'due') return expire(s, it)
  if (d.a === 'show' && it.status === 'open') return notify(s, `🗂️ 事務所に仕事：${title(s, it)}（WMS 画面 → 要対応）`, 'warn')
  if (d.a === 'auto' && it.status === 'open') act(s, it.id, autoChoice(s, it), 'auto')
}

/** 事務員がする、ふつうの対応 */
export function autoChoice(s: GameState, it: OfficeItem): string {
  switch (it.kind) {
    case 'importError': return 'ask'
    case 'linkDown': return 'both'
    case 'cancelReq': return 'cancel'
    case 'allocShort': return 'rush'
    case 'adjust': return 'recount'
    case 'labelError': return 'ask'
    case 'dateRev': return 'ask'
    case 'recall': return has(s, 'lot') ? 'lot' : 'all'
  }
}

// ───────────── 日付逆転・回収（ADR-0061） ─────────────

/**
 * 検品で期限を読んだ時：棚にある同じ商品より古い期限なら、棚に入れる前に止めて事務所へ（日付逆転）。
 * 期限を記録している（期限管理が動いている）時だけ気づける
 */
export function checkDateReverse(s: GameState, lot: StageLot): void {
  // 冷凍・冷蔵は待たせると傷むので、ここでは止めない（庫内で確認する）
  if (!officeOn(s) || !has(s, 'lot') || lot.exp == null || lot.ret || s.skus[lot.skuId].temp) return
  // 今週もう 1 件出ていれば、棚を見て回らない（軽くするため）
  const week = Math.floor(dayIndex(s.time) / 7)
  if (s.daily.dateRev === week) return
  let newest = -1
  for (const sl of slotsOfSku(s, lot.skuId)) {
    if (sl.actual <= 0) continue
    newest = Math.max(newest, sl.exp ?? -1, sl.exp2 ?? -1)
  }
  if (newest < 0 || lot.exp >= newest) return
  // 倉庫全体で 1 週間に 1 件まで（毎日来ると、確認の仕事ばかりになる）
  if (!once(s, 'dateRev', Math.floor(dayIndex(s.time) / 7))) return
  const it = add(s, { kind: 'dateRev', t: s.time, visibleT: s.time, due: s.time + 2 * HOUR, customerId: lot.customerId, skuId: lot.skuId, lotId: lot.id, lotExp: lot.exp, shelfExp: newest })
  lot.hold = it.id
  tx(s, { kind: 'inspect', who: 'WMS', from: 'handy', to: 'wms', ref: lot.inboundId, ok: false, table: '入荷実績（日付逆転）', text: `日付逆転：${s.skus[lot.skuId].name} の期限 ${dateOf(lot.exp)} は、棚にある物（${dateOf(newest)}）より古い。棚入れを止めて事務所へ` })
}

/** 回収の連絡：期限を記録している 1 層だけの区画から、ロット（期限）を 1 つ選ぶ */
function genRecall(s: GameState): void {
  const cands = Object.values(s.slots).filter((sl) => sl.skuId && sl.exp != null && sl.exp2 == null && sl.actual > 0 && !sl.hold && sl.outgoing === 0 && sl.incoming === 0)
  if (cands.length === 0) return
  const one = rng.pick(s, cands)
  const skuId = one.skuId!
  const exp = one.exp!
  const sku = s.skus[skuId]
  const targets = cands.filter((sl) => sl.skuId === skuId && sl.exp === exp)
  const shippedN = s.shipped.filter((r) => s.time - r.shippedT < 30 * DAY && r.lines.some((l) => l.skuId === skuId)).length
  tx(s, { kind: 'order', who: cust(s, sku.customerId).name, from: 'client', to: 'wms', ref: skuId, ok: false, table: '回収依頼', text: `回収の連絡：${sku.name} の期限 ${dateOf(exp)} のロットに異物が入っているかもしれない。出荷を止めて、送った先を教えてほしい` })
  add(s, { kind: 'recall', t: s.time, visibleT: s.time, due: s.time + 2 * HOUR, customerId: sku.customerId, skuId, lotExp: exp, shippedN, slots: targets.map((sl) => ({ id: sl.id, book: sl.book, counted: sl.actual })) })
}

function slotsOfSku(s: GameState, skuId: string): Slot[] {
  return Object.values(s.slots).filter((sl) => sl.skuId === skuId)
}

/** 回収：区画から、その期限の物を全部出して荷主へ返す（出荷作業に入っている区画はそのまま） */
function takeOut(s: GameState, sl: Slot, exp: number): number {
  if (!sl.skuId || sl.exp !== exp || sl.exp2 != null || sl.outgoing > 0 || sl.incoming > 0 || sl.actual <= 0) return 0
  const n = sl.actual
  s.counters.unitsRemoved[sl.skuId] = (s.counters.unitsRemoved[sl.skuId] ?? 0) + n
  if (sl.bookSkuId === sl.skuId) sl.book = Math.max(0, sl.book - n)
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
  return n
}

/** 見た（時間を止めない） */
export function markSeen(s: GameState): void {
  for (const it of openItems(s)) it.seen = true
}

// ───────────── 部品 ─────────────

/** 止めていた注文を WMS に入れる */
function release(s: GameState, o: Order, why: string): void {
  if (s.orders.some((x) => x.id === o.id)) return
  s.orders.push(o)
  tx(s, { kind: 'order', who: '事務所', from: 'pc', to: 'wms', ref: o.id, table: '受注', after: '新規', text: `受注を取り込んだ ${orderNo(o.id)}（${why}）` })
  trail(o, s.time, 'order', '事務所', `WMS に取り込んだ（${why}）`)
}

/**
 * 出荷を取り消す。状態によってやることが違う（WMS の受注一覧の「取消」と同じ）。
 * 戻り値は何をしたかの説明
 */
export function cancelOrder(s: GameState, o: Order, who: 'office' | 'you'): string {
  const name = orderNo(o.id)
  if (o.status === 'waiting' || o.status === 'backorder') {
    s.orders = s.orders.filter((x) => x.id !== o.id)
    s.counters.cancelledOrders = (s.counters.cancelledOrders ?? 0) + 1
    tx(s, { kind: 'order', who: who === 'you' ? '社長' : '事務所', from: 'pc', to: 'wms', ref: o.id, table: '受注（状態）', before: o.status === 'waiting' ? '受注' : '欠品', after: '取消', text: `${name} を取消（引当前なので、取り消すだけ）` })
    return `${name} は引当前でした。WMS で取り消すだけで済みました`
  }
  if (o.status === 'picking') {
    o.stop = true
    trail(o, s.time, 'error', '事務所', '出荷取消：梱包台で止める指示')
    tx(s, { kind: 'order', who: who === 'you' ? '社長' : '事務所', from: 'pc', to: 'handy', ref: o.id, table: '受注（状態）', before: '引当済・ピッキング中', after: '取消（作業中止）', text: `${name} を取消 → ピッキング中の人のハンディに「梱包しないで棚に戻す」と表示` })
    return `${name} はピッキング中でした。梱包台で止めて、取った物を棚に戻します（作業はむだになりましたが、出荷は防げました）`
  }
  if (o.status === 'packed') {
    unpack(s, o)
    return `${name} は梱包済みでした。箱を開けて、商品を棚入れ待ちに戻しました（出荷は防げました）`
  }
  // 出荷済み：配達止め・返送
  post(s, `${cust(s, o.customerId).name}：配達止め・返送の運賃`, [['expMisship', OFFICE.returnFee, 0], ['cash', 0, OFFICE.returnFee]], { tag: '返送運賃' })
  const lines = o.picked.map((p) => `${p.skuId}:${p.qty}`).join(',')
  if (lines) schedule(s, s.time + 2 * DAY, 'returnArrive', { c: o.customerId, lines })
  return `${name} はもう出荷済みでした。運送会社に配達を止めてもらい、返送してもらいます（運賃 ${OFFICE.returnFee} 円）`
}

/** 梱包済み・ピッキング済みの注文をほどいて、商品を棚入れ待ちに戻す（物の数は変わらない） */
export function unpack(s: GameState, o: Order): void {
  s.parcels = s.parcels.filter((p) => p.orderId !== o.id)
  s.parcels.forEach((p, i) => (p.cell = i))
  let cell = s.staging.reduce((a, l) => Math.max(a, l.cell + 1), 0)
  const by = new Map<string, { qty: number; exp?: number }>()
  for (const p of o.picked) {
    const x = by.get(p.skuId) ?? { qty: 0, exp: p.exp ?? undefined }
    x.qty += p.qty
    if (p.exp != null && (x.exp === undefined || p.exp < x.exp)) x.exp = p.exp
    by.set(p.skuId, x)
  }
  for (const [skuId, x] of by) {
    const sku = s.skus[skuId]
    const lot: StageLot = {
      id: `lot${s.idSeq++}`, inboundId: `cancel-${o.id}`, customerId: sku.customerId, skuId, cases: Math.max(1, Math.ceil(x.qty / sku.unitsPerCase)),
      actual: x.qty, book: x.qty, state: 'checked', cell: cell++, t: s.time, exp: x.exp,
    }
    s.staging.push(lot)
  }
  s.orders = s.orders.filter((x) => x.id !== o.id)
  s.counters.cancelledOrders = (s.counters.cancelledOrders ?? 0) + 1
  tx(s, { kind: 'return', who: '事務所', from: 'pc', to: 'wms', ref: o.id, table: '受注（状態）', before: o.status === 'packed' ? '梱包済' : 'ピッキング中', after: '取消', text: `${orderNo(o.id)} を取消：箱を開けて商品を棚入れ待ちへ（${[...by].map(([k, v]) => `${s.skus[k].name}×${v.qty}`).join('・')}）` })
}

/** 分納：ある商品の行だけ別の注文にして先に出す。分けられたら true */
export function splitOrder(s: GameState, o: Order): boolean {
  if (o.status !== 'backorder' || o.lines.length < 2) return false
  const free: Record<string, number> = {}
  for (const sl of Object.values(s.slots)) if (sl.bookSkuId && !sl.hold) free[sl.bookSkuId] = (free[sl.bookSkuId] ?? 0) + Math.max(0, Math.min(sl.book, sl.actual) - sl.outgoing)
  const ok = o.lines.filter((l) => (free[l.skuId] ?? 0) >= l.qty)
  const rest = o.lines.filter((l) => !ok.includes(l))
  if (ok.length === 0 || rest.length === 0) return false
  o.lines = rest
  const n: Order = { ...o, id: `o${s.idSeq++}`, lines: ok, status: 'waiting', picked: [], trail: [...(o.trail ?? [])] }
  trail(n, s.time, 'order', '事務所', `分納：${orderNo(o.id)} のうち、ある商品だけ先に出す`)
  trail(o, s.time, 'order', '事務所', `分納：残り ${rest.length} 行は入荷待ち（先に出す分は ${orderNo(n.id)}）`)
  s.orders.push(n)
  tx(s, { kind: 'alloc', who: '事務所', from: 'pc', to: 'wms', ref: o.id, table: '受注', before: `${o.lines.length + ok.length}行`, after: `${rest.length}行＋${ok.length}行`, text: `分納：${orderNo(o.id)} を 2 つに分けて、${ok.length} 行を先に出荷（${orderNo(n.id)}）` })
  return true
}

/** 急ぎの入荷：欠品の注文に要る分＋1 週間分 */
function rushLines(s: GameState, c: Customer, orders: Order[]) {
  const need: Record<string, number> = {}
  for (const o of orders) for (const l of o.lines) need[l.skuId] = (need[l.skuId] ?? 0) + l.qty
  const coming = new Set(s.inbounds.filter((i) => i.status === 'scheduled' && i.customerId === c.id && i.arriveT < s.time + 2 * DAY).flatMap((i) => i.lines.map((l) => l.skuId)))
  const lines = []
  for (const [skuId, q] of Object.entries(need)) {
    if (coming.has(skuId)) continue
    const sku = s.skus[skuId]
    const cases = Math.max(1, Math.ceil((q + weeklyDemand(s, c, sku)) / sku.unitsPerCase))
    lines.push({ skuId, cases, declared: cases * sku.unitsPerCase, actual: cases * sku.unitsPerCase })
  }
  return lines
}

/** 帳簿を n にする（在庫調整）。足りなかった分は弁償 */
function fixSlot(s: GameState, sl: Slot, n: number): void {
  const before = sl.book
  const sku = sl.bookSkuId ? s.skus[sl.bookSkuId] : sl.skuId ? s.skus[sl.skuId] : null
  if (sku && sl.bookSkuId === sl.skuId && before > n) {
    const v = (before - n) * sku.value
    post(s, `在庫調整で足りなかった商品を弁償（${locCode(s, sl)}）`, [['expCompensation', v, 0], ['cash', 0, v]], { tag: '商品の弁償' })
  }
  sl.book = n
  sl.bookSkuId = n > 0 ? (sl.skuId ?? sl.bookSkuId) : null
  sl.hold = false
  s.kpi.stocktakeDiff++
  tx(s, { kind: 'stock', who: '事務所', from: 'pc', to: 'wms', ref: sl.id, table: `在庫（${locCode(s, sl)}）`, before: `${before}個`, after: `${n}個`, text: `在庫調整を承認：${locCode(s, sl)} ${before} → ${n} 個`, truth: n !== sl.actual ? `実物は ${sl.actual} 個（数え間違いのまま）` : undefined })
}

/** 社長が在庫照会から「この棚を数えて」と指示する（循環棚卸の作業を 1 つ） */
export function orderCount(s: GameState, slotId: string): { ok: boolean; reason?: string } {
  const sl = s.slots[slotId]
  if (!sl) return { ok: false, reason: '棚が見つかりません' }
  if (s.tasks.some((t) => t.type === 'cycle' && t.rackId === sl.rackId)) return { ok: false, reason: 'このラックはもう数える予定に入っています' }
  s.tasks.push({ id: `t${s.idSeq++}`, type: 'cycle', status: 'open', assignee: null, createdT: s.time, rackId: sl.rackId, priority: 2 })
  tx(s, { kind: 'count', who: '社長', from: 'pc', to: 'handy', ref: sl.id, table: '棚卸指示', text: `棚卸指示：${locCode(s, sl)} のラックを数える（手の空いた人のハンディへ）` })
  return { ok: true }
}

/** 受注一覧から社長が取消する（取消の依頼が来ていれば、それも済ませる） */
export function cancelFromList(s: GameState, orderId: string): { ok: boolean; reason?: string; text?: string } {
  const o = orderById(s, orderId)
  if (!o) return { ok: false, reason: '注文が見つかりません' }
  if (o.status === 'shipped') return { ok: false, reason: '出荷済みです（取消依頼が来ていれば、要対応から返送を頼めます）' }
  if (o.stop) return { ok: false, reason: 'もう取消の指示を出しています' }
  const req = s.office?.items.find((x) => x.kind === 'cancelReq' && x.status === 'open' && x.orderIds?.includes(o.id))
  if (req) {
    act(s, req.id, 'cancel', 'you')
    return { ok: true, text: req.result }
  }
  return { ok: true, text: cancelOrder(s, o, 'you') }
}

/** 連携の画面から、止まっている荷主の注文を CSV で手取込する */
export function manualImport(s: GameState, customerId: string): { ok: boolean; reason?: string } {
  const id = s.office?.down[customerId]
  const it = id ? s.office!.items.find((x) => x.id === id) : undefined
  if (!it || it.status !== 'open') return { ok: false, reason: 'この荷主の連携は止まっていません（または対応中です）' }
  return act(s, it.id, 'both', 'you')
}

/** 集荷：送り状が出ていない荷物は積めない */
export function blockedAtPickup(o: Order): boolean {
  return !!o.hold
}

/** 番地なしで出した荷物は、数日後に戻ってくる */
export function afterShip(s: GameState, o: Order, c: Customer): void {
  if (!o.badAddress && !o.refused) return
  post(s, `${c.name}：${o.badAddress ? '宛先不明' : '受け取り拒否'}の返送運賃`, [['expMisship', OFFICE.returnFee, 0], ['cash', 0, OFFICE.returnFee]], { tag: '返送運賃' })
  if (o.badAddress) changeSatisfaction(c, -1)
  const lines = o.picked.map((p) => `${p.skuId}:${p.qty}`).join(',')
  if (lines) schedule(s, s.time + 3 * DAY, 'returnArrive', { c: c.id, lines })
}

/** 古い項目の掃除・状態の確認（毎晩） */
export function officeNight(s: GameState): void {
  const st = s.office
  if (!st) return
  // 止まっている荷主が契約を終えたら、止めていた注文は捨てる
  for (const [cid, id] of Object.entries(st.down)) {
    const c = s.customers.find((x) => x.id === cid)
    if (!c || c.status !== 'active') {
      delete st.down[cid]
      const it = st.items.find((x) => x.id === id)
      if (it && it.status !== 'done') finish(s, it, false, '荷主との契約が終わりました')
    }
  }
}

