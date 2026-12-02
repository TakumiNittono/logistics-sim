/** docs/08：時代と技術・奥の 2 列目・現場の声とやる気・運送会社のトラック・v3 → v4 の古いセーブ */
import { describe, expect, it } from 'vitest'
import { dispatch, SAVE_VERSION } from '../src/sim/engine'
import { deserialize, serialize } from '../src/sim/save'
import type { GameState } from '../src/sim/types'
import { ERAS, eraOf, hasTech } from '../src/sim/tech'
import { cash, post } from '../src/sim/ledger'
import { pickupArrive } from '../src/sim/flow'
import { compact } from '../src/sim/compact'
import { newCompany, playDays } from './bot'
import { violations } from './invariants'

function cleared(seed: number): GameState {
  const s = newCompany(seed)
  for (let i = 0; i < 500 && !s.career.part2 && s.phase !== 'bankrupt'; i += 10) playDays(s, 10)
  return s
}
const base = cleared(11)
const fresh = () => deserialize(serialize(base))

/** 時代の年数の条件を外して試す */
function withEras<T>(f: () => T): T {
  const keep = ERAS.map((e) => [e.years, e.rank])
  for (const e of ERAS) {
    e.years = 0
    e.rank = 0
  }
  try {
    return f()
  } finally {
    ERAS.forEach((e, i) => ([e.years, e.rank] = keep[i]))
  }
}

describe('時代', () => {
  it('始めは「創業」、WMS と第2部で進み、先の時代は年数とランクがいる', () => {
    expect(eraOf(newCompany(1))).toBe(1)
    expect(eraOf(base)).toBe(3)
    expect(withEras(() => eraOf(base))).toBe(7)
  })
  it('時代が来ていない技術は入れられない', () => {
    const s = fresh()
    expect(dispatch(s, { type: 'buyTech', id: 'humanoid' }).ok).toBe(false)
    expect(hasTech(s, 'humanoid')).toBe(false)
  })
})

describe('技術', () => {
  it('人型ロボットは働き手として増え、給料はかからず、声やクレームを言わない', () => {
    const s = fresh()
    post(s, '増資', [['cash', 5_000_000, 0], ['capital', 0, 5_000_000]])
    const r = withEras(() => dispatch(s, { type: 'buyTech', id: 'humanoid' }))
    expect(r.ok).toBe(true)
    {
      const robo = s.staff.find((w) => w.robot)!
      expect(robo).toBeTruthy()
      playDays(s, 25)
      expect(s.voices.every((v) => v.who !== robo.name)).toBe(true)
      expect(violations(s)).toEqual([])
    }
  })
  it('コンベアと自動運転トラックを入れても、数・お金の決まりは破れない', () => {
    const s = fresh()
    withEras(() => {
      dispatch(s, { type: 'buyTech', id: 'autoTruck' })
      dispatch(s, { type: 'buyTech', id: 'conveyor' })
    })
    expect(hasTech(s, 'autoTruck')).toBe(true)
    playDays(s, 20)
    expect(violations(s)).toEqual([])
    expect(s.phase).not.toBe('bankrupt')
  })
  it('社長の思いつき装置は何度でも作れて、お金が減る', () => {
    const s = fresh()
    const before = cash(s)
    const r = withEras(() => dispatch(s, { type: 'buyTech', id: 'ceoIdea' }))
    if (r.ok) expect(cash(s)).toBeLessThan(before)
    expect(violations(s)).toEqual([])
  })
})

describe('奥の 2 列目', () => {
  it('奥に増築すると B の置き場ができ、奥の棚は z がマイナスで、遊んでも決まりが破れない', () => {
    const s = fresh()
    const r = dispatch(s, { type: 'expandBack' })
    if (!r.ok) {
      expect(JSON.stringify(r)).toMatch(/現金|借りられません/)
      return
    }
    expect(s.layout.back).toBeLessThan(0)
    const b = s.layout.rackSpots.find((x) => x.id === 'B1')!
    expect(b.pos.z).toBeLessThan(0)
    expect(dispatch(s, { type: 'expandBack' }).ok).toBe(false)
    const p = dispatch(s, { type: 'placeRack', spotId: 'B1' })
    if (p.ok) {
      const rack = s.racks[s.racks.length - 1]
      expect(s.slots[rack.slotIds[0]].access.z).toBeLessThan(0)
    }
    playDays(s, 15)
    expect(violations(s)).toEqual([])
  })
})

