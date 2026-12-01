// 自動プレイヤーで n 日進めたセーブを作る（見た目の確認用）
import { writeFileSync } from 'node:fs'
import { newCompany, playDays } from '../tests/bot'
import { advanceTo } from '../src/sim/engine'
import { serialize } from '../src/sim/save'
const [seed, days, out] = [Number(process.argv[2]), Number(process.argv[3]), process.argv[4]]
const s = newCompany(seed)
playDays(s, days)
const day = Math.floor(s.time / 86400)
// 平日の昼に合わせる
let d = day + 1
while ([0, 6].includes(new Date(Date.UTC(2027, 3, 1 + d)).getUTCDay())) d++
advanceTo(s, d * 86400 + 11 * 3600)
while (s.progress.cardQueue.length) s.progress.cardsSeen.push(s.progress.cardQueue.shift()!)
writeFileSync(out, serialize(s))
console.log('saved', s.staff.length, 'staff', s.racks.length, 'racks', s.company.wms, 'stage', s.progress.stage)
