/**
 * 倉庫の配置と歩く道。座標はメートル（x：左右、z：奥 0 → 手前）。
 * 奥にラックの列、真ん中に通路（mainAisleZ）、手前に入荷場・事務所・梱包・出荷場。
 * 人は「今いる場所 → 通路 → 目的地の前」と直角に歩く。
 */
import { config } from './config'
import type { GameState, Layout, Rack, Slot, Spot, Vec2 } from './types'

export const DEPTH = 13
export const MAIN_AISLE_Z = 7.4
export const RACK_Z0 = 1.0
export const BAY = 1.2
export const LEVELS = 4
export const BAYS = 4
export const LEVEL_Y = [0.12, 0.62, 1.12, 1.62]

/** 奥に増築した時の奥の壁 */
export const BACK_Z = -5.8

export function buildLayout(width: number, deep = false): Layout {
  const nRacks = Math.floor((width - 8) / 2)
  const rackSpots: Spot[] = []
  for (let i = 0; i < nRacks; i++) {
    rackSpots.push({ id: `R${i + 1}`, pos: { x: 5 + 2 * i, z: RACK_Z0 + (BAY * BAYS) / 2 }, used: false })
  }
  // 奥の 2 列目：同じ縦の通路の延長に並ぶ。遠いので歩く時間は長い（よく出る商品は手前に）
  if (deep) for (let i = 0; i < nRacks; i++) rackSpots.push({ id: `B${i + 1}`, pos: { x: 5 + 2 * i, z: -0.2 - (BAY * BAYS) / 2 }, used: false })
  const tableSpots: Spot[] = [14, 15.8, 17.6].map((x, i) => ({ id: `T${i + 1}`, pos: { x, z: 10.6 }, used: false }))
  // 24m を超えた分は 16m ごとに梱包台の場所を 2 つ足す
  for (let extra = 24, n = tableSpots.length; extra + 16 <= width; extra += 16) {
    for (const dx of [1, 3]) tableSpots.push({ id: `T${++n}`, pos: { x: extra + dx, z: 10.6 }, used: false })
  }
  return {
    width,
    depth: DEPTH,
    back: deep ? BACK_Z : 0,
    mainAisleZ: MAIN_AISLE_Z,
    rackSpots,
    tableSpots,
    dock: { x: 2.4, z: 10.6 },
    inspect: { x: 5.6, z: 10.2 },
    office: { x: 10.2, z: 10.8 },
    outbound: { x: 21, z: 10.6 },
    entrance: { x: 12, z: 12.6 },
    dockDoorX: 2.4,
    outDoorX: 21,
  }
}

/** 幅が変わった時（借り増し）に、使っている場所を引き継いで作り直す */
export function rebuildLayout(old: Layout, width: number): Layout {
  const l = buildLayout(width, (old.back ?? 0) < 0)
  for (const sp of l.rackSpots) sp.used = old.rackSpots.find((o) => o.id === sp.id)?.used ?? false
  for (const sp of l.tableSpots) sp.used = old.tableSpots.find((o) => o.id === sp.id)?.used ?? false
  return l
}

export function rackCode(i: number): string {
  return String.fromCharCode(65 + (i % 26)) + (i >= 26 ? String(Math.floor(i / 26)) : '')
}

export function makeRack(s: GameState, spot: Spot): Rack {
  const idx = s.racks.length
  const rack: Rack = { id: `rack-${spot.id}`, spotId: spot.id, pos: { ...spot.pos }, code: rackCode(idx), slotIds: [] }
  const z0 = spot.pos.z - (BAY * BAYS) / 2
  for (let level = 0; level < LEVELS; level++) {
    for (let bay = 0; bay < BAYS; bay++) {
      const id = `${rack.code}-${bay + 1}-${level + 1}`
      const slot: Slot = {
        id,
        rackId: rack.id,
        level,
        bay,
        access: { x: spot.pos.x + 1.0, z: z0 + BAY * (bay + 0.5) },
        skuId: null,
        actual: 0,
        book: 0,
        bookSkuId: null,
        incoming: 0,
        outgoing: 0,
      }
      s.slots[id] = slot
      rack.slotIds.push(id)
    }
  }
  return rack
}