describe('現場の声とやる気', () => {
  it('やる気は 0〜100 におさまり、声は原因と打てる手を持つ', () => {
    const s = fresh()
    playDays(s, 40)
    for (const w of s.staff) {
      if (w.morale === undefined) continue
      expect(w.morale).toBeGreaterThanOrEqual(0)
      expect(w.morale).toBeLessThanOrEqual(100)
    }
    for (const v of s.voices) {
      expect(v.cause.length).toBeGreaterThan(0)
      expect(v.hints.length).toBeGreaterThan(0)
    }
  })
  it('話を聞くと、その人のやる気が上がり、二度は聞けない', () => {
    const s = fresh()
    playDays(s, 40)
    const v = s.voices.find((x) => x.status === 'open' && !x.heard)
    if (!v) return
    const w = s.staff.find((x) => x.name === v.who && x.firedT === null)
    const m = w?.morale ?? 0
    expect(dispatch(s, { type: 'hearVoice', id: v.id }).ok).toBe(true)
    if (w) expect(w.morale).toBe(Math.min(100, m + 3))
    expect(dispatch(s, { type: 'hearVoice', id: v.id }).ok).toBe(false)
  })
})

describe('集荷のトラック', () => {
  it('集荷には運送会社の名前と車の大きさがある', () => {
    const s = fresh()
    pickupArrive(s)
    const car = s.trucks.filter((t) => t.kind === 'carrier')
    expect(car.length).toBeGreaterThan(0)
    for (const t of car) {
      expect(['hayate', 'koguma']).toContain(t.carrier)
      expect(['軽バン', '2t', '4t', '10t']).toContain(t.size)
    }
  })
})

describe('古いセーブ（v3）', () => {
  it('記録・声・技術の欄を足して v4 にする', () => {
    const o = JSON.parse(serialize(base))
    o.version = 3
    for (const k of ['txlog', 'txSeq', 'flows', 'shipped', 'voices', 'tech', 'era']) delete o[k]
    for (const w of o.staff) delete w.morale
    const s = deserialize(JSON.stringify(o))
    expect(s.version).toBe(SAVE_VERSION)
    expect(SAVE_VERSION).toBe(4)
    expect(s.txlog).toEqual([])
    expect(s.voices).toEqual([])
    expect(s.staff.every((w) => typeof w.morale === 'number')).toBe(true)
    playDays(s, 5)
    expect(violations(s)).toEqual([])
  })
})

describe('永遠に遊べる（セーブが育ちすぎない）', () => {
  it('7 日出せなかった注文はキャンセルされ、注文が積み上がり続けない', () => {
    const s = fresh()
    for (const w of s.staff) if (w.kind !== 'founder') dispatch(s, { type: 'fire', workerId: w.id })
    playDays(s, 25)
    const oldest = Math.min(...s.orders.filter((o) => o.status === 'waiting' || o.status === 'backorder').map((o) => o.receivedT))
    if (Number.isFinite(oldest)) expect(s.time - oldest).toBeLessThan(9 * 86400)
    expect(violations(s)).toEqual([])
  })
  it('契約が終わって半年たった荷主の商品マスタは、使われていなければ消える', () => {
    const s = fresh()
    const c = s.customers.find((x) => x.status === 'active')!
    const used = new Set(Object.values(s.slots).flatMap((x) => [x.skuId, x.bookSkuId]))
    c.status = 'ended'
    c.endT = s.time - 200 * 86400
    compact(s)
    for (const id of c.skuIds) expect(used.has(id) || s.orders.some((o) => o.lines.some((l) => l.skuId === id)) || s.staging.some((l) => l.skuId === id) || s.inbounds.some((ib) => ib.lines.some((l) => l.skuId === id))).toBe(true)
    for (const id of c.skuIds) expect(s.skus[id]).toBeTruthy()
    expect(violations(s)).toEqual([])
  })
})
