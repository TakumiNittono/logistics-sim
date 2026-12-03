/** 自動で遊ぶプレイヤー（テストとバランス確認用）。sim の dispatch だけを使う */
import { config, DAY } from '../src/sim/config'
import { advanceTo, createGame, dispatch } from '../src/sim/engine'
import { mondayLoad, quote } from '../src/sim/customers'
import { cash } from '../src/sim/ledger'
import type { GameState, WmsModuleId } from '../src/sim/types'
import { accuracy } from '../src/sim/ai'
import { maxStaff } from '../src/sim/career'

export function newCompany(seed: number, warehouseId = 'small'): GameState {
  const s = createGame(seed)
  dispatch(s, { type: 'start', capital: 3_000_000, loan: 2_000_000, warehouseId, companyName: 'テスト物流' })
  dispatch(s, { type: 'placeRecommended' })
  // 事務所の仕事（例外処理）は事務員に任せる（自動プレイヤーは画面を見ないので）。手で選ぶ流れは tests/office.test.ts
  s.settings.officeAuto = true
  return s
}

type Memo = { lastAccept: number; lastHire: number; otSeen: number; lateSeen: number; lastSales: number }
const memos = new WeakMap<GameState, Memo>()
function memo(s: GameState): Memo {
  let m = memos.get(s)
  if (!m) memos.set(s, (m = { lastAccept: -99, lastHire: -99, otSeen: 0, lateSeen: 0, lastSales: -99 }))
  return m
}

/** 普通の経営者らしく 1 日ぶん判断する（毎朝 9:30 に呼ぶ想定）。状態は dispatch でしか変えない */
export function sensibleDay(s: GameState): void {
  const m = memo(s)
  const day = Math.floor(s.time / DAY)
  if (s.phase === 'shortage') {
    if (!dispatch(s, { type: 'emergencyLoan' }).ok) dispatch(s, { type: 'declareBankruptcy' })
    return
  }
  while (s.progress.cardQueue.length) dispatch(s, { type: 'ackCard' })
  const c = cash(s)
  const active = s.customers.filter((x) => x.status === 'active')
  const workers = s.staff.filter((w) => w.firedT === null)
  const freeSpots = s.layout.rackSpots.filter((x) => !x.used).length
  const usedSlots = Object.values(s.slots).filter((x) => x.actual > 0 || x.incoming > 0 || x.book > 0).length
  const freeSlots = s.racks.length * 16 - usedSlots

  // 見込み客：人手と区画（買い足せる分も含めて）に余裕があり、支払いが早い客だけ
  for (const p of s.customers.filter((x) => x.status === 'prospect')) {
    const q = quote(s, p)
    const hoursOk = q.usedHours + q.hours <= q.capacityHours && q.monday.need <= q.monday.have + (c > 700_000 ? 9 : 0) // 月曜が足りなければ、契約と同時にパートを 1〜2 人足す
    const tot = s.racks.length * 16
    const roomOk = freeSlots + freeSpots * 16 >= q.slots * 1.2 && (freeSpots > 0 || usedSlots / Math.max(1, tot) < 0.7)
    const cashOk = c > 800_000 + (q.slots > freeSlots ? Math.ceil((q.slots - freeSlots) / 16) * 150_000 : 0)
    if (hoursOk && roomOk && cashOk && day - m.lastAccept >= 14 && p.payTerms.monthsAfter === 1) {
      dispatch(s, { type: 'acceptCustomer', customerId: p.id })
      m.lastAccept = day
      // 見積で見た月曜の不足分だけ、すぐパートを雇う（見積を見て人を足す、普通の判断）
      for (let i = 0; i < 2 && mondayLoad(s).need > mondayLoad(s).have; i++) {
        dispatch(s, { type: 'hire', kind: 'parttime' })
        m.lastHire = day
      }
    } else if (s.time > p.expiresT - DAY) dispatch(s, { type: 'declineCustomer', customerId: p.id })
  }
  // ラック：空きが少なければ買い足す（置く場所がなければ借り増し）
  for (let i = 0; i < (s.career.part2 ? 3 : 1); i++) {
    const free = s.racks.length * 16 - Object.values(s.slots).filter((x) => x.actual > 0 || x.incoming > 0 || x.book > 0).length
    if (!(free < 14 + s.racks.length && cash(s) > 400_000)) break
    const spot = s.layout.rackSpots.find((x) => !x.used)
    if (spot) dispatch(s, { type: 'placeRack', spotId: spot.id })
    else if (cash(s) > 1_000_000) dispatch(s, { type: s.layout.width + config.expansion.width > 56 ? 'expandBack' : 'expand' })
    else break
  }
  // 人：この 1 週間の残業と遅れを見て、1 人ずつ雇う
  const otNow = s.kpi.overtimeHours + s.months.reduce((a, x) => a + x.kpi.overtimeHours, 0)
  const lateNow = s.kpi.late + s.months.reduce((a, x) => a + x.kpi.late, 0)
  if (day % 7 === 0) {
    const ot = otNow - m.otSeen
    const late = lateNow - m.lateSeen
    m.otSeen = otNow
    m.lateSeen = lateNow
    const mon = mondayLoad(s)
    if ((ot > 4 * workers.length || late > 8 || (active.length > 0 && mon.need > mon.have * 1.05)) && c > 700_000 && day - m.lastHire >= (mon.need > mon.have * 1.05 ? 7 : 14) && workers.length < (s.career.part2 ? Math.min(maxStaff(s) - 2, 30) : 10)) {
      dispatch(s, { type: 'hire', kind: workers.length % 3 === 2 ? 'fulltime' : 'parttime' })
      m.lastHire = day
    }
  }
  // 仕事が減ったら、パートから減らす（月初に判断）
  if (new Date(Date.UTC(2027, 3, 1 + day)).getUTCDate() === 1 && workers.length > 1) {
    const q = active.length ? quote(s, active[0]) : null
    const lm = s.months[s.months.length - 1]?.kpi
    const lateRate = lm ? lm.late / Math.max(1, lm.ordersShipped) : 0
    const mon = mondayLoad(s)
    if (q && q.capacityHours > q.usedHours * 1.7 + 80 && lateRate < 0.02 && mon.need <= mon.have - 5) {
      const w = [...workers].reverse().find((x) => x.kind === 'parttime') ?? [...workers].reverse().find((x) => x.kind === 'fulltime')
      if (w) dispatch(s, { type: 'fire', workerId: w.id })
    }
  }
  // 梱包台：働く人 2 人に 1 台
  if (s.tables.length < Math.ceil(workers.length * 0.6) && c > 500_000) {
    const sp = s.layout.tableSpots.find((x) => !x.used)
    if (sp) dispatch(s, { type: 'placeTable', spotId: sp.id })
  }
  // 営業：見込み客がいない時だけ、5 営業日に 1 回
  const prospects = s.customers.filter((x) => x.status === 'prospect').length
  if (prospects === 0 && day - m.lastSales >= 3 && active.length < (s.career.part2 ? 14 : 5)) {
    if (dispatch(s, { type: 'goSales' }).ok) m.lastSales = day
  }
  // Stage 3：棚卸・ラベル、Stage 4：WMS
  if (s.progress.stage >= 3 && !s.progress.flags.stocktakeDone && !s.stocktake) dispatch(s, { type: 'stocktake' })
  if (s.progress.stage >= 3 && !s.company.labels && c > 300_000) dispatch(s, { type: 'buyLabels' })
  if (s.progress.stage >= 4 && s.company.wms === 'none' && c > 1_100_000) dispatch(s, { type: 'buyWms', handhelds: Math.min(4, workers.length) })
  if (s.career.part2) part2Day(s, c, workers.length)
}

