/** docs/08：時代と技術・奥の 2 列目・現場の声とやる気・運送会社のトラック・v3 → v4 の古いセーブ */
import { describe, expect, it } from 'vitest'
import { advanceTo, dispatch, SAVE_VERSION } from '../src/sim/engine'
import { buildLayout, rebuildLayout, route, rowsOf } from '../src/sim/warehouse'
import { deserialize, serialize } from '../src/sim/save'
import type { GameState } from '../src/sim/types'
import { ERAS, eraOf, hasTech } from '../src/sim/tech'
import { cash, post } from '../src/sim/ledger'
import { pickupArrive } from '../src/sim/flow'
import { TEMPLATES, makeProspect, noExpiry } from '../src/sim/customers'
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

describe('奥の列', () => {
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
  it('声は原因と打てる手を持ち、やる気で勝手に辞める人はいない', () => {
    const s = fresh()
    for (const w of s.staff) w.morale = 0
    playDays(s, 40)
    expect(s.voices.some((v) => v.key === 'quit')).toBe(false)
    for (const v of s.voices) {
      expect(v.cause.length).toBeGreaterThan(0)
      expect(v.hints.length).toBeGreaterThan(0)
    }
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

describe('横に長すぎる倉庫の引っ越し（ADR-0050）', () => {
  it('ラック・在庫・棚番はそのまま、幅 56m までの形になり、その後も遊べて、保存し直しても変わらない', () => {
    const s = fresh()
    // 前の版の、横に長い倉庫（104m）にする：今のラックを端から端まで離して置き直す（在庫はそのまま）
    const n0 = s.racks.length
    s.layout = { ...buildLayout(24), width: 104, rackSpots: Array.from({ length: 48 }, (_, i) => ({ id: `R${i + 1}`, pos: { x: 5 + 2 * i, z: 3.4 }, used: false })), tableSpots: [...s.layout.tableSpots, { id: 'T99', pos: { x: 89, z: 10.6 }, used: true }] }
    s.racks.forEach((r, i) => {
      const sp = s.layout.rackSpots[47 - i * 2]
      for (const id of r.slotIds) s.slots[id].access = { x: sp.pos.x + 1, z: s.slots[id].access.z - r.pos.z + sp.pos.z }
      Object.assign(r, { spotId: sp.id, pos: { ...sp.pos } })
      sp.used = true
    })
    s.tables.push({ id: 'tX', spotId: 'T99', pos: { x: 89, z: 10.6 }, busyBy: null })
    const ids = Object.keys(s.slots)
    const b = deserialize(serialize(s))
    expect(b.layout.width).toBe(56)
    expect(Object.keys(b.slots)).toEqual(ids)
    expect(b.racks.map((r) => r.code)).toEqual(s.racks.map((r) => r.code))
    const at = b.racks.map((r) => `${r.pos.x},${r.pos.z}`)
    expect(new Set(at).size).toBe(n0)
    for (const r of b.racks) {
      expect(r.pos.x).toBeLessThan(56)
      expect(b.layout.rackSpots.find((x) => x.id === r.spotId)).toMatchObject({ used: true, pos: r.pos })
      for (const id of r.slotIds) expect(b.slots[id].access.x).toBeCloseTo(r.pos.x + 1)
    }
    for (const t of b.tables) expect(b.layout.tableSpots.find((x) => x.id === t.spotId)).toMatchObject({ used: true, pos: t.pos })
    expect(deserialize(serialize(b)).layout).toEqual(b.layout)
    // その後の増築：今のラックの場所は変わらず、番号も重ならない
    const l = rebuildLayout(b.layout, 56, rowsOf(b.layout) + 1, 2)
    expect(l.rackSpots.length).toBe(b.layout.rackSpots.length + 24)
    expect(new Set(l.rackSpots.map((x) => x.id)).size).toBe(l.rackSpots.length)
    for (const r of b.racks) expect(l.rackSpots.find((x) => x.id === r.spotId)).toMatchObject({ used: true, pos: r.pos })
    advanceTo(b, b.time + 5 * 86400)
    expect(violations(b)).toEqual([])
  })
})

describe('通路', () => {
  it('奥の列どうしは、近い横の通路を通る（大通路まで戻らない）。梱包台からは大通路を通る', () => {
    expect(route({ x: 6, z: -9 }, { x: 16, z: -8 }).some((p) => p.z === 7.4)).toBe(false)
    expect(route({ x: 15, z: 9.8 }, { x: 16, z: -8 }).some((p) => p.z === 7.4)).toBe(true)
  })
})

describe('期限のない商品（ADR-0055）', () => {
  it('新しく来る荷主の商品も、期限は食品・化粧品などだけに付く', () => {
    const s = newCompany(3)
    const mixed = TEMPLATES.filter((x) => x.key === 'global' || x.key === 'cosme')
    const keep = TEMPLATES.splice(0, TEMPLATES.length, ...mixed.map((x) => ({ ...x, minStage: 0, minRank: 0 })))
    try {
      for (let i = 0; i < 6; i++) makeProspect(s)
    } finally {
      TEMPLATES.splice(0, TEMPLATES.length, ...keep)
    }
    const made = Object.values(s.skus)
    expect(made.some((k) => k.name.startsWith('包丁'))).toBe(true)
    for (const k of made) expect([k.name, !!k.shelfDays]).toEqual([k.name, !noExpiry(k.name)])
  })
  it('前のセーブで包丁に付いていた期限は、開いた時に外れる。食品の期限は残る', () => {
    const s = fresh()
    const racked = Object.values(s.slots).filter((x) => x.skuId && x.actual > 0)
    const a = racked[0]
    const b = racked.find((x) => x.skuId !== a.skuId)!
    for (const [sl, name] of [[a, '包丁 2'], [b, '抹茶 3']] as const) {
      Object.assign(s.skus[sl.skuId!], { name, shelfDays: 300 })
      Object.assign(sl, { exp: 900, expQty: sl.actual })
    }
    const r = deserialize(serialize(s))
    expect(r.skus[a.skuId!].shelfDays).toBeUndefined()
    expect(r.slots[a.id].exp).toBeNull()
    expect(r.skus[b.skuId!].shelfDays).toBe(300)
    expect(r.slots[b.id].exp).toBe(900)
  })
})
