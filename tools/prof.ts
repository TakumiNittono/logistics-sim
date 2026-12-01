/** 大きくなった会社で 1 日あたりの重さを測る（npx tsx tools/prof.ts）。最初は遊んで作ったセーブを scratch に置く */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { newCompany, playDays } from '../tests/bot'
import { deserialize, serialize } from '../src/sim/save'
const file = process.argv[2] ?? '/tmp/logi-big.json'
let s
if (existsSync(file)) s = deserialize(readFileSync(file, 'utf8'))
else {
  s = newCompany(1)
  playDays(s, 450)
  writeFileSync(file, serialize(s))
}
console.log('orders', s.orders.length, 'racks', s.racks.length, 'staff', s.staff.length, 'queue', s.queue.length, 'ledger', s.ledger.length)
playDays(s, 3)
console.log('orders after 3 days', s.orders.length)
const t0 = Date.now()
playDays(s, 10)
console.log('10 days', Date.now() - t0, 'ms')
