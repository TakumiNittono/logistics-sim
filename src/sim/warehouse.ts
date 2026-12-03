/**
 * 倉庫の配置と歩く道。座標はメートル（x：左右、z：奥 0 → 手前）。
 * 奥にラックの列、真ん中に通路（mainAisleZ）、手前に入荷場・事務所・梱包・出荷場。
 * 人は「今いる場所 → 通路 → 目的地の前」と直角に歩く。
 */
import { config } from './config'
import type { GameState, Layout, Order, Rack, Slot, Spot, Vec2, Zone } from './types'

export const DEPTH = 13
export const MAIN_AISLE_Z = 7.4
export const RACK_Z0 = 1.0
export const BAY = 1.2
export const LEVELS = 4
export const BAYS = 4
export const LEVEL_Y = [0.12, 0.62, 1.12, 1.62]

/** 横幅の上限。これより大きくする時は奥へ広げる（細長い倉庫にしない。ADR-0050） */
export const MAX_WIDTH = 56
/** ラックの列（横 1 列）の間隔と、列の間の横の通路 */
const ROW = 6
const CROSS_Z = 0.4
/** 何列目か（手前が 0）。奥ほど大きい */
export function rowOf(z: number): number {
  return z >= CROSS_Z ? 0 : 1 + Math.floor((CROSS_Z - z) / ROW)
}
const perRow = (width: number) => Math.floor((width - 8) / 2)
/** 奥の壁の位置（1 列なら 0） */
const backOf = (rows: number) => (rows <= 1 ? 0 : 0.2 - ROW * (rows - 1))
export function rowsOf(l: Layout): number {
  return (l.back ?? 0) < 0 ? 1 + Math.round((0.2 - l.back!) / ROW) : 1
}

