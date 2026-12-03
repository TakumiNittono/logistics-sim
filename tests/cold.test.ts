/** 冷凍・冷蔵（ADR-0058）・事務所の入庫指示（ADR-0059）・FIFO と FEFO */
import { describe, expect, it } from 'vitest'
import { DAY } from '../src/sim/config'
import { advanceTo, dispatch } from '../src/sim/engine'
import { deserialize, serialize } from '../src/sim/save'
import type { GameState, Order, Slot } from '../src/sim/types'
import { candidates, planCheck, sortByRule, zoneOk } from '../src/sim/cold'
import { shippable } from '../src/sim/part2'
import { coldRooms } from '../src/sim/warehouse'
import { post } from '../src/sim/ledger'
import { newCompany, playDays } from './bot'
import { violations } from './invariants'

function cleared(seed: number): GameState {
  const s = newCompany(seed)
  for (let i = 0; i < 500 && !s.career.part2 && s.phase !== 'bankrupt'; i += 10) playDays(s, 10)
  return s
}
const base = cleared(11)
const fresh = () => deserialize(serialize(base))

/** 冷凍冷蔵庫の場所を空けてから建てる（自動プレイの会社は棚がほぼ埋まっているので、奥に増築する） */
function withCold(): GameState {
  const s = fresh()
  // 建てるお金は、テストでは資本金を足して用意する（自動プレイの資金の具合に左右されないように）
  post(s, 'テスト用の増資', [['cash', 8_000_000, 0], ['capital', 0, 8_000_000]], { cf: 'financing', tag: '増資' })
  let r = dispatch(s, { type: 'buildCold' })
  for (let i = 0; i < 3 && !r.ok; i++) {
    dispatch(s, { type: 'expandBack' })
    r = dispatch(s, { type: 'buildCold' })
  }
  expect(r).toEqual({ ok: true })
  return s
}

describe('冷凍冷蔵庫', () => {
  it('ラック 4 台分（冷蔵 2・冷凍 2）の部屋ができ、冷凍・冷蔵の見込み客が来る', () => {
    const s = withCold()
    const cold = s.racks.filter((r) => r.zone)
    expect(cold.map((r) => r.zone)).toEqual(['chilled', 'chilled', 'frozen', 'frozen'])
    expect(cold.flatMap((r) => r.slotIds).every((id) => s.slots[id].zone === s.racks.find((r) => r.id === s.slots[id].rackId)!.zone)).toBe(true)
    expect(coldRooms(s.layout).map((x) => x.zone)).toEqual(['chilled', 'frozen'])
    expect(s.customers.some((c) => c.status === 'prospect' && c.cold)).toBe(true)
    // 保存して読んでも温度帯は残る
    const t = deserialize(serialize(s))
    expect(t.racks.filter((r) => r.zone).length).toBe(4)
    expect(Object.values(t.slots).filter((x) => x.zone).length).toBe(64)
  })

  it('冷凍・冷蔵の荷主を受けると、商品は同じ温度帯の棚にだけ入り、品温・期限・破損を検品で記録する', () => {
    const s = withCold()
    const c = s.customers.find((x) => x.status === 'prospect' && x.cold)!
    expect(dispatch(s, { type: 'acceptCustomer', customerId: c.id }).ok).toBe(true)
    const seen = new Set<string>()
    playDays(s, 25, (x) => {
      for (const r of x.txlog) for (const w of ['品温', '賞味期限', 'つぶれた箱']) if (r.text.includes(w)) seen.add(w)
    })
    const wrong = Object.values(s.slots).filter((x) => x.skuId && x.actual > 0 && !zoneOk(s.skus[x.skuId], x))
    expect(wrong.map((x) => `${x.id} ${x.zone ?? '常温'} ${s.skus[x.skuId!].name}`)).toEqual([])
    const coldStock = Object.values(s.slots).filter((x) => x.actual > 0 && x.skuId && s.skus[x.skuId].temp)
    expect(coldStock.length).toBeGreaterThan(0)
    expect(seen.has('品温')).toBe(true)
    expect(seen.has('賞味期限')).toBe(true)
    expect(violations(s)).toEqual([])
  })

  it('温度帯の違う棚は指示できない（WMS のエラー）', () => {
    const s = withCold()
    const c = s.customers.find((x) => x.status === 'prospect' && x.cold)!
    dispatch(s, { type: 'acceptCustomer', customerId: c.id })
    const ib = s.inbounds.find((x) => x.customerId === c.id)!
    const line = ib.lines.find((l) => s.skus[l.skuId].temp === 'frozen') ?? ib.lines[0]
    const ambient = Object.values(s.slots).find((x) => !x.zone && x.skuId === null && x.actual === 0)!
    expect(planCheck(s, ib.id, line.skuId, [ambient.id])).toContain('E-3102')
    const cand = candidates(s, line.skuId)
    expect(cand.filter((x) => !x.block).every((x) => zoneOk(s.skus[line.skuId], x.slot))).toBe(true)
  })

  it('外に置きすぎた冷凍品は溶けて弁償になる', () => {
    const s = withCold()
    const c = s.customers.find((x) => x.status === 'prospect' && x.cold)!
    dispatch(s, { type: 'acceptCustomer', customerId: c.id })
    // 全員を帰して、入荷場に置きっぱなしにする
    const ib = s.inbounds.find((x) => x.customerId === c.id)!
    while (ib.status === 'scheduled' || ib.status === 'arrived') advanceTo(s, s.time + 60, 4000)
    const lots = s.staging.filter((l) => l.inboundId === ib.id && l.state === 'unchecked')
    expect(lots.length).toBeGreaterThan(0)
    for (const lot of lots) lot.t = s.time - 3 * 3600
    const before = s.months.length
    playDays(s, 1)
    const lost = (s.kpi.coldLost ?? 0) + s.months.slice(before).reduce((a, m) => a + (m.kpi.coldLost ?? 0), 0)
    expect(lost).toBeGreaterThan(0)
    expect(violations(s)).toEqual([])
  })
})

