/**
 * AI 時代（docs/07 §5）。いちばん伝えたいこと：
 *   「AI は WMS のデータの上で動く。データが不正確なら、AI は間違いを速く・大きくする」
 * だから効き目（aiFactor）は在庫精度とマスタの登録状況で決まり、低いと逆効果になる。
 */
import { config, HOUR } from './config'
import { dayIndex, isBusinessDay } from './calendar'
import { capacityHours, weeklyDemand } from './customers'
import { card, notify, once } from './notify'
import * as rng from './rng'
import { zoneOk } from './cold'
import type { GameState, Slot } from './types'
import { MAIN_AISLE_Z, slotList } from './warehouse'
import { addEffect, has } from './wms'

const A = config.ai

/**
 * 在庫精度：物があるはずの区画のうち、帳簿と棚が一致している割合。
 * （WMS の帳簿が正しいか。AI が見ているのはこの帳簿）
 */
export function accuracy(s: GameState): number {
  let n = 0
  let ok = 0
  for (const sl of slotList(s)) {
    if (sl.actual === 0 && sl.book === 0) continue
    n++
    if (sl.book === sl.actual && (sl.actual === 0 || sl.bookSkuId === sl.skuId)) ok++
  }
  return n === 0 ? 1 : ok / n
}

/** マスタ（商品の情報）が登録済みの割合 */
export function masterCoverage(s: GameState): number {
  const pending = new Set(s.wms.masterPending ?? [])
  let all = 0
  let done = 0
  for (const c of s.customers) {
    if (c.status !== 'active') continue
    all += c.skuIds.length
    if (!pending.has(c.id)) done += c.skuIds.length
  }
  return all === 0 ? 1 : done / all
}

/** WMS で記録した月の数（予測の材料） */
export function historyMonths(s: GameState): number {
  return s.months.filter((m) => m.wms).length
}

/** データの質（0〜1）＝ 在庫精度 × マスタ */
export function dataQuality(s: GameState): number {
  return accuracy(s) * masterCoverage(s)
}

/** AI の効き目（0〜1）。在庫精度 90% で 0、98.5% で 100% */
export function aiFactor(s: GameState, q = dataQuality(s)): number {
  return Math.max(0, Math.min(1, (q - A.accuracyZero) / (A.accuracyFull - A.accuracyZero)))
}

// ───────────── AI 需要予測・人員計画 ─────────────

/**
 * 毎朝（予定を組む前）：今日の注文数を予測して、パートの時間を決める。
 * 予測の誤差は、データの質と履歴の長さで決まる。外れると、暇な日に人が余ったり、忙しい日に足りなかったりする。
 * 戻り値：パートの始業・終業（秒）。予測なしなら null。
 */
export function planPartTime(s: GameState, day: number, ordersToday: number): { start: number; end: number } | null {
  if (!has(s, 'aiForecast') || !isBusinessDay(day)) return null
  const hist = Math.min(1, historyMonths(s) / A.historyMonths)
  const f = aiFactor(s)
  const sd = 0.06 + (1 - f * hist) * 0.45
  const predicted = Math.max(0, ordersToday * (1 + rng.normal(s) * sd))
  // 1 件あたりの作業時間（先月の実績から）を使って、必要な時間を出す
  const last = s.months[s.months.length - 1]?.kpi
  const perOrder = last && last.ordersShipped > 0 ? (last.workSec.walk + last.workSec.search + last.workSec.pick + last.workSec.pack) / last.ordersShipped : 240
  const needH = (predicted * perOrder) / HOUR
  const capH = capacityHours(s) / 21
  const pt = config.staff.parttime
  s.daily.aiPredicted = Math.round(predicted)
  s.daily.aiActual = ordersToday
  if (needH > capH * A.forecast.heavy) {
    s.daily.aiPlan = 1
    return { start: pt.start, end: A.forecast.extendEnd }
  }
  if (needH < capH * A.forecast.light) {
    s.daily.aiPlan = -1
    // 暇な日はパートを午後からに（来ない時間の給料が減る＝効果）
    const parts = s.staff.filter((w) => w.kind === 'parttime' && w.firedT === null && s.time >= w.activeFromT).length
    addEffect(s, 'aiForecast', parts * (A.forecast.lateStart - pt.start))
    return { start: A.forecast.lateStart, end: pt.end }
  }
  s.daily.aiPlan = 0
  return null
}

/** 予測が当たったかを 1 日の終わりに確かめる（外れたら知らせる） */
export function checkForecast(s: GameState): void {
  if (!has(s, 'aiForecast') || s.daily.aiPredicted === undefined) return
  const p = s.daily.aiPredicted
  const a = s.daily.aiActual ?? 0
  if (a > 20 && Math.abs(p - a) / a > 0.35) {
    s.kpi.aiMiss = (s.kpi.aiMiss ?? 0) + 1
    if (once(s, 'aiMissF', dayIndex(s.time)))
      notify(s, `AI の予測が外れました（予測 ${p}件・実際 ${a}件）。${historyMonths(s) < A.historyMonths ? 'まだ過去のデータが少ないためです' : `在庫精度 ${(accuracy(s) * 100).toFixed(1)}% では、AI の材料が足りません`}`, 'warn')
    card(s, 'aiData')
  }
  delete s.daily.aiPredicted
}