/** 直角の道（通路を経由）。同じ縦の通路の中ならまっすぐ */
export function route(a: Vec2, b: Vec2): Vec2[] {
  if (Math.abs(a.x - b.x) < 0.01) return [a, b]
  const z = MAIN_AISLE_Z
  const pts: Vec2[] = [a]
  if (Math.abs(a.z - z) > 0.01) pts.push({ x: a.x, z })
  pts.push({ x: b.x, z })
  if (Math.abs(b.z - z) > 0.01) pts.push(b)
  return pts
}

export function pathLength(path: Vec2[]): number {
  let d = 0
  for (let i = 1; i < path.length; i++) d += Math.abs(path[i].x - path[i - 1].x) + Math.abs(path[i].z - path[i - 1].z)
  return d
}

export function walkSeconds(path: Vec2[]): number {
  return Math.round(pathLength(path) / config.operations.walkSpeed)
}

/** 道の上で、出発から elapsed 秒たった位置 */
export function pointOnPath(path: Vec2[], frac: number): Vec2 {
  const total = pathLength(path)
  if (total === 0 || frac >= 1) return path[path.length - 1]
  let left = Math.max(0, frac) * total
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1]
    const b = path[i]
    const seg = Math.abs(b.x - a.x) + Math.abs(b.z - a.z)
    if (left <= seg) {
      const f = seg === 0 ? 0 : left / seg
      return { x: a.x + (b.x - a.x) * f, z: a.z + (b.z - a.z) * f }
    }
    left -= seg
  }
  return path[path.length - 1]
}

/** すべての区画（ラックの順）。ラックが増えた時だけ作り直す（作業のたびに何百回も呼ばれるため） */
const slotMemo = new WeakMap<GameState, { racks: GameState['racks']; n: number; slots: GameState['slots']; list: Slot[] }>()
export function slotList(s: GameState): Slot[] {
  const m = slotMemo.get(s)
  if (m && m.racks === s.racks && m.n === s.racks.length && m.slots === s.slots) return m.list
  const list = s.racks.flatMap((r) => r.slotIds.map((id) => s.slots[id]))
  slotMemo.set(s, { racks: s.racks, n: s.racks.length, slots: s.slots, list })
  return list
}

export function totalSlots(s: GameState): number {
  return s.racks.length * config.equipment.rack.slots
}

export function usedSlots(s: GameState): number {
  let n = 0
  for (const r of s.racks) for (const id of r.slotIds) if (s.slots[id].actual > 0) n++
  return n
}

/** 区画に何か置かれている（＝保管料がかかる）区画の数を顧客ごとに */
export function slotsByCustomer(s: GameState): Record<string, number> {
  const out: Record<string, number> = {}
  for (const r of s.racks)
    for (const id of r.slotIds) {
      const sl = s.slots[id]
      if (sl.actual > 0 && sl.skuId) {
        const c = s.skus[sl.skuId].customerId
        out[c] = (out[c] ?? 0) + 1
      }
    }
  return out
}

/** 倉庫に置いてある SKU の種類数（探す時間に効く） */
export function skuCountInWarehouse(s: GameState): number {
  const set = new Set<string>()
  for (const r of s.racks) for (const id of r.slotIds) if (s.slots[id].actual > 0 && s.slots[id].skuId) set.add(s.slots[id].skuId!)
  return set.size
}

export function stagingCell(i: number): Vec2 {
  const col = i % 4
  const row = Math.floor(i / 4) % 3
  return { x: 0.9 + col * 0.95, z: 9.0 + row * 1.0 }
}

export function parcelCell(s: GameState, i: number): Vec2 {
  const col = i % 6
  const row = Math.floor(i / 6) % 4
  return { x: s.layout.outbound.x - 1.6 + col * 0.55, z: 9.4 + row * 0.6 }
}
