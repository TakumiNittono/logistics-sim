/** 初心者のように遊ぶ：客は全部受ける・遅れたら雇う・買える物は買う。破産の原因と詰まりを探す */
import { DAY } from '../src/sim/config'
import { advanceTo, createGame, dispatch } from '../src/sim/engine'
import { cash } from '../src/sim/ledger'
import { TECHS, eraOf } from '../src/sim/tech'
import type { GameState, WmsModuleId } from '../src/sim/types'
const seed = Number(process.argv[2] ?? 1), years = Number(process.argv[3] ?? 3), style = process.argv[4] ?? 'greedy'
const s: GameState = createGame(seed)
dispatch(s, { type: 'start', capital: 3_000_000, loan: 2_000_000, warehouseId: 'small', companyName: 'テスト' })
dispatch(s, { type: 'placeRecommended' })
const MODS: WmsModuleId[] = ['core','inboundScan','pickScan','shipScan','pickRoute','slotting','cycleCount','shipLabel','billing','returns','lot','b2b','aiForecast','aiSlotting','amr','autoPack']
let lastLate = 0, lastShip = 0
const log: string[] = []
function day() {
  while (s.progress.cardQueue.length) dispatch(s, { type: 'ackCard' })
  if (s.phase === 'shortage') { if (!dispatch(s, { type: 'emergencyLoan' }).ok) dispatch(s, { type: 'declareBankruptcy' }); return }
  const c = cash(s)
  for (const p of s.customers.filter((x) => x.status === 'prospect')) dispatch(s, { type: 'acceptCustomer', customerId: p.id })
  if (!s.customers.some((x) => x.status === 'prospect')) dispatch(s, { type: 'goSales' })
  const free = s.racks.length * 16 - Object.values(s.slots).filter((x) => x.actual > 0 || x.incoming > 0 || x.book > 0).length
  if (free < 10) { const sp = s.layout.rackSpots.find((x) => !x.used); if (sp) dispatch(s, { type: 'placeRack', spotId: sp.id }); else dispatch(s, { type: 'expand' }) }
  const d = Math.floor(s.time / DAY)
  if (d % 7 === 1) {
    const late = s.kpi.late + s.months.reduce((a, x) => a + x.kpi.late, 0)
    if (late - lastLate > 5) dispatch(s, { type: 'hire', kind: 'parttime' })
    lastLate = late
  }
  const workers = s.staff.filter((w) => w.firedT === null).length
  if (s.tables.length < Math.ceil(workers * 0.6)) { const sp = s.layout.tableSpots.find((x) => !x.used); if (sp) dispatch(s, { type: 'placeTable', spotId: sp.id }) }
  if (s.progress.stage >= 3 && !s.company.labels) dispatch(s, { type: 'buyLabels' })
  if (s.progress.stage >= 3 && !s.progress.flags.stocktakeDone && !s.stocktake) dispatch(s, { type: 'stocktake' })
  if (s.progress.stage >= 4 && s.company.wms === 'none') dispatch(s, { type: 'buyWms', handhelds: 2 })
  if (style === 'greedy' && c > 500_000) for (const m of MODS) if (!s.wms.modules[m]) dispatch(s, { type: 'wmsSubscribe', module: m })
  if (style === 'greedy' && c > 1_000_000) for (const t of TECHS) if (t.era <= eraOf(s) && !t.oneShot) dispatch(s, { type: 'buyTech', id: t.id })
}
let lm = 0
for (let i = 0; i < 365 * years; i++) {
  const dd = Math.floor(s.time / DAY)
  advanceTo(s, dd * DAY + 9.5 * 3600)
  day()
  if (s.phase === 'bankrupt') break
  advanceTo(s, (dd + 1) * DAY + 9.5 * 3600 - 1)
  if (s.months.length !== lm) {
    lm = s.months.length
    const m = s.months[lm - 1], k = m.kpi
    const act = s.customers.filter((c) => c.status === 'active').length
    const ended = s.customers.filter((c) => c.status === 'ended').length
    console.log(`${m.month} 売${Math.round((m.revenue ?? 0) / 1e4)} 利${Math.round((m.profit ?? 0) / 1e4)} 現${Math.round(cash(s) / 1e4)}万 客${act}/解${ended} 人${s.staff.filter((w) => w.firedT === null).length} 出${k.ordersShipped} 遅${k.late} 取消${s.counters.cancelledOrders ?? 0} 待${s.orders.filter((o) => o.status === 'waiting').length} 欠${s.orders.filter((o) => o.status === 'backorder').length} 帳直${k.bookFixed ?? 0} 機能${Object.keys(s.wms.modules).length} 技${Object.keys(s.tech ?? {}).length} ${s.phase}`)
  }
}
console.log('END', s.phase, 'notes:', JSON.stringify(s.notifications.slice(-8).map((n: any) => n.text)))
