/** 第2部の長期確認：自動プレイヤーで何年も遊び、月ごとの数字・ランク・速さ・帳簿の整合を見る（npx tsx tools/long.ts 種 年） */
import { writeFileSync } from 'node:fs'
import { newCompany, playDays } from '../tests/bot'
import { violations } from '../tests/invariants'
import { cash } from '../src/sim/ledger'
import { serialize } from '../src/sim/save'
import { rankName } from '../src/sim/career'
import { accuracy } from '../src/sim/ai'
const seed = Number(process.argv[2] ?? 1)
const years = Number(process.argv[3] ?? 3)
const s = newCompany(seed)
let t0 = Date.now()
let lastMonths = 0
playDays(s, Math.round(365 * years), (x) => {
  if (x.months.length === lastMonths) return
  lastMonths = x.months.length
  const m = x.months[x.months.length - 1]
  const k = m.kpi
  const act = x.customers.filter((c) => c.status === 'active')
  const v = x.months.length % 6 === 0 ? violations(x) : []
  const mods = Object.keys(x.wms.modules).length
  console.log(
    `${m.month} 売上${Math.round((m.revenue ?? 0) / 1e4)}万 利益${Math.round((m.profit ?? 0) / 1e4)}万 現金${Math.round(cash(x) / 1e4)}万 R${x.career.rank}${rankName(x.career.rank)} 客${act.length}(${act.filter((c) => c.b2b).length}法人) 人${x.staff.filter((w) => w.firedT === null).length} 出荷${k.ordersShipped} 遅${k.late} 誤${k.misShip} 返品${k.returns ?? 0}/漏${k.returnsLost ?? 0} 期限切${k.expired ?? 0}/苦${k.expiryComplaints ?? 0}/拒${k.b2bRejected ?? 0} AI外${k.aiMiss ?? 0} 精度${(accuracy(x) * 100).toFixed(1)} 機能${mods} 挑戦${x.career.achieved}/${x.career.failed} ラック${x.racks.length} ${Date.now() - t0}ms${v.length ? ' ⚠' + v.slice(0, 3).join(' / ') : ''}`,
  )
  t0 = Date.now()
})
console.log(`phase ${s.phase} save ${(serialize(s).length / 1e6).toFixed(2)}MB orders ${s.orders.length} ledger ${s.ledger.length} queue ${s.queue.length}`)
console.log('violations', violations(s).slice(0, 5))
if (process.argv[4]) writeFileSync(process.argv[4], serialize(s))
