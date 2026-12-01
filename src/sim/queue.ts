import type { EventKind, GameEvent, GameState } from './types'

/** 出来事の待ち行列（二分ヒープ）。時刻 → 通し番号の順。同じ時刻なら入れた順（決定論） */
function less(a: GameEvent, b: GameEvent): boolean {
  return a.t < b.t || (a.t === b.t && a.seq < b.seq)
}

export function schedule(s: GameState, t: number, kind: EventKind, data?: GameEvent['data']): GameEvent {
  const e: GameEvent = { t: Math.round(t), seq: s.seq++, kind, data }
  const q = s.queue
  q.push(e)
  let i = q.length - 1
  while (i > 0) {
    const p = (i - 1) >> 1
    if (!less(q[i], q[p])) break
    ;[q[i], q[p]] = [q[p], q[i]]
    i = p
  }
  return e
}

export function peek(s: GameState): GameEvent | undefined {
  return s.queue[0]
}

export function pop(s: GameState): GameEvent | undefined {
  const q = s.queue
  if (q.length === 0) return undefined
  const top = q[0]
  const last = q.pop()!
  if (q.length > 0) {
    q[0] = last
    let i = 0
    for (;;) {
      const l = 2 * i + 1
      const r = l + 1
      let m = i
      if (l < q.length && less(q[l], q[m])) m = l
      if (r < q.length && less(q[r], q[m])) m = r
      if (m === i) break
      ;[q[i], q[m]] = [q[m], q[i]]
      i = m
    }
  }
  return top
}
