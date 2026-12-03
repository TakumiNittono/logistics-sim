/** 入荷の「今どこ・誰が・どこに置く」（ADR-0057） */
import { expect, it } from 'vitest'
import { advanceTo, nextEventT } from '../src/sim/engine'
import { IN_FLOW, destsOf, inPhaseOf, jobOfUnit, lineChecked, lotsOf, resolveUnit, whyIn, type InPhase, type Unit } from '../src/sim/inboundflow'
import { addInbound } from '../src/sim/customers'
import { serialize } from '../src/sim/save'
import { newCompany, playDays } from './bot'

it('入荷予定から保管まで、1 山が順番どおりに進む。検品の途中では「済み」にしない。見るだけで状態は変わらない', () => {
  const s = newCompany(1)
  playDays(s, 40)
  const limit = s.time + 10 * 86400
  const units = new Map<string, { u: Unit; p: InPhase }>()
  const seen = new Set<InPhase>()
  let named = 0
  let fixed = 0
  while (s.time < limit && s.phase === 'running') {
    advanceTo(s, nextEventT(s), 1)
    for (const ib of s.inbounds) {
      if (ib.status === 'done' && !units.has(ib.id)) continue
      const k = units.get(ib.id)
      const u = resolveUnit(s, k?.u ?? { ib: ib.id, sku: ib.lines[0].skuId })
      const p = inPhaseOf(s, u)
      if (k && IN_FLOW.indexOf(p) < IN_FLOW.indexOf(k.p)) {
        // 戻るのは、2 つの棚に分けて入れる時と、残りの箱を取りに戻る時だけ
        expect([k.p, p].join('→')).toMatch(/^(put→move|put→ok|move→ok|stored→ok|stored→move)$/)
      }
      units.set(ib.id, { u, p })
      seen.add(p)
      const w = whyIn(s, u, p)
      expect(w.why && w.next).toBeTruthy()
      if (p === 'inspect' || p === 'put') {
        expect(jobOfUnit(s, u)?.w?.name).toBeTruthy()
        named++
      }
      if (p === 'put' && destsOf(s, u).every((d) => d.fixed)) fixed++
    }
  }
  for (const p of IN_FLOW) expect([p, seen.has(p)]).toEqual([p, true])
  expect({ named: named > 0, fixed: fixed > 0 }).toEqual({ named: true, fixed: true })
  const before = serialize(s)
  for (const { u } of units.values()) {
    destsOf(s, u)
    whyIn(s, u, inPhaseOf(s, u))
  }
  for (const l of s.staging) destsOf(s, { ib: l.inboundId, sku: l.skuId, lot: l.id })
  expect(serialize(s)).toBe(before)
}, 60_000)

it('12 箱（3 山）の入荷は、全部の山を検品するまで「途中」。差異は最後に分かる', () => {
  const s = newCompany(1)
  playDays(s, 40)
  const c = s.customers.find((x) => x.status === 'active')!
  const sku = s.skus[c.skuIds[0]]
  const n = 12 * sku.unitsPerCase
  const ib = addInbound(s, c, [{ skuId: sku.id, cases: 12, declared: n, actual: n }], s.time + 3600)
  const states: string[] = []
  const limit = s.time + 8 * 86400
  while (s.time < limit && ib.status !== 'done') {
    advanceTo(s, nextEventT(s), 1)
    const st = lineChecked(s, ib, ib.lines[0])
    if (states.at(-1) !== st) states.push(st)
    if (st === 'part') expect(ib.lines[0].inspected!).toBeLessThan(n)
  }
  expect(states).toEqual(['none', 'part', 'done'])
  const log = s.txlog!.filter((x) => x.kind === 'inspect' && x.ref === ib.id)
  expect(log.length).toBe(3)
  expect(log[0].before).toBe('0個')
  expect(log[1].before).toBe(log[0].after)
  expect(log[2].after).toBe(`${ib.lines[0].inspected}個`)
}, 60_000)
