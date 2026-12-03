/**
 * 冷凍・冷蔵（ADR-0058）と、事務所の入庫指示（ADR-0059）・引当のルール（FIFO／FEFO）。
 * ここは「決まりと計算」だけ。現場の手順は work.ts、画面は ui/wms/PutPlan.tsx。
 */
import { config, DAY } from './config'
import { dayIndex } from './calendar'
import { locCode } from './codes'
import { has } from './wms'
import { rowOf, slotList } from './warehouse'
import { shippable } from './part2'
import type { GameState, Inbound, Order, Slot, Sku, StageLot, Zone } from './types'

export const ZONE_NAME: Record<Zone, string> = { chilled: '冷蔵', frozen: '冷凍' }
export const zoneName = (z?: Zone): string => (z ? ZONE_NAME[z] : '常温')

/** その商品を、その区画に置いてよいか（温度帯が同じであること） */
export function zoneOk(sku: Pick<Sku, 'temp'>, sl: Pick<Slot, 'zone'>): boolean {
  return (sku.temp ?? null) === (sl.zone ?? null)
}

/** 温度帯が違う時の、WMS のエラー文 */
export function zoneError(sku: Pick<Sku, 'temp' | 'name'>, sl: Slot): string {
  return `E-3102 温度帯が違います：${sku.name} は${zoneName(sku.temp)}品、この棚は${zoneName(sl.zone)}です`
}

/**
 * 品温（入荷場に置かれてからの経過で上がる）。測った値は決まった式で出す（乱数を使わない＝結果が変わらない）。
 * 冷凍：−21℃ から 1 分 0.15℃ ずつ上がる。冷蔵：3℃ から 1 分 0.08℃。
 */
export function probeTemp(zone: Zone, minutes: number, seed = 0): number {
  const wob = ((seed * 7919) % 7) / 10 - 0.3
  return zone === 'frozen' ? Math.round((-21 + minutes * 0.15 + wob) * 10) / 10 : Math.round((3 + minutes * 0.08 + wob) * 10) / 10
}
export const tempOk = (zone: Zone, c: number): boolean => c <= config.temp[zone].limit
export const fmtC = (c: number): string => `${c > 0 ? '+' : c < 0 ? '−' : ''}${Math.abs(c).toFixed(1)}℃`

/** 入荷場に出してから何分たったか（冷凍・冷蔵の山だけ記録がある） */
export function outMinutes(s: GameState, lot: Pick<StageLot, 't'>): number {
  return lot.t === undefined ? 0 : Math.max(0, Math.round((s.time - lot.t) / 60))
}

/** 冷凍・冷蔵の山の、外に置いておける残り分数（マイナスなら過ぎている） */
export function minutesLeft(s: GameState, lot: StageLot): number | null {
  const z = s.skus[lot.skuId]?.temp
  if (!z || lot.ret) return null
  return config.temp[z].outMin - outMinutes(s, lot)
}

/** 一般のお客さんへ出してよい残り日数。賞味期間が 60 日以下のチルドは、期間の 4 割（30 日の決まりのままだとほとんど出せない） */
export function b2cMinDays(sku: Pick<Sku, 'shelfDays'> | null | undefined): number {
  const d = config.part2.expiry.b2cMinDays
  return sku?.shelfDays && sku.shelfDays <= 60 ? Math.min(d, Math.ceil(sku.shelfDays * 0.4)) : d
}

// ───────────── 入庫指示（事務所） ─────────────

export type Cand = {
  slot: Slot
  /** あと何個入るか */
  room: number
  /** 同じ商品がもう入っている（補充） */
  same: boolean
  /** 入口（入荷場）からの距離（m の目安） */
  dist: number
  /** 選べない理由（温度帯が違う・ほかの商品がある・ロック中） */
  block?: string
  /** 選べるが気をつけること */
  warn?: string
}

