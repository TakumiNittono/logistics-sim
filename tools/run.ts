import { newCompany, playDays } from '../tests/bot'
import { cash, plForMonth } from '../src/sim/ledger'
import { fmtDate } from '../src/sim/calendar'
const seed = Number(process.argv[2] ?? 21)
const days = Number(process.argv[3] ?? 120)
const s = newCompany(seed)
let last = ''
playDays(s, days, (x) => {
  const m = fmtDate(x.time).split('月')[0]
  if (m !== last) { last = m; console.log(fmtDate(x.time), 'cash', cash(x).toLocaleString(), 'customers', x.customers.filter(c=>c.status==='active').map(c=>`${c.name}:${Math.round(c.satisfaction)}`).join(','), 'staff', x.staff.filter(w=>w.firedT===null).length, 'racks', x.racks.length, 'stage', x.progress.stage, 'wms', x.company.wms) }
})
console.log('END', fmtDate(s.time), s.phase, 'cash', cash(s).toLocaleString())
for (const m of s.months) {
  const pl = plForMonth(s, m.month)
  const k = m.kpi
  console.log(m.month, 'rev', pl.totalRevenue, 'exp', pl.totalExpense, 'profit', pl.profit, 'ship', k.ordersShipped, 'late', k.late, 'mis', k.misShip, 'short', k.shortageFound, 'labor', Math.round(k.laborHours), 'ot', Math.round(k.overtimeHours), 'search%', Math.round(100*k.workSec.search/Object.values(k.workSec).reduce((a,b)=>a+b,1)))
  console.log('   exp:', pl.expenses.filter(e=>e.amount>0).map(e=>`${e.name}${Math.round(e.amount/1000)}k`).join(' '))
}
console.log(s.notifications.filter(n=>n.level==='bad'||n.level==='warn').slice(-15).map(n=>fmtDate(n.t)+' '+n.text).join('\n'))