/** 第2部の判断：困りごとが見えたら機能を足す・繁忙期は派遣・AI 時代は精度を見てから AI */
function part2Day(s: GameState, c: number, nWorkers: number): void {
  const last = s.months[s.months.length - 1]?.kpi
  const sub = (module: WmsModuleId) => !s.wms.modules[module] && dispatch(s, { type: 'wmsSubscribe', module })
  if (c > 600_000) {
    if (!s.wms.modules.cycleCount) sub('cycleCount')
    if (last && (last.returns ?? 0) > 20) sub('returns')
    if (last && ((last.expired ?? 0) > 0 || (last.expiryComplaints ?? 0) > 0 || (last.b2bRejected ?? 0) > 0)) sub('lot')
    if (last && (last.b2bOrders ?? 0) > 20) sub('b2b')
    if (s.company.handhelds < nWorkers && c > 1_000_000) dispatch(s, { type: 'buyHandhelds', n: 1 })
  }
  // 繁忙期の前の月の 20 日ごろに、派遣を 2 人
  const d = new Date(Date.UTC(2027, 3, 1 + Math.floor(s.time / DAY)))
  const nextM = ((d.getUTCMonth() + 1) % 12) + 1
  if (d.getUTCDate() === 25 && config.part2.peaks.some((p) => p.m === nextM && p.mult >= 1.3) && c > 1_500_000) {
    dispatch(s, { type: 'hireTemp', days: 30 })
    dispatch(s, { type: 'hireTemp', days: 30 })
  }
  if (s.career.aiEra && c > 3_000_000 && accuracy(s) > 0.97) {
    if (last && last.ordersShipped > 1500) sub('aiForecast')
    if (last && last.ordersShipped > 2500) sub('aiSlotting')
    if (last && last.ordersShipped > 5000) sub('autoPack')
  }
}

/** n 日ぶん遊ぶ。毎日 9:30 に判断する */
export function playDays(s: GameState, days: number, onDay?: (s: GameState) => void): void {
  for (let i = 0; i < days; i++) {
    const day = Math.floor(s.time / DAY)
    const t930 = day * DAY + 9.5 * 3600
    if (s.time < t930) advanceTo(s, t930)
    sensibleDay(s)
    onDay?.(s)
    if (s.phase === 'bankrupt') return
    advanceTo(s, (day + 1) * DAY + 9.5 * 3600 - 1)
    if (s.phase === 'shortage') sensibleDay(s)
    if (s.phase === 'bankrupt') return
  }
}

export { config }

/** 保存→読み込みのテスト用：自動プレイヤーの記憶を引き継ぐ */
export function transferMemo(from: GameState, to: GameState): void {
  const m = memos.get(from)
  if (m) memos.set(to, { ...m })
}
