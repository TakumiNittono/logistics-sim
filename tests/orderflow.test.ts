/** 注文の「今どこ」（ADR-0056）：工程が順に進む・見るだけで結果を変えない・事務所からは紙の作業が見えない */
import { expect, it } from 'vitest'
import { advanceTo, nextEventT } from '../src/sim/engine'
import { FLOW, PHASE, jobsByOrder, phaseOf, whyHere, type Phase } from '../src/sim/orderflow'
import { deserialize, serialize } from '../src/sim/save'
import { newCompany, playDays } from './bot'

it('注文を追いかけると、受注から出荷まで全部の工程を通る。見るだけでは状態が変わらない', () => {
  const s = newCompany(1)
  playDays(s, 40)
  const seen = new Set<Phase>()
  const last = new Map<string, Phase>()
  let back = 0
  const limit = s.time + 3 * 86400
  while (s.time < limit && s.phase === 'running') {
    advanceTo(s, nextEventT(s), 1)
    const jobs = jobsByOrder(s)
    for (const o of s.orders) {
      if (o.status === 'shipped' && last.get(o.id) === 'shipped') continue
      const p = phaseOf(o, jobs.get(o.id))
      const w = whyHere(s, o, p, jobs.get(o.id))
      expect(w.why.length * w.next.length).toBeGreaterThan(0)
      const q = last.get(o.id)
      if (q && FLOW.includes(q) && FLOW.includes(p) && FLOW.indexOf(p) < FLOW.indexOf(q)) back++
      seen.add(p)
      last.set(o.id, p)
    }
  }
  for (const p of FLOW) expect([p, seen.has(p)]).toEqual([p, true])
  // 戻るのは、取り間違いの取り直しの時だけ
  expect(back).toBeLessThan(last.size * 0.1)
  const before = serialize(s)
  for (const o of s.orders) whyHere(s, o, phaseOf(o, jobsByOrder(s).get(o.id)), jobsByOrder(s).get(o.id))
  expect(serialize(s)).toBe(before)
  expect(Object.keys(PHASE)).toHaveLength(11)
}, 60_000)

it('ハンディのない人（紙のリスト）の細かい工程は、事務所からは「引当済」までしか見えない', () => {
  const s = deserialize(serialize(newCompany(1)))
  playDays(s, 40)
  let checked = 0
  for (let i = 0; i < 5000 && checked < 5; i++) {
    advanceTo(s, nextEventT(s), 1)
    const jobs = jobsByOrder(s)
    for (const o of s.orders) {
      const j = jobs.get(o.id)
      if (o.status !== 'picking' || j?.w?.scanner !== false || phaseOf(o, j) !== 'pick') continue
      expect(phaseOf(o, j, true)).toBe('alloc')
      checked++
    }
  }
  expect(checked).toBeGreaterThan(0)
}, 60_000)
