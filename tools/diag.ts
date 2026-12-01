import { newCompany, playDays } from '../tests/bot'
import { weeklyDemand } from '../src/sim/customers'
const s = newCompany(Number(process.argv[2] ?? 21))
playDays(s, Number(process.argv[3] ?? 300))
const bo = s.orders.filter((o) => o.status === 'backorder')
console.log('backorders', bo.length, 'waiting', s.orders.filter(o=>o.status==='waiting').length)
const skus = new Set(bo.flatMap((o) => o.lines.map((l) => l.skuId)))
for (const id of [...skus].slice(0, 8)) {
  const sku = s.skus[id]; const c = s.customers.find(x=>x.id===sku.customerId)!
  const slots = Object.values(s.slots).filter((x) => x.skuId === id || x.bookSkuId === id)
  const st = s.staging.filter((l) => l.skuId === id)
  const ib = s.inbounds.filter((i) => i.status !== 'done' && i.lines.some((l) => l.skuId === id))
  console.log(sku.name, c.name, c.status, 'wk', weeklyDemand(s,c,sku).toFixed(1), 'slots', slots.map((x) => `${x.id}:${x.actual}/${x.book}`).join(' '), 'staging', st.map((l) => `${l.state}:${l.actual}`).join(' '), 'inbound', ib.map((i) => i.status).join(','))
}
console.log('staging lots', s.staging.length, s.staging.filter(l=>l.state==='checked').length, 'free slots', Object.values(s.slots).filter(x=>x.skuId===null&&x.actual===0&&x.book===0&&x.incoming===0).length, 'of', Object.keys(s.slots).length)