export function buildLayout(width: number, rows = 1, tables = 0): Layout {
  const rackSpots: Spot[] = []
  for (let r = 0; r < rows; r++)
    for (let i = 0; i < perRow(width); i++) {
      rackSpots.push({ id: `${r === 0 ? 'R' : r === 1 ? 'B' : `D${r}-`}${i + 1}`, pos: { x: 5 + 2 * i, z: RACK_Z0 + (BAY * BAYS) / 2 - ROW * r }, used: false })
    }
  const tableSpots: Spot[] = [14, 15.8, 17.6].map((x, i) => ({ id: `T${i + 1}`, pos: { x, z: 10.6 }, used: false }))
  // 24m を超えた分は 16m ごとに梱包台の場所を 2 つ足す。tables：奥に広げた分も足した、必要な数
  for (let extra = 24; extra + 16 <= width; extra += 16) {
    for (const dx of [1, 3]) tableSpots.push({ id: `T${tableSpots.length + 1}`, pos: { x: extra + dx, z: 10.6 }, used: false })
  }
  // 足りない分は、空いている所（手前の列 → 壁ぎわの列）に足す
  for (const z of [10.6, 12.3])
    for (let x = 25; x + 1 < width && tableSpots.length < tables; x += 2) {
      if (!tableSpots.some((t) => t.pos.z === z && Math.abs(t.pos.x - x) < 1.7)) tableSpots.push({ id: `T${tableSpots.length + 1}`, pos: { x, z }, used: false })
    }
  return {
    width,
    depth: DEPTH,
    back: backOf(rows),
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

/** 広げた時に、使っている場所を引き継いで作り直す。番号は場所（座標）で引き継ぐ（引っ越した会社は番号と場所の並びが違うため） */
export function rebuildLayout(old: Layout, width: number, rows = rowsOf(old), addTables = 0): Layout {
  const l = buildLayout(width, rows, old.tableSpots.length + addTables)
  const carry = (spots: Spot[], before: Spot[]) => {
    const same = (a: Spot, b: Spot) => Math.abs(a.pos.x - b.pos.x) < 0.01 && Math.abs(a.pos.z - b.pos.z) < 0.01
    const taken = new Set(before.map((o) => o.id))
    for (const sp of spots) {
      const o = before.find((b) => same(b, sp))
      if (o) Object.assign(sp, { id: o.id, used: o.used }, o.zone ? { zone: o.zone } : {})
      else {
        for (let n = 2, id = sp.id; taken.has(sp.id); n++) sp.id = `${id}_${n}`
        taken.add(sp.id)
      }
    }
    // 前の場所が新しい図にない時は、そのまま残す（置いてある物を失わない）
    for (const o of before) if (!spots.some((sp) => sp.id === o.id)) spots.push(o)
  }
  carry(l.rackSpots, old.rackSpots)
  carry(l.tableSpots, old.tableSpots)
  return l
}

/**
 * 横に長すぎる倉庫を、奥行きのある形に引っ越す（前の版のセーブを開いた時に 1 回だけ）。
 * ラック・在庫・梱包台・棚番はそのまま、場所だけが変わる。家賃も変わらない。作業中の人は、今の手順の時間のまま新しい道を歩く。
 */
export function reshape(s: GameState): boolean {
  const old = s.layout
  if (old.width <= MAX_WIDTH) return false
  const n = old.rackSpots.length
  const l = buildLayout(MAX_WIDTH, Math.ceil(n / perRow(MAX_WIDTH)), old.tableSpots.length)
  const moved = (spots: Spot[], before: Spot[]) => {
    // 使っている場所から順に、手前へ詰める
    const order = [...before.filter((o) => o.used), ...before.filter((o) => !o.used)]
    const at = new Map<string, Vec2>()
    const ids = new Set(order.map((o) => o.id))
    spots.forEach((sp, i) => {
      const o = order[i]
      if (o) {
        at.set(o.id, sp.pos)
        Object.assign(sp, { id: o.id, used: o.used }, o.zone ? { zone: o.zone } : {})
      } else {
        for (let k = 2, id = sp.id; ids.has(sp.id); k++) sp.id = `${id}_${k}`
        ids.add(sp.id)
      }
    })
    return at
  }
  const rackAt = moved(l.rackSpots, old.rackSpots)
  const tableAt = moved(l.tableSpots, old.tableSpots)
  const near = (a: Vec2, b: Vec2) => Math.abs(a.x - b.x) < 0.05 && Math.abs(a.z - b.z) < 0.05
  const pairs: [Vec2, Vec2][] = []
  for (const r of s.racks) {
    const to = rackAt.get(r.spotId)!
    const dx = to.x - r.pos.x
    const dz = to.z - r.pos.z
    for (const id of r.slotIds) {
      const sl = s.slots[id]
      const from = sl.access
      sl.access = { x: from.x + dx, z: from.z + dz }
      pairs.push([from, sl.access])
    }
    r.pos = { ...to }
  }
  for (const t of s.tables) {
    const to = tableAt.get(t.spotId)!
    pairs.push([{ x: t.pos.x, z: t.pos.z - 0.8 }, { x: to.x, z: to.z - 0.8 }], [t.pos, { ...to }])
    t.pos = { ...to }
  }
  const map = (p: Vec2): Vec2 => ({ ...(pairs.find(([a]) => near(a, p))?.[1] ?? { x: Math.min(p.x, MAX_WIDTH - 1), z: p.z < MAIN_AISLE_Z ? MAIN_AISLE_Z : p.z }) })
  const path = (p: Vec2[]) => route(map(p[0]), map(p[p.length - 1]))
  for (const w of s.staff) {
    w.pos = map(w.pos)
    if (w.move) w.move.path = path(w.move.path)
    for (const st of w.steps) if (st.path) st.path = path(st.path)
  }
  s.layout = l
  return true
}

// ───────────── 冷凍冷蔵庫（ADR-0058） ─────────────

/** 区画の温度帯（常温は undefined） */
export const zoneOf = (sl: Slot): Zone | undefined => sl.zone

/**
 * 冷凍冷蔵庫を建てられる場所：同じ列で、横に並んだ空きのラック置き場 n か所。
 * start を渡すと、その場所から右へ n か所（建てる場所を選んだ時）。渡さなければ手前の列の右端から探す
 */
export function coldSpotsFor(s: GameState, n: number, start?: string): Spot[] | null {
  const byRow = new Map<number, Spot[]>()
  for (const sp of s.layout.rackSpots) (byRow.get(rowOf(sp.pos.z)) ?? byRow.set(rowOf(sp.pos.z), []).get(rowOf(sp.pos.z))!).push(sp)
  if (start) {
    const sp0 = s.layout.rackSpots.find((x) => x.id === start)
    if (!sp0) return null
    const list = byRow.get(rowOf(sp0.pos.z))!.slice().sort((a, b) => a.pos.x - b.pos.x)
    const i = list.indexOf(sp0)
    const run = list.slice(i, i + n)
    return run.length === n && run.every((sp, k) => !sp.used && (k === 0 || Math.abs(sp.pos.x - run[k - 1].pos.x - 2) < 0.01)) ? run : null
  }
  for (const row of [...byRow.keys()].sort((a, b) => a - b)) {
    const list = byRow.get(row)!.sort((a, b) => b.pos.x - a.pos.x)
    for (let i = 0; i + n <= list.length; i++) {
      const run = list.slice(i, i + n)
      if (run.every((sp, k) => !sp.used && (k === 0 || Math.abs(run[k - 1].pos.x - sp.pos.x - 2) < 0.01))) return run.reverse()
    }
  }
  return null
}

/** 冷凍冷蔵庫の部屋（3D と画面用）。温度帯のついた場所を、列ごと・隣どうしでまとめる */
export type ColdRoom = { zone: Zone; x0: number; x1: number; z0: number; z1: number; spots: Spot[] }
export function coldRooms(l: Layout): ColdRoom[] {
  const out: ColdRoom[] = []
  const spots = l.rackSpots.filter((sp) => sp.zone).sort((a, b) => a.pos.z - b.pos.z || a.pos.x - b.pos.x)
  for (const sp of spots) {
    const last = out[out.length - 1]
    if (last && last.zone === sp.zone && Math.abs(last.spots[0].pos.z - sp.pos.z) < 0.01 && Math.abs(last.spots[last.spots.length - 1].pos.x + 2 - sp.pos.x) < 0.01) {
      last.spots.push(sp)
      last.x1 = sp.pos.x + 1.5
    } else out.push({ zone: sp.zone!, x0: sp.pos.x - 0.5, x1: sp.pos.x + 1.5, z0: sp.pos.z - (BAY * BAYS) / 2 - 0.15, z1: sp.pos.z + (BAY * BAYS) / 2 + 0.15, spots: [sp] })
  }
  return out
}

export function hasCold(s: GameState, zone?: Zone): boolean {
  return s.layout.rackSpots.some((sp) => sp.zone && (!zone || sp.zone === zone))
}

export function rackCode(i: number): string {
  return String.fromCharCode(65 + (i % 26)) + (i >= 26 ? String(Math.floor(i / 26)) : '')
}

export function makeRack(s: GameState, spot: Spot): Rack {
  const idx = s.racks.length
  const rack: Rack = { id: `rack-${spot.id}`, spotId: spot.id, pos: { ...spot.pos }, code: rackCode(idx), slotIds: [] }
  if (spot.zone) rack.zone = spot.zone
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
        rcv: null,
      }
      if (spot.zone) slot.zone = spot.zone
      s.slots[id] = slot
      rack.slotIds.push(id)
    }
  }
  return rack
}

