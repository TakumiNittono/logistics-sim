/** 人：出勤・昼休み・残業・退勤・営業・採用・退職 */
import { config, DAY, HOUR } from './config'
import { addBusinessDays, dayIndex, isBusinessDay, secOfDay } from './calendar'
import { makeProspect, reputation } from './customers'
import { post } from './ledger'
import { card, notify } from './notify'
import { schedule } from './queue'
import * as rng from './rng'
import type { GameState, Step, Worker, WorkerKind } from './types'
import { dispatchWork, hasWork, runSteps } from './work'
import { route, walkSeconds } from './warehouse'

const SH = config.staff.shift
const VEST: Record<WorkerKind, string> = { founder: '#2f4b7c', fulltime: '#f28e2b', parttime: '#59a14f' }

export function newWorker(s: GameState, kind: WorkerKind, name: string, activeFromT: number): Worker {
  return {
    id: `w${s.idSeq++}`,
    name,
    kind,
    color: VEST[kind],
    hiredT: s.time,
    activeFromT,
    pos: { ...s.layout.entrance },
    move: null,
    taskId: null,
    steps: [],
    stepIndex: 0,
    stepEndT: 0,
    doing: 'お休み',
    state: 'off',
    carrying: 0,
    skill: kind === 'founder' ? config.staff.founderSkill : config.staff.skill.start,
    hoursThisMonth: 0,
    overtimeThisMonth: 0,
    clockInT: null,
    leaving: false,
    totalHours: 0,
    firedT: null,
    scanner: false,
    pendingSales: false,
    morale: 72,
  }
}

function works(w: Worker, s: GameState): boolean {
  return w.firedT === null && s.time >= w.activeFromT
}

/** 出勤（社長・正社員は 9 時、パートは 10 時） */
export function clockIn(s: GameState, kinds: WorkerKind[]): void {
  for (const w of s.staff) {
    if (!kinds.includes(w.kind) || !works(w, s) || w.state !== 'off') continue
    w.state = 'idle'
    w.clockInT = s.time
    w.leaving = false
    w.pos = { ...s.layout.entrance }
    w.doing = '待機中'
    if (w.pendingSales) startSales(s, w)
  }
  dispatchWork(s)
}

/** 作業が終わったあと：帰る・昼休み・営業・次の仕事 */
export function afterTask(s: GameState, w: Worker): void {
  w.state = 'idle'
  w.doing = '待機中'
  const sec = secOfDay(s.time)
  const day = dayIndex(s.time)
  if (w.leaving || (sec >= SH.end && !(s.settings.overtime && w.kind !== 'parttime' && hasWork(s)))) {
    goHome(s, w)
    return
  }
  if (w.kind !== 'parttime' && sec >= SH.lunchStart && sec < SH.lunchEnd && s.daily[`lunch:${w.id}`] !== day) {
    goLunch(s, w)
    return
  }
  if (w.pendingSales) {
    startSales(s, w)
    return
  }
  dispatchWork(s)
}

export function goHome(s: GameState, w: Worker): void {
  w.leaving = true
  w.state = 'away'
  const path = route(w.pos, s.layout.entrance)
  runSteps(s, w, [{ kind: 'walk', path, dur: walkSeconds(path), label: '帰宅' }])
}

function goLunch(s: GameState, w: Worker): void {
  s.daily[`lunch:${w.id}`] = dayIndex(s.time)
  w.state = 'lunch'
  const spot = { x: s.layout.office.x - 1.2 + (s.staff.indexOf(w) % 4) * 0.6, z: s.layout.office.z + 0.9 }
  const path = route(w.pos, spot)
  const end = dayIndex(s.time) * DAY + SH.lunchEnd
  runSteps(s, w, [
    { kind: 'walk', path, dur: walkSeconds(path), label: '昼休みへ' },
    { kind: 'rest', dur: Math.max(60, end - s.time - walkSeconds(path)), label: '昼休み' },
  ])
}

export function clockOut(s: GameState, w: Worker): void {
  if (w.clockInT !== null) {
    const inT = w.clockInT
    const day = dayIndex(inT) * DAY
    let sec = s.time - inT
    const lunch0 = day + SH.lunchStart
    const lunch1 = day + SH.lunchEnd
    if (w.kind !== 'parttime') sec -= Math.max(0, Math.min(s.time, lunch1) - Math.max(inT, lunch0))
    const hours = Math.max(0, sec / HOUR)
    const ot = w.kind === 'parttime' ? 0 : Math.max(0, (s.time - (day + SH.end)) / HOUR)
    w.hoursThisMonth += hours
    w.overtimeThisMonth += ot
    w.totalHours += hours
    s.kpi.laborHours += hours
    s.kpi.overtimeHours += ot
    if (ot > 0.25) card(s, 'overtime')
    if (w.kind !== 'founder') w.skill = Math.min(config.staff.skill.max, w.skill + hours * config.staff.skill.gainPerHour)
  }
  w.clockInT = null
  w.state = 'off'
  w.leaving = false
  w.doing = 'お休み'
  w.move = null
  w.pos = { ...s.layout.entrance }
}

/** 18時：仕事が残っていて残業ありなら続ける。なければ帰る */
export function shiftEnd(s: GameState): void {
  for (const w of s.staff) {
    if (w.kind === 'parttime' || w.state === 'off' || w.state === 'sales') continue
    const stay = s.settings.overtime && hasWork(s)
    if (!stay) {
      w.leaving = true
      if (w.state === 'idle') goHome(s, w)
    }
  }
}

