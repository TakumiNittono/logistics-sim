import type { GameState } from './types'

/** 種つき乱数（mulberry32）。状態に保存するので、保存→読み込みしても同じ続きになる（ADR-0004） */
export function next(s: GameState): number {
  let t = (s.rng = (s.rng + 0x6d2b79f5) | 0)
  t = Math.imul(t ^ (t >>> 15), t | 1)
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

export function chance(s: GameState, p: number): boolean {
  return next(s) < p
}

/** min 以上 max 以下の整数 */
export function int(s: GameState, min: number, max: number): number {
  return min + Math.floor(next(s) * (max - min + 1))
}

export function pick<T>(s: GameState, items: readonly T[]): T {
  return items[Math.floor(next(s) * items.length)]
}

export function weighted<T>(s: GameState, items: readonly T[], weight: (x: T) => number): T {
  const total = items.reduce((a, x) => a + weight(x), 0)
  let r = next(s) * total
  for (const x of items) {
    r -= weight(x)
    if (r < 0) return x
  }
  return items[items.length - 1]
}

/** 平均 mean のポアソン分布（mean が小さい時用の単純な方法） */
export function poisson(s: GameState, mean: number): number {
  if (mean <= 0) return 0
  if (mean > 50) return Math.max(0, Math.round(mean + Math.sqrt(mean) * normal(s)))
  const L = Math.exp(-mean)
  let k = 0
  let p = 1
  do {
    k++
    p *= next(s)
  } while (p > L)
  return k - 1
}

export function normal(s: GameState): number {
  const u = Math.max(next(s), 1e-12)
  const v = next(s)
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v)
}