/**
 * 荷主の補充の量の倍率。繁忙期は荷主も少し多めに送ってくる（4 割ぶん）が、
 * AI 予測があれば倉庫から「これだけ要ります」と提案できる（効き目の分だけ正確に）。
 */
export function replenishMult(s: GameState, peak: number): number {
  if (peak <= 1) return 1
  const f = has(s, 'aiForecast') ? 0.4 + 0.6 * aiFactor(s) : 0.4
  return 1 + (peak - 1) * f
}

// ───────────── AI ロケーション最適化 ─────────────

function distToTable(s: GameState, sl: Slot): number {
  const tx = s.tables[0]?.pos.x ?? 15
  return Math.abs(sl.access.x - tx) + Math.abs(sl.access.z - MAIN_AISLE_Z) * 0.3 + sl.level * 0.8
}

/**
 * 毎朝：売れ筋なのに遠くにある区画を、近くの空き区画へ移す指示を出す。
 * AI は「帳簿」を見て決める。帳簿が違っていれば、違う物を動かしてしまう。
 */
export function planRelocations(s: GameState): void {
  if (!has(s, 'aiSlotting') || s.tables.length === 0) return
  if (s.tasks.some((t) => t.type === 'relocate')) return
  const slots = slotList(s)
  const demand = (skuId: string) => {
    const sku = s.skus[skuId]
    const c = s.customers.find((x) => x.id === sku.customerId)
    return c && c.status === 'active' ? weeklyDemand(s, c, sku) : 0
  }
  const empty = slots.filter((x) => x.skuId === null && x.actual === 0 && x.book === 0 && x.incoming === 0 && x.outgoing === 0).sort((a, b) => distToTable(s, a) - distToTable(s, b))
  const used = slots
    .filter((x) => x.bookSkuId && x.book > 0 && x.outgoing === 0 && x.incoming === 0)
    .map((x) => ({ x, d: demand(x.bookSkuId!), dist: distToTable(s, x) }))
    .sort((a, b) => b.d - a.d)
  let n = 0
  for (const u of used.slice(0, 20)) {
    if (n >= A.slotting.movesPerDay) break
    // 温度帯の違う棚へは動かさない（常温の物を冷蔵庫へ入れない・ADR-0058）
    const sku = s.skus[u.x.bookSkuId!]
    const i = empty.findIndex((e) => !e.hold && zoneOk(sku, e))
    const to = i < 0 ? undefined : empty[i]
    if (!to || distToTable(s, to) + 3 >= u.dist) continue
    empty.splice(i, 1)
    s.tasks.push({ id: `t${s.idSeq++}`, type: 'relocate', status: 'open', assignee: null, createdT: s.time, fromSlotId: u.x.id, toSlotId: to.id, priority: 7 })
    n++
  }
}

/**
 * 移動を実行：帳簿の物を、実物ごと別の区画へ。
 * 帳簿と中身が違ったら、中身（実物）が動き、帳簿の記録だけが付いていく → ズレが別の場所へ広がる。
 */
export function relocate(s: GameState, fromId: string, toId: string): void {
  const a = s.slots[fromId]
  const b = s.slots[toId]
  if (!a || !b || b.actual > 0 || b.skuId !== null || a.outgoing > 0 || a.incoming > 0) return
  if (a.skuId && !zoneOk(s.skus[a.skuId], b)) return
  const mismatch = a.bookSkuId !== a.skuId || a.book !== a.actual
  b.skuId = a.skuId
  b.actual = a.actual
  b.exp = a.exp ?? null
  b.expQty = a.expQty
  b.exp2 = a.exp2 ?? null
  b.bookSkuId = a.bookSkuId
  b.book = a.book
  a.skuId = null
  a.actual = 0
  a.exp = null
  a.expQty = 0
  a.exp2 = null
  a.bookSkuId = null
  a.book = 0
  if (mismatch) {
    s.kpi.aiMiss = (s.kpi.aiMiss ?? 0) + 1
    if (once(s, 'aiMissS', dayIndex(s.time))) notify(s, `AI の配置替え：${fromId} を ${toId} へ動かしたら、帳簿と中身が違っていました（ズレが別の棚へ移っただけ）`, 'warn')
    card(s, 'aiData')
  }
}

// ───────────── ロボット・自動梱包 ─────────────

/** ピッキングにロボットを付けられるか（3 台まで同時に） */
export function amrAvailable(s: GameState): boolean {
  if (!has(s, 'amr')) return false
  return s.staff.filter((w) => w.amr && w.state === 'busy').length < A.amr.robots
}

/** ロボットが違う棚へ行ってしまう確率（棚の場所の帳簿が違うほど高い） */
export function amrWrongShelf(s: GameState): boolean {
  return rng.chance(s, (1 - accuracy(s)) * 1.5)
}

/** AI の月のまとめに使う */
export function aiSummary(s: GameState) {
  return { accuracy: accuracy(s), master: masterCoverage(s), quality: dataQuality(s), factor: aiFactor(s), history: historyMonths(s) }
}

