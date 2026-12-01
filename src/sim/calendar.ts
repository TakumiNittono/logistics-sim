import { config, DAY } from './config'

/** ゲーム内の暦。時刻は開始からの秒数。日付計算は UTC の Date で行う（端末の時差に左右されない） */
const START = Date.UTC(config.start.date.y, config.start.date.m - 1, config.start.date.d)
const WEEK = ['日', '月', '火', '水', '木', '金', '土']

export type GameDate = { y: number; m: number; d: number; dow: number; day: number; sec: number }

export function dayIndex(t: number): number {
  return Math.floor(t / DAY)
}

export function secOfDay(t: number): number {
  return t - dayIndex(t) * DAY
}

export function toDate(t: number): GameDate {
  const day = dayIndex(t)
  const dt = new Date(START + day * DAY * 1000)
  return { y: dt.getUTCFullYear(), m: dt.getUTCMonth() + 1, d: dt.getUTCDate(), dow: dt.getUTCDay(), day, sec: secOfDay(t) }
}

export function dayStartOf(y: number, m: number, d: number): number {
  return ((Date.UTC(y, m - 1, d) - START) / 1000 / DAY) * DAY
}

export function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate()
}

export function isBusinessDay(day: number): boolean {
  const dow = new Date(START + day * DAY * 1000).getUTCDay()
  return dow !== 0 && dow !== 6
}

/** その日以降で最初の営業日 */
export function nextBusinessDay(day: number): number {
  let d = day
  while (!isBusinessDay(d)) d++
  return d
}

export function addBusinessDays(day: number, n: number): number {
  let d = day
  let left = n
  while (left > 0) {
    d++
    if (isBusinessDay(d)) left--
  }
  return d
}

export function monthKey(t: number): string {
  const g = toDate(t)
  return `${g.y}-${String(g.m).padStart(2, '0')}`
}

/** その月の最終日の 0:00 */
export function lastDayOfMonth(y: number, m: number): number {
  return dayStartOf(y, m, daysInMonth(y, m))
}

/** 月を足す（day=0 は月末） */
export function dateAfterMonths(y: number, m: number, months: number, day: number): number {
  const total = y * 12 + (m - 1) + months
  const ny = Math.floor(total / 12)
  const nm = (total % 12) + 1
  const d = day === 0 ? daysInMonth(ny, nm) : Math.min(day, daysInMonth(ny, nm))
  return dayStartOf(ny, nm, d)
}

export function fmtDate(t: number): string {
  const g = toDate(t)
  return `${g.m}月${g.d}日(${WEEK[g.dow]})`
}

export function fmtDateFull(t: number): string {
  const g = toDate(t)
  return `${g.y}年${g.m}月${g.d}日(${WEEK[g.dow]})`
}

export function fmtTime(t: number): string {
  const s = secOfDay(t)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}

export function fmtMonth(key: string): string {
  const [y, m] = key.split('-')
  return `${y}年${Number(m)}月`
}