describe('事務所の入庫指示', () => {
  it('事務所が指示した棚に入る。指示がなければ事務員が代わりに出す', () => {
    const s = withCold()
    expect(dispatch(s, { type: 'putawayMode', mode: 'office' }).ok).toBe(true)
    const c = s.customers.find((x) => x.status === 'prospect' && x.cold)!
    dispatch(s, { type: 'acceptCustomer', customerId: c.id })
    const ib = s.inbounds.find((x) => x.customerId === c.id)!
    const line = ib.lines[0]
    const pick = candidates(s, line.skuId).filter((x) => !x.block).slice(-2).map((x) => x.slot.id)
    expect(dispatch(s, { type: 'planPutaway', inboundId: ib.id, skuId: line.skuId, slotIds: pick }).ok).toBe(true)
    playDays(s, Math.ceil((ib.arriveT - s.time) / DAY) + 2)
    expect(pick.some((id) => s.slots[id].skuId === line.skuId)).toBe(true)
    expect(ib.planBy?.[line.skuId]).toBe('you')
    // ほかの行は、事務員が指示を出している
    expect(Object.values(ib.planBy ?? {}).includes('clerk')).toBe(true)
    expect(s.staging.filter((l) => l.inboundId === ib.id).length).toBe(0)
    expect(violations(s)).toEqual([])
  })
})

describe('FIFO と FEFO', () => {
  // 本人の例：A-01（12/1 入荷・期限 12/20）と A-02（12/3 入荷・期限 12/12）
  const A01 = { id: 'A-01', rcv: 1, exp: 20 } as Slot
  const A02 = { id: 'A-02', rcv: 3, exp: 12 } as Slot
  it('FIFO なら先に入った A-01、FEFO なら期限の早い A-02', () => {
    const a = [A02, A01]
    sortByRule(a, 'fifo')
    expect(a[0].id).toBe('A-01')
    const b = [A01, A02]
    sortByRule(b, 'fefo')
    expect(b[0].id).toBe('A-02')
  })
  it('納品期限（1/3 ルール）で A-02 が出せなければ、FEFO でも A-01', () => {
    const s = fresh()
    const sku = Object.values(s.skus)[0]
    sku.shelfDays = 30
    const today = Math.floor(s.time / DAY)
    const a01 = { ...A01, skuId: sku.id, exp: today + 22 } as Slot
    const a02 = { ...A02, skuId: sku.id, exp: today + 11 } as Slot
    const o = { b2b: true, customerId: sku.customerId } as Order
    const ok = [a01, a02].filter((x) => shippable(s, x, o))
    sortByRule(ok, 'fefo')
    expect(ok.map((x) => x.id)).toEqual(['A-01'])
  })
})