/**
 * ほかの入荷の行に指示済みの棚（棚 → 「入荷|商品」）。同じ空き棚を 2 つの商品に勧めない（予約）。
 * 同じ時刻の中では使い回す
 */
const resMemo = new WeakMap<GameState, { t: number; n: number; map: Map<string, string> }>()
export function reservedSlots(s: GameState): Map<string, string> {
  const n = s.inbounds.length
  const m = resMemo.get(s)
  if (m && m.t === s.time && m.n === n) return m.map
  const map = new Map<string, string>()
  for (const ib of s.inbounds) {
    if (!ib.plan || ib.status === 'done') continue
    for (const [sku, ids] of Object.entries(ib.plan)) for (const id of ids) map.set(id, `${ib.id}|${sku}`)
  }
  resMemo.set(s, { t: s.time, n, map })
  return map
}
/** 指示を変えた時は、覚えておいた予約を捨てる */
export const forgetReserved = (s: GameState): void => void resMemo.delete(s)

/** 入荷場からの距離の目安（横 ＋ 奥の列） */
function distOf(s: GameState, sl: Slot): number {
  return Math.round(Math.abs(sl.access.x - s.layout.dock.x) + Math.abs(sl.access.z - s.layout.dock.z) + rowOf(sl.access.z) * 2)
}

/** 入庫指示の候補：同じ商品の棚（空きがあるもの）と、同じ温度帯の空き棚（近い順）。温度帯の違う棚も「選べない」として少し出す */
export function candidates(s: GameState, skuId: string, exp?: number, n = 14, own?: string): Cand[] {
  const sku = s.skus[skuId]
  const res = reservedSlots(s)
  const per = sku.unitsPerSlot
  const out: Cand[] = []
  const lot = has(s, 'lot')
  for (const sl of slotList(s)) {
    const ok = zoneOk(sku, sl)
    if (sl.skuId === skuId || (sl.bookSkuId === skuId && sl.actual > 0)) {
      const room = per - sl.actual - sl.incoming
      if (room <= 0) continue
      const mixed = exp !== undefined && sl.exp != null && sl.exp !== exp
      out.push({ slot: sl, room, same: true, dist: distOf(s, sl), block: sl.hold ? '在庫差異の承認待ち（ロック中）' : undefined, warn: mixed ? `期限が違う物（${sl.exp! < exp! ? 'こちらが古い' : 'こちらが新しい'}）と同じ棚。${lot ? 'WMS は奥・手前の 2 層で記録' : '紙だと古い物が奥に残りやすい'}` : undefined })
    } else if (sl.skuId === null && sl.actual === 0 && sl.incoming === 0 && sl.book === 0) {
      const r = res.get(sl.id)
      const other = r && r !== own ? r : undefined
      out.push({ slot: sl, room: per, same: false, dist: distOf(s, sl), block: !ok ? zoneError(sku, sl) : sl.hold ? 'ロック中' : other ? `ほかの入荷（${s.skus[other.split('|')[1]]?.name ?? ''}）に指示済み` : undefined })
    }
  }
  const good = out.filter((c) => !c.block).sort((a, b) => Number(b.same) - Number(a.same) || a.dist - b.dist || a.slot.level - b.slot.level)
  const bad = out.filter((c) => c.block && !zoneOk(sku, c.slot)).sort((a, b) => a.dist - b.dist).slice(0, 3)
  return [...good.slice(0, n), ...bad]
}