/**
 * 直角の道（通路を経由）。同じ縦の通路の中ならまっすぐ。
 * 奥の列どうしの移動は、列の間の横の通路のうち、いちばん近いものを通る（手前の大通路まで戻らない）。
 */
export function route(a: Vec2, b: Vec2): Vec2[] {
  if (Math.abs(a.x - b.x) < 0.01) return [a, b]
  let z = MAIN_AISLE_Z
  if (Math.max(a.z, b.z) < MAIN_AISLE_Z - 0.01 && Math.min(a.z, b.z) < CROSS_Z) {
    const cost = (q: number) => Math.abs(a.z - q) + Math.abs(b.z - q)
    for (let q = CROSS_Z; q > Math.min(a.z, b.z); q -= ROW) if (cost(q) < cost(z) - 1e-9) z = q
  }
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

/** 注文を番号で引く。注文は「後ろに足す」か「配列ごと作り直す」だけなので、足された分だけ索引に入れる（毎回全部を探さない） */
const orderMemo = new WeakMap<GameState, { arr: Order[]; n: number; map: Map<string, Order> }>()
export function orderById(s: GameState, id: string | undefined): Order | undefined {
  let m = orderMemo.get(s)
  if (!m || m.arr !== s.orders || m.n > s.orders.length) orderMemo.set(s, (m = { arr: s.orders, n: 0, map: new Map() }))
  for (; m.n < s.orders.length; m.n++) m.map.set(s.orders[m.n].id, s.orders[m.n])
  return id === undefined ? undefined : m.map.get(id)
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