export function leaveAll(s: GameState, kinds: WorkerKind[]): void {
  for (const w of s.staff) {
    if (!kinds.includes(w.kind) || w.state === 'off' || w.state === 'sales') continue
    w.leaving = true
    if (w.state === 'idle') goHome(s, w)
  }
}

export function lunchEnd(s: GameState): void {
  for (const w of s.staff) if (w.state === 'lunch' && w.steps.length === 0) afterTask(s, w)
}

// ───────────── 営業 ─────────────

export function founder(s: GameState): Worker {
  return s.staff.find((w) => w.kind === 'founder')!
}

export function startSales(s: GameState, w: Worker): void {
  w.pendingSales = false
  w.state = 'sales'
  const path = route(w.pos, s.layout.entrance)
  const back = s.time + walkSeconds(path) + config.sales.durationHours * HOUR
  const steps: Step[] = [{ kind: 'walk', path, dur: walkSeconds(path), label: '営業に出かける' }]
  runSteps(s, w, steps)
  w.doing = '営業に出かけている'
  schedule(s, back, 'salesReturn', { w: w.id })
}

export function salesReturn(s: GameState, wid: string): void {
  const w = s.staff.find((x) => x.id === wid)
  if (!w) return
  s.company.salesCount++
  const first = !s.customers.some((c) => c.status !== 'declined' && c.status !== 'expired') && !s.progress.flags.tutorialProspect
  let found = 0
  if (first) {
    s.progress.flags.tutorialProspect = true
    if (makeProspect(s, true)) found++
  } else {
    const p = config.sales.baseChance * (0.6 + reputation(s) / 175)
    if (rng.chance(s, p) && makeProspect(s)) found++
    if (rng.chance(s, p * 0.3) && makeProspect(s)) found++
  }
  notify(s, found > 0 ? `営業から戻りました。見込み客が ${found} 社見つかりました（営業パネルで見積を確認）` : '営業から戻りました。今回は見込み客が見つかりませんでした', found > 0 ? 'good' : 'info')
  if (found > 0) card(s, 'quote')
  w.pos = { ...s.layout.entrance }
  w.move = null
  w.steps = []
  if (secOfDay(s.time) >= SH.end || !isBusinessDay(dayIndex(s.time))) {
    w.state = 'away'
    w.leaving = true
    clockOut(s, w)
  } else afterTask(s, w)
}

/** 評判が良いと、営業しなくても問い合わせが来る */
export function inquiry(s: GameState): void {
  if (s.customers.filter((c) => c.status === 'active').length === 0) return
  if (rng.chance(s, (config.sales.inquiryPerWeek * reputation(s)) / 70)) {
    const c = makeProspect(s)
    if (c) notify(s, `${c.name}（${c.industry}）から見積の依頼が届きました`, 'good')
  }
}

// ───────────── 採用・退職 ─────────────

export function hire(s: GameState, kind: 'fulltime' | 'parttime'): Worker {
  const st = config.staff
  const cost = kind === 'fulltime' ? st.fulltime.hireCost : st.parttime.hireCost
  post(s, `${kind === 'fulltime' ? '正社員' : 'パート'}の採用費`, [['expRecruit', cost, 0], ['cash', 0, cost]], { tag: '採用費' })
  const used = new Set(s.staff.map((w) => w.name))
  const name = st.names.find((n) => !used.has(n)) ?? `${st.names[s.staff.length % st.names.length]}${s.staff.length}`
  const startDay = addBusinessDays(dayIndex(s.time), st.hireLeadDays)
  const w = newWorker(s, kind, name, startDay * DAY)
  s.staff.push(w)
  notify(s, `${name}さん（${kind === 'fulltime' ? '正社員' : 'パート'}）を採用しました。${st.hireLeadDays}営業日後から働きます`, 'good')
  card(s, kind === 'fulltime' ? 'hireFull' : 'hirePart')
  return w
}

export function fire(s: GameState, w: Worker): void {
  if (w.kind === 'founder' || w.firedT !== null) return
  w.firedT = s.time
  w.leaving = true
  if (w.state === 'idle') goHome(s, w)
  notify(s, `${w.name}さんが退職しました（今月分の給与は月末に日割りで払います）`, 'info')
}

/** 月末の人件費（正社員は日割り、パートは時間給）。給与の金額を返す */
export function payroll(s: GameState, monthStartT: number, monthEndT: number) {
  const st = config.staff
  const days = Math.round((monthEndT - monthStartT) / DAY)
  let salary = 0
  let social = 0
  let overtime = 0
  for (const w of s.staff) {
    if (w.kind === 'founder' || w.robot) continue
    const from = Math.max(w.hiredT, monthStartT)
    const to = Math.min(w.firedT ?? monthEndT, monthEndT)
    const d = Math.max(0, Math.round((to - from) / DAY))
    if (w.kind === 'fulltime') {
      salary += Math.floor((st.fulltime.salary * Math.min(d, days)) / days)
      social += Math.floor((st.fulltime.socialInsurance * Math.min(d, days)) / days)
      overtime += Math.floor(w.overtimeThisMonth * (st.fulltime.salary / st.fulltime.monthlyHours) * st.fulltime.overtimeRate)
    } else {
      // 派遣は時給が高い（派遣会社の取り分を含む）
      const pay = Math.floor(w.hoursThisMonth * (w.tempUntilT !== undefined ? config.part2.temp.hourly : st.parttime.hourly))
      salary += pay
      social += Math.floor(pay * st.parttime.burden)
    }
  }
  return { salary, social, overtime }
}

export function resetMonthHours(s: GameState): void {
  for (const w of s.staff) {
    w.hoursThisMonth = 0
    w.overtimeThisMonth = 0
  }
  s.staff = s.staff.filter((w) => w.firedT === null || w.state !== 'off')
}
