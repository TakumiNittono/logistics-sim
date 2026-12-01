/** 自動プレイヤーで何回か遊び、倒産しないか・いつ学習完了になるかを見る（npm run balance） */
import { newCompany, playDays } from '../tests/bot'
import { cash, plForMonth } from '../src/sim/ledger'
import { fmtDateFull } from '../src/sim/calendar'
const seeds = process.argv.slice(2).map(Number).filter(Boolean)
for (const seed of seeds.length ? seeds : [1, 2, 3, 4, 5, 6, 7, 8]) {
  const s = newCompany(seed)
  const stageDay: number[] = []
  playDays(s, 420, (x) => {
    stageDay[x.progress.stage] ??= Math.floor(x.time / 86400)
  })
  const firstPay = s.invoices.find((i) => i.paidT !== null)
  const profits = s.months.map((m) => Math.round(plForMonth(s, m.month).profit / 1000))
  console.log(`seed ${seed}: ${s.phase} 最初の入金 ${firstPay ? fmtDateFull(firstPay.paidT!) : '-'} / ステージ到達日 ${stageDay.join(',')} / 現金 ${Math.round(cash(s) / 1000)}k / 月の利益(千円) ${profits.join(' ')}`)
}
