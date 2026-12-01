import { newCompany, playDays } from '../tests/bot'
import { cash } from '../src/sim/ledger'
import { fmtDate } from '../src/sim/calendar'
const seed = Number(process.argv[2]); const from = Number(process.argv[3]); const to = Number(process.argv[4])
const s = newCompany(seed)
let lastLate = 0
playDays(s, to, (x) => {
  const d = Math.floor(x.time / 86400)
  const late = x.kpi.late
  if (d >= from) console.log(fmtDate(x.time), 'cash', Math.round(cash(x)/1000)+'k', 'st', x.progress.stage, x.company.wms, 'lab', x.company.labelsDone?1:0, 'staff', x.staff.filter(w=>w.firedT===null).map(w=>w.kind[0]).join(''), 'tbl', x.tables.length, 'wait', x.orders.filter(o=>o.status==='waiting').length, 'bo', x.orders.filter(o=>o.status==='backorder').length, 'stg', x.staging.length, 'tasks', x.tasks.filter(t=>t.status==='open').map(t=>t.type[0]).join(''), 'late+', late-lastLate, 'sat', x.customers.filter(c=>c.status==='active').map(c=>Math.round(c.satisfaction)).join('/'), 'boxes', x.company.boxes)
  lastLate = late
})
