/** 日付逆転・回収（ADR-0061） */
import { describe, expect, it } from 'vitest'
import '../src/sim/engine'
import { dispatch, advanceTo } from '../src/sim/engine'
import { act, checkDateReverse, onOfficeEvent, choicesOf } from '../src/sim/office'
import { deserialize, serialize } from '../src/sim/save'
import type { GameState, StageLot } from '../src/sim/types'
import { newCompany, playDays } from './bot'
import { violations } from './invariants'

function base(): GameState {
  const s = newCompany(11)
  for (let i = 0; i < 500 && !s.career.part2 && s.phase !== 'bankrupt'; i += 10) playDays(s, 10)
  if (!s.wms.modules.lot) dispatch(s, { type: 'wmsSubscribe', module: 'lot' })
  // 期限のある在庫ができるまで
  for (let i = 0; i < 6 && !Object.values(s.slots).some((x) => x.exp != null && x.exp2 == null && x.actual > 0 && x.outgoing === 0); i++) playDays(s, 5)
  s.settings.officeAuto = false
  return s
}
const B = base()
const fresh = () => deserialize(serialize(B))

describe('回収', () => {
  it('ロットだけ止める：その期限の物だけ倉庫から出て、ほかのロットは出荷できるまま', () => {
    const s = fresh()
    expect(s.company.wms).toBe('active')
    onOfficeEvent(s, { a: 'gen', k: 'recall' })
    const it = s.office!.items.find((x) => x.kind === 'recall')!
    expect(it).toBeTruthy()
    expect(choicesOf(s, it).map((c) => c.id)).toEqual(['lot', 'all', 'none'])
    expect(act(s, it.id, 'lot').ok).toBe(true)
    // 止めている間、ほかのロットの区画は止まっていない
    const others = Object.values(s.slots).filter((x) => x.skuId === it.skuId && !it.slots!.some((t) => t.id === x.id))
    expect(others.every((x) => !x.hold)).toBe(true)
    advanceTo(s, s.time + 3600)
    expect(it.status).toBe('done')
    expect(it.good).toBe(true)
    for (const x of it.slots!) expect(s.slots[x.id].exp === it.lotExp && s.slots[x.id].skuId === it.skuId).toBe(false)
    expect(Object.values(s.slots).some((x) => x.hold && x.skuId === it.skuId)).toBe(false)
    expect(violations(s)).toEqual([])
  })
  it('全部止める：4 時間止めてから、対象のロットを出して、ほかは戻す', () => {
    const s = fresh()
    onOfficeEvent(s, { a: 'gen', k: 'recall' })
    const it = s.office!.items.find((x) => x.kind === 'recall')!
    act(s, it.id, 'all')
    expect(Object.values(s.slots).filter((x) => x.skuId === it.skuId).every((x) => x.hold)).toBe(true)
    advanceTo(s, s.time + 5 * 3600)
    expect(it.status).toBe('done')
    expect(Object.values(s.slots).some((x) => x.hold && x.skuId === it.skuId)).toBe(false)
    expect(violations(s)).toEqual([])
  })
})

describe('日付逆転', () => {
  it('棚より古い期限の山は止まり、荷主に確認すると棚に入る', () => {
    const s = fresh()
    const sl = Object.values(s.slots).find((x) => x.exp != null && x.actual > 0 && x.skuId && !s.skus[x.skuId].temp)!
    const lot: StageLot = { id: `lt${s.idSeq++}`, inboundId: 'ibX', customerId: s.skus[sl.skuId!].customerId, skuId: sl.skuId!, cases: 1, actual: 0, book: 0, state: 'checked', cell: 0, exp: sl.exp! - 10 }
    s.staging.push(lot)
    checkDateReverse(s, lot)
    const it = s.office!.items.find((x) => x.kind === 'dateRev')!
    expect(it).toBeTruthy()
    expect(lot.hold).toBe(it.id)
    act(s, it.id, 'ask')
    advanceTo(s, s.time + 2 * 3600)
    expect(it.status).toBe('done')
    expect(lot.hold).toBeUndefined()
    // 同じ週に 2 件目は来ない
    const lot2 = { ...lot, id: `lt${s.idSeq++}`, hold: undefined }
    checkDateReverse(s, lot2)
    expect(s.office!.items.filter((x) => x.kind === 'dateRev').length).toBe(1)
  })
})