/** 指示してよいか。だめなら理由（WMS のエラー文） */
export function planCheck(s: GameState, inboundId: string, skuId: string, slotIds: string[]): string | null {
  if (s.company.wms !== 'active') return '入庫指示は WMS が稼働してから使えます'
  const ib = s.inbounds.find((x) => x.id === inboundId)
  if (!ib || ib.status === 'done') return 'この入荷はもう終わっています'
  const sku = s.skus[skuId]
  if (!sku || !ib.lines.some((l) => l.skuId === skuId)) return 'この入荷にない商品です'
  const res = reservedSlots(s)
  for (const id of slotIds) {
    const sl = s.slots[id]
    if (!sl) return `棚 ${id} がありません`
    const r = res.get(id)
    if (r && r !== `${inboundId}|${skuId}` && sl.skuId === null) return `E-3105 ${locCode(s, sl)} はほかの入荷（${s.skus[r.split('|')[1]]?.name ?? ''}）に指示済みです`
    if (!zoneOk(sku, sl)) return zoneError(sku, sl)
    if (sl.skuId !== null && sl.skuId !== skuId) return `E-3103 ${locCode(s, sl)} にはほかの商品（${s.skus[sl.skuId]?.name ?? '?'}）が入っています`
    if (sl.hold) return `E-3104 ${locCode(s, sl)} は在庫差異の承認待ちでロック中です`
  }
  return null
}

/** WMS の提案（今決めるなら）：候補の上から、量が入るまで */
export function suggest(s: GameState, skuId: string, qty: number, exp?: number, own?: string): string[] {
  const out: string[] = []
  let left = qty
  for (const c of candidates(s, skuId, exp, 40, own)) {
    if (left <= 0) break
    if (c.block) continue
    out.push(c.slot.id)
    left -= c.room
  }
  return out
}

/** 入荷の行のうち、まだ棚に入れ終わっていないもの（入庫指示の画面の行） */
export type PlanRow = { ib: Inbound; skuId: string; cases: number; qty: number; exp?: number; exp2?: number; state: '到着前' | '荷下ろし' | '検品待ち' | '検品中' | '指示待ち' | '空き棚なし' | '棚入れ中' | '完了'; plan: string[]; by?: 'you' | 'clerk' | 'wms' }
export function planRows(s: GameState): PlanRow[] {
  const rows: PlanRow[] = []
  // 温度帯ごとの空き棚の数と、商品ごとの「同じ商品の棚の空き」（1 回なめるだけ）
  const empty: Record<string, number> = {}
  const sameRoom = new Map<string, number>()
  for (const sl of slotList(s)) {
    if (sl.hold) continue
    if (sl.skuId === null && sl.actual === 0 && sl.incoming === 0 && sl.book === 0) empty[sl.zone ?? 'ambient'] = (empty[sl.zone ?? 'ambient'] ?? 0) + 1
    else if (sl.skuId) sameRoom.set(sl.skuId, (sameRoom.get(sl.skuId) ?? 0) + Math.max(0, s.skus[sl.skuId].unitsPerSlot - sl.actual - sl.incoming))
  }
  const noRoom = (skuId: string) => !(empty[s.skus[skuId].temp ?? 'ambient'] ?? 0) && !(sameRoom.get(skuId) ?? 0)
  for (const ib of s.inbounds) {
    if (ib.status === 'done') continue
    for (const l of ib.lines) {
      const lots = s.staging.filter((x) => x.inboundId === ib.id && x.skuId === l.skuId && !x.ret)
      if (ib.status === 'unloaded' && lots.length === 0) continue
      const state: PlanRow['state'] =
        ib.status === 'scheduled' ? '到着前'
        : ib.status === 'arrived' ? '荷下ろし'
        : lots.some((x) => x.state === 'unchecked') ? '検品待ち'
        : lots.some((x) => x.state === 'checking') ? '検品中'
        : lots.some((x) => x.state === 'moving') ? '棚入れ中'
        : noRoom(l.skuId) ? '空き棚なし'
        : '指示待ち'
      rows.push({ ib, skuId: l.skuId, cases: l.cases, qty: lots.length ? lots.reduce((a, x) => a + x.actual, 0) : l.declared, exp: l.exp, exp2: l.exp2, state, plan: ib.plan?.[l.skuId] ?? [], by: ib.planBy?.[l.skuId] })
    }
  }
  return rows
}

