/** 引当を事務所が押す（ADR-0063） */
import { describe, expect, it } from 'vitest'
import '../src/sim/engine'
import { DAY } from '../src/sim/config'
import { advanceTo, dispatch } from '../src/sim/engine'
import { deserialize, serialize } from '../src/sim/save'
import type { GameState } from '../src/sim/types'
import { nextBusinessDay } from '../src/sim/calendar'
import { newCompany, playDays } from './bot'

function cleared(seed: number): GameState {
  const s = newCompany(seed)
  for (let i = 0; i < 500 && !s.career.part2 && s.phase !== 'bankrupt'; i += 10) playDays(s, 10)
  return s
}
const base = cleared(11)
/** 次の営業日の朝 9 時、事務所の仕事は自分でする設定で */
function morning(): GameState {
  const s = deserialize(serialize(base))
  s.settings.officeAuto = false
  advanceTo(s, nextBusinessDay(Math.floor(s.time / DAY) + 1) * DAY + 9 * 3600)
  return s
}
const moved = (s: GameState, ids: string[]) => ids.filter((id) => ['picking', 'packed', 'shipped'].includes(s.orders.find((o) => o.id === id)?.status ?? ''))

describe('引当ボタン', () => {
  it('事務所が押す設定では、引当するまで誰も取りに行かない。押すと動き出す', () => {
    const s = morning()
    expect(s.company.wms).toBe('active')
    expect(dispatch(s, { type: 'allocate', orderIds: [] }).ok).toBe(false) // 自動の時は押せない
    expect(dispatch(s, { type: 'allocMode', mode: 'office' }).ok).toBe(true)
    const ids = s.orders.filter((o) => o.status === 'waiting').map((o) => o.id)
    expect(ids.length).toBeGreaterThan(0)
    advanceTo(s, s.time + 3600)
    expect(moved(s, ids)).toEqual([])
    expect(s.staff.some((w) => w.state === 'idle' && w.doing.includes('引当'))).toBe(true)

    const r = dispatch(s, { type: 'allocate', orderIds: ids })
    expect(r.ok).toBe(true)
    expect(r.msg).toMatch(/引当 \d+ 件/)
    expect(s.txlog.some((t) => t.kind === 'alloc' && t.after === '引当済')).toBe(true)
    advanceTo(s, s.time + 3600)
    expect(moved(s, ids).length).toBeGreaterThan(0)
    // 保存して読んでも、引当した印は残る
    const t = deserialize(serialize(s))
    expect(t.settings.allocPlan).toBe('office')
    expect(t.orders.filter((o) => o.rel).length).toBe(s.orders.filter((o) => o.rel).length)
  })

  it('押し忘れても、集荷の 2 時間前に事務員が代わりに引当して、今日の分は出る', () => {
    const s = morning()
    dispatch(s, { type: 'allocMode', mode: 'office' })
    const today = Math.floor(s.time / DAY)
    const due = s.orders.filter((o) => o.status === 'waiting' && o.dueDay <= today).map((o) => o.id)
    advanceTo(s, today * DAY + 20 * 3600)
    expect(s.txlog.some((t) => t.who === '事務員' && t.text.includes('代わりに引当'))).toBe(true)
    if (due.length) expect(moved(s, due).length).toBeGreaterThan(0)
  })

  it('自動に戻すと、今まで通り WMS が引当する', () => {
    const s = morning()
    dispatch(s, { type: 'allocMode', mode: 'office' })
    dispatch(s, { type: 'allocMode', mode: 'wms' })
    const ids = s.orders.filter((o) => o.status === 'waiting').map((o) => o.id)
    advanceTo(s, s.time + 3600)
    expect(moved(s, ids).length).toBeGreaterThan(0)
  })
})
