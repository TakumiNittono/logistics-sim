/** 荷主別の採算（ADR-0060） */
import { expect, it } from 'vitest'
import '../src/sim/engine'
import { clientProfit } from '../src/sim/billing'
import { plForMonth } from '../src/sim/ledger'
import { deserialize, serialize } from '../src/sim/save'
import { newCompany, playDays } from './bot'

it('締めた月の荷主ごとの売上を足すと、その月の売上になる。費用も分けた分＋会社全体＝その月の費用', () => {
  const s = newCompany(7)
  playDays(s, 100)
  const done = s.months.filter((m) => m.clients)
  expect(done.length).toBeGreaterThanOrEqual(2)
  for (const m of done) {
    const r = clientProfit(s, m.month)!
    const pl = plForMonth(s, m.month)
    expect(r.rows.reduce((a, x) => a + x.revenue, 0)).toBe(pl.totalRevenue)
    const cost = r.rows.reduce((a, x) => a + x.labor + x.space + x.material, 0) + r.common
    expect(Math.abs(cost - pl.totalExpense)).toBeLessThanOrEqual(r.rows.length * 3)
    expect(r.rows.every((x) => x.why.length > 0)).toBe(true)
    expect(m.kpi.custSec).toBeUndefined()
  }
  // セーブして読み直しても同じ
  const t = deserialize(serialize(s))
  expect(clientProfit(t, done[0].month)).toEqual(clientProfit(s, done[0].month))
}, 120000)
