/** 毎日・毎月の出来事、注文と入荷の発生、トラック */
import { config, DAY, HOUR } from './config'
import { dayIndex, daysInMonth, isBusinessDay, monthKey, nextBusinessDay, secOfDay, toDate } from './calendar'
import { baseFees, issueInvoices, postRecords, record } from './billing'
import { changeSatisfaction, replenish } from './customers'
import { cash, plForMonth } from './ledger'
import { monthlyCredit } from './funding'
import { dailyCycle, monthlyFee } from './wms'
import { fiscalYearEnd, monthEndCosts } from './finance'
import { card, notify } from './notify'
import { checkProgress, monthCards } from './progress'
import { schedule } from './queue'
import * as rng from './rng'
import type { Customer, GameState, Kpi, MonthStat, Order, StageLot } from './types'
import { resetMonthHours } from './staff'
import { dispatchWork, retryBackorders } from './work'
import { slotsByCustomer } from './warehouse'
import { b2bLines, demandMult, endTemps, expirySweep, part2, peakNotice, peakOf, returnsBacklog } from './part2'
import { accuracy, checkForecast, planPartTime, planRelocations, replenishMult } from './ai'
import { checkRank, judgeChallenges, newChallenges } from './career'
import { compact } from './compact'

const SH = config.staff.shift

export function emptyKpi(): Kpi {
  return {
    ordersShipped: 0, onTime: 0, late: 0, misShip: 0, caughtAtCheck: 0, shortageFound: 0, stocktakeDiff: 0, backorders: 0,
    workSec: { walk: 0, search: 0, pick: 0, pack: 0, inspect: 0, putaway: 0, other: 0 },
    laborHours: 0, overtimeHours: 0, unitsShipped: 0, unitsInspected: 0,
    returns: 0, returnsDone: 0, returnsLost: 0, expired: 0, expiryComplaints: 0, b2bOrders: 0, b2bRejected: 0, aiMiss: 0, peakLate: 0,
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
    at(config.operations.pickup - 10 * 60, 'pickupArrive')
    at(config.operations.pickup, 'pickup')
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
  const lines: Order['lines'] = []
  const day = dayIndex(s.time)
  if (c.b2b) {
    // 法人：ケースでまとめて。前日までの注文を翌営業日に納品
    lines.push(...b2bLines(s, c))
    s.orders.push({ id: `o${s.idSeq++}`, customerId: c.id, lines, receivedT: s.time, dueDay: nextBusinessDay(day + 1), status: 'waiting', picked: [], wrong: false, reship: false, shippedT: null, b2b: true })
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
  const dueDay = isBusinessDay(day) && secOfDay(s.time) < config.operations.cutoff ? day : nextBusinessDay(day + 1)
  s.orders.push({ id: `o${s.idSeq++}`, customerId: c.id, lines, receivedT: s.time, dueDay, status: 'waiting', picked: [], wrong: false, reship: false, shippedT: null })
  dispatchWork(s)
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
  s.trucks.push({ id: `tr${s.idSeq++}`, kind: 'inbound', inboundId: ib.id, arriveT: s.time, leaveT: unloadT + 60, driveSec: TRUCK_DRIVE })
  schedule(s, unloadT, 'inboundUnloaded', { id: ib.id })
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
    while (casesLeft > 0) {
      const n = Math.min(4, casesLeft)
      const a = casesLeft === n ? actualLeft : Math.min(actualLeft, n * sku.unitsPerCase)
      const lot: StageLot = { id: `lot${s.idSeq++}`, inboundId: ib.id, customerId: ib.customerId, skuId: l.skuId, cases: n, actual: a, book: null, state: 'unchecked', cell: cell++, exp: l.exp }
      s.staging.push(lot)
      casesLeft -= n
      actualLeft -= a
    }
  }
  dispatchWork(s)
}

export function pickupArrive(s: GameState): void {
  s.trucks.push({ id: `tr${s.idSeq++}`, kind: 'carrier', arriveT: s.time, leaveT: s.time + 20 * 60, driveSec: 30 })
}

export function dayClose(s: GameState): void {
  // 保管料：今日、何かが置いてあった区画の数 × 日割り単価
  const used = slotsByCustomer(s)
  for (const c of s.customers) {
    const n = used[c.id] ?? 0
    if (c.status === 'active' && n > 0) record(s, c.id, 'storage', n, n * c.prices.storagePerSlotDay)
  }
  postRecords(s)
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
  s.months.push(stat)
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
