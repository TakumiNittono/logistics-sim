import type { GameState, Notification } from './types'

export function notify(s: GameState, text: string, level: Notification['level'] = 'info'): void {
  s.notifications.push({ id: s.idSeq++, t: s.time, text, level })
  if (s.notifications.length > 200) s.notifications.splice(0, s.notifications.length - 200)
}

/** 学習カードを出す（同じカードは 1 回だけ） */
export function card(s: GameState, id: string): void {
  if (s.progress.cardsSeen.includes(id) || s.progress.cardQueue.includes(id)) return
  s.progress.cardQueue.push(id)
}

/** 同じ警告を 1 日に 1 回だけ */
export function once(s: GameState, key: string, day: number): boolean {
  if (s.daily[key] === day) return false
  s.daily[key] = day
  return true
}
