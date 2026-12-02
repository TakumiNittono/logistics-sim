/** 3D の小物：文字の画像・色・トラックの位置 */
import * as THREE from 'three'
import type { GameState, Truck } from '../sim/types'

const labelCache = new Map<string, THREE.CanvasTexture>()

/** 文字をキャンバスに描いて画像にする（外部フォントを使わない。ADR-0010） */
export function labelTexture(text: string, color = '#334155', bg = 'rgba(255,255,255,0)', size = 64): THREE.CanvasTexture {
  const key = `${text}|${color}|${bg}|${size}`
  const hit = labelCache.get(key)
  if (hit) return hit
  const c = document.createElement('canvas')
  const ctx = c.getContext('2d')!
  ctx.font = `bold ${size}px "Hiragino Sans", "Hiragino Kaku Gothic ProN", "Noto Sans JP", sans-serif`
  const w = Math.ceil(ctx.measureText(text).width) + size
  c.width = w
  c.height = Math.ceil(size * 1.5)
  ctx.fillStyle = bg
  ctx.beginPath()
  ctx.roundRect(0, 0, c.width, c.height, size * 0.35)
  ctx.fill()
  ctx.font = `bold ${size}px "Hiragino Sans", "Hiragino Kaku Gothic ProN", "Noto Sans JP", sans-serif`
  ctx.fillStyle = color
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'center'
  ctx.fillText(text, c.width / 2, c.height / 2)
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 4
  labelCache.set(key, tex)
  return tex
}

export const PALETTE = {
  grass: '#a8d5a2',
  grassDark: '#8cc488',
  soil: '#c9a27e',
  soilDark: '#a9825f',
  road: '#7d8590',
  roadLine: '#f4f1ea',
  apron: '#d9d6cf',
  floor: '#ece8e1',
  wall: '#f7f3ec',
  wallTrim: '#c9c2b6',
  window: '#9fd3ea',
  upright: '#3d6fb6',
  beam: '#f08a3c',
  deck: '#cfd6de',
  cardboard: '#d4a373',
  tape: '#f1e3c8',
  table: '#e7c9a0',
  tableLeg: '#6b7280',
  skin: '#f3c9a3',
  hair: '#3b2f2f',
  pants: '#3f4a5a',
  zoneIn: '#cfe3f7',
  zoneInspect: '#d8f0f0',
  zonePack: '#fde3c8',
  zoneOut: '#d6efd6',
  zoneOffice: '#efe2cf',
  trunk: '#8b6b4a',
  leaf: '#7cbf72',
  leaf2: '#5fae6b',
}

export function mix(a: string, b: string, t: number): string {
  return '#' + new THREE.Color(a).lerp(new THREE.Color(b), t).getHexString()
}

export const ROAD_Z = 18.6
export const PARK_Z = 16.2

export type Pose = { x: number; z: number; rot: number; visible: boolean }

/** トラックの位置：道路を走ってきて、曲がって、後ろ向きに倉庫の扉へ。帰りは逆 */
export function truckPose(s: GameState, t: Truck, now: number): Pose {
  const doorX = (t.kind === 'inbound' ? s.layout.dockDoorX : s.layout.outDoorX) + (t.bay ?? 0) * (t.kind === 'inbound' ? 2.8 : -2.8)
  const startX = t.kind === 'inbound' ? -22 : s.layout.width + 22
  const dir = Math.sign(doorX - startX)
  const drive = t.driveSec
  const leaveEnd = t.leaveT + drive
  if (now < t.arriveT || now > leaveEnd) return { x: 0, z: 0, rot: 0, visible: false }
  // 前（+z）を道路に向け、荷台の後ろを扉につける
  const parked = { x: doorX, z: PARK_Z, rot: 0, visible: true }
  let f: number
  if (now < t.arriveT + drive) f = (now - t.arriveT) / drive
  else if (now <= t.leaveT) return parked
  else f = 1 - (now - t.leaveT) / drive
  f = Math.max(0, Math.min(1, f))
  // 前半：道路を走る、後半：向きを変えて後ろ向きに入る
  if (f < 0.7) {
    const g = f / 0.7
    const e = 1 - Math.pow(1 - g, 2)
    return { x: startX + (doorX - startX) * e, z: ROAD_Z, rot: dir > 0 ? Math.PI / 2 : -Math.PI / 2, visible: true }
  }
  const g = (f - 0.7) / 0.3
  const rot = (dir > 0 ? Math.PI / 2 : -Math.PI / 2) * (1 - g)
  return { x: doorX, z: ROAD_Z + (PARK_Z - ROAD_Z) * g, rot, visible: true }
}