/** 事務所が指示する設定で、検品が済んだのに指示がない山（事務員が 30 分で代わりに出す） */
export const CLERK_WAIT = 30 * 60
export function needsPlan(s: GameState, lot: StageLot): boolean {
  if (s.settings.putawayPlan !== 'office' || s.company.wms !== 'active' || lot.ret) return false
  const ib = s.inbounds.find((x) => x.id === lot.inboundId)
  return !!ib && !ib.plan?.[lot.skuId]?.length
}
/** 事務員が代わりに指示を出す（WMS の提案のまま） */
export function clerkPlan(s: GameState, lot: StageLot): void {
  const ib = s.inbounds.find((x) => x.id === lot.inboundId)
  if (!ib) return
  const qty = s.staging.filter((x) => x.inboundId === ib.id && x.skuId === lot.skuId).reduce((a, x) => a + x.actual, 0)
  const plan = suggest(s, lot.skuId, qty, lot.exp, `${ib.id}|${lot.skuId}`)
  if (plan.length === 0) return
  forgetReserved(s)
  ib.plan ??= {}
  ib.planBy ??= {}
  ib.plan[lot.skuId] = plan
  ib.planBy[lot.skuId] = 'clerk'
}

// ───────────── 引当のルール（FIFO／FEFO） ─────────────

export type AllocRule = 'fifo' | 'fefo'
export const RULE_NAME: Record<AllocRule, string> = { fifo: '先入れ先出し（FIFO：入荷日の古い順）', fefo: '期限順（FEFO：賞味期限の早い順）' }
export function ruleOf(s: GameState, customerId: string): AllocRule {
  return s.customers.find((c) => c.id === customerId)?.rule ?? 'fefo'
}

/** 候補の区画を、荷主のルールで並べる。fefo は前と同じ並べ方（期限だけ） */
export function sortByRule(list: Slot[], rule: AllocRule): void {
  if (rule === 'fifo') list.sort((a, b) => (a.rcv ?? 1e9) - (b.rcv ?? 1e9) || (a.exp ?? 1e9) - (b.exp ?? 1e9))
  else list.sort((a, b) => (a.exp ?? 1e9) - (b.exp ?? 1e9))
}

/** なぜその棚から取るのか（引当の記録とハンディ・追跡の画面用）。同じ商品のほかの棚と比べる */
export function allocWhy(s: GameState, o: Order, skuId: string, chosen: Slot[], pool?: Slot[]): string {
  if ((pool && pool.length < 2) || !has(s, 'lot')) return ''
  const sku = s.skus[skuId]
  if (!sku?.shelfDays) return ''
  const rule = ruleOf(s, o.customerId)
  const all = (pool ?? slotList(s)).filter((x) => x.bookSkuId === skuId && x.book > 0 && x.exp != null)
  if (all.length < 2) return ''
  const day = (d: number | null | undefined) => (d == null ? '—' : dateOf(d))
  const ng = all.filter((x) => !shippable(s, x, o))
  const parts = [`${rule === 'fifo' ? 'FIFO' : 'FEFO'}`]
  const first = chosen[0]
  if (first) parts.push(`→ ${locCode(s, first)}（入荷 ${day(first.rcv)}・期限 ${day(first.exp)}）`)
  for (const x of ng.slice(0, 2)) parts.push(`${locCode(s, x)}（期限 ${day(x.exp)}）は${o.b2b ? '納品期限（1/3 ルール）' : '出荷できる期限'}を過ぎるので除外`)
  return parts.join(' ')
}

/** 日の番号 → 「12/12」 */
export function dateOf(d: number): string {
  const dt = new Date(Date.UTC(config.start.date.y, config.start.date.m - 1, config.start.date.d) + d * DAY * 1000)
  return `${dt.getUTCMonth() + 1}/${dt.getUTCDate()}`
}
export const today = (s: GameState): number => dayIndex(s.time)
