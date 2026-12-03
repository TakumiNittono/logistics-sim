/**
 * 時計：requestAnimationFrame ごとに「実時間の経過 × 速度」だけシミュレーションを進める。
 * 速度の違いは advanceTo の呼び方の違いだけなので、結果は速度に左右されない（ADR-0002）。
 */
import { config } from '../sim/config'
import { advanceTo, isQuiet, nextEventT, nobodyOnShift } from '../sim/engine'
import { dayIndex } from '../sim/calendar'
import { unseenItems } from '../sim/office'
import { inPhaseOf, type Unit } from '../sim/inboundflow'
import { jobsByOrder, phaseOf } from '../sim/orderflow'
import { saveTo, useGame } from './store'

let raf = 0
let autoFailed = false
let lastAuto = 0

/** 自動保存。遊びは止めず、失敗した時だけ 1 回知らせる */
function autoSave(force = false) {
  const st = useGame.getState()
  const g = st.game
  if (!g || g.phase !== 'running') return
  // 大きい会社のセーブは 10MB になる。100 倍速だと数秒に 1 回書いて引っかかるので、20 秒に 1 回まで（窓から離れた時は必ず書く）
  if (!force && Date.now() - lastAuto < 20_000) return
  lastAuto = Date.now()
  saveTo('auto', g, { force }).then(
    () => {
      autoFailed = false
    },
    (e: Error) => {
      if (!autoFailed) st.say(`自動保存に失敗：${e.message}`, false)
      autoFailed = true
    },
  )
}

// タブを切り替えた・閉じかけた・別のアプリに移った時も自動保存する（下の setAway）

// 開発中にファイルを直すと時計が二重に回って重くなるので、古い時計を止める。動いていたら新しい時計で続ける
if (import.meta.hot) {
  import.meta.hot.dispose((data: { running?: boolean }) => {
    data.running = raf !== 0
    stopClock()
  })
  if ((import.meta.hot.data as { running?: boolean }).running) queueMicrotask(() => startClock())
}

let last = 0
let lastUi = 0
let lastDay = -1
/** 3D が補間に使う：直近で進めた時刻。invalidate は 3D に「1 枚描いて」と頼む関数（3D 側が入れる） */
export const frame = { simTime: 0, skipping: false, invalidate: null as null | (() => void) }

/*
 * 他の作業を重くしない（ADR-0022）：
 *  - 計算と 3D の描き直しは 1 秒に最大 30 回（画面が 120Hz でも 30 回）
 *  - 3D は「頼まれた時だけ描く」。時間が進んだ時・カメラを動かした時だけ
 *  - Chrome から目を離したら（別のアプリ・別のタブ・最小化）時計ごと止める。戻ると続きから
 */
const FRAME_MS = 1000 / 30
let lastWork = 0
/** いま遊んでいる窓が前に出ているか。画面に出す「止まっています」の表示にも使う */
export const focus = { away: false }

function tick(now: number) {
  raf = requestAnimationFrame(tick)
  if (now - lastWork < FRAME_MS - 1) return
  lastWork = now
  const dt = Math.min(0.1, (now - last) / 1000)
  last = now
  const st = useGame.getState()
  const g = st.game
  if (!g) return
  const before = g.time
  const blocked = g.phase !== 'running' || (g.settings.pauseOnCard && g.progress.cardQueue.length > 0) || unseenItems(g).length > 0
  frame.skipping = false
  if (!blocked && st.speed > 0) {
    const rate = config.time.secondsPerRealSecondAt1x * st.speed
    let target = g.time + dt * rate
    if (g.settings.autoSkip && isQuiet(g)) {
      frame.skipping = true
      const mult = nobodyOnShift(g) ? config.time.skipMultiplier : config.time.idleMultiplier
      target = Math.min(g.time + dt * rate * mult, Math.max(target, nextEventT(g)))
    }
    advanceTo(g, Math.floor(target), 4000)
  }
  frame.simTime = g.time
  if (g.time !== before) frame.invalidate?.()
  const day = dayIndex(g.time)
  if (day !== lastDay) {
    if (lastDay !== -1 && g.phase === 'running') {
      autoSave()
    }
    lastDay = day
  }
  if (now - lastUi > 200) {
    lastUi = now
    st.bump()
  }
}

export function startClock() {
  if (raf || focus.away) return
  last = performance.now()
  lastWork = 0
  raf = requestAnimationFrame(tick)
}

/** 窓から離れた・戻った。離れたら時計を止めて保存、戻ったら続きから */
function setAway(away: boolean) {
  if (focus.away === away) return
  focus.away = away
  if (away) {
    autoSave(true)
    stopClock()
  } else {
    startClock()
    frame.invalidate?.()
  }
  useGame.getState().bump()
}

if (typeof window !== 'undefined') {
  window.addEventListener('blur', () => setAway(true))
  window.addEventListener('focus', () => setAway(false))
  window.addEventListener('pageshow', () => setAway(document.visibilityState === 'hidden'))
  document.addEventListener('visibilitychange', () => setAway(document.visibilityState === 'hidden'))
  // 窓の上でマウスを押した・キーを押した＝戻ってきた（focus が来ない時の保険）
  window.addEventListener('pointerdown', () => setAway(false), true)
  window.addEventListener('keydown', () => setAway(false), true)
}

/**
 * コマ送り（止めて中を見る）。速度は 0 のまま、時間だけ進める。
 *  'tx'：次の記録（スキャン 1 回・データ 1 通・トラックの到着…）が出るまで、出来事を 1 つずつ進める
 *  数字：その秒数だけ進める
 *  { order }・{ unit }：その注文・その入荷の山の工程が変わるまで（最大 2 日、入荷は 7 日。事務所の仕事が来たらそこで止まる）
 * 出た記録を光らせ、その記録をした作業員を選んで、ハンディの画面を右に出す。
 */
export function stepSim(mode: 'tx' | number | { order: string } | { unit: Unit } | { worker: string; until: 'step' | 'task' }): number | null {
  const st = useGame.getState()
  const g = st.game
  if (!g || g.phase !== 'running') return null
  if (st.speed !== 0) st.setSpeed(0)
  const lastId = () => g.txlog?.[g.txlog.length - 1]?.id ?? -1
  const before = lastId()
  if (mode === 'tx') {
    const limit = g.time + 7 * 86400
    for (let i = 0; i < 50_000 && g.phase === 'running'; i++) {
      const t = nextEventT(g)
      if (t > limit) break
      advanceTo(g, t, 1)
      if (lastId() !== before) break
    }
  } else if (typeof mode === 'object' && 'worker' in mode) {
    // ハンディの ENT：この人の次の手順まで（F1：今の作業が終わるまで）進めて止める
    const w = g.staff.find((x) => x.id === mode.worker)
    if (!w) return null
    const key = () => (mode.until === 'task' ? `${w.taskId}|${w.state}` : `${w.taskId}|${w.stepIndex}|${w.state}`)
    const from = key()
    const limit = g.time + 86400
    while (g.phase === 'running' && key() === from) {
      const t = nextEventT(g)
      if (t > limit) break
      advanceTo(g, t, 1)
    }
  } else if (typeof mode === 'object') {
    const at = () => {
      if ('unit' in mode) return inPhaseOf(g, mode.unit)
      const o = g.orders.find((x) => x.id === mode.order)
      return o ? phaseOf(o, o.status === 'picking' ? jobsByOrder(g).get(o.id) : undefined) : null
    }
    const from = at()
    const limit = g.time + ('unit' in mode ? 7 : 2) * 86400
    const office = unseenItems(g).length
    while (g.phase === 'running' && at() === from && unseenItems(g).length <= office) {
      const t = nextEventT(g)
      if (t > limit) break
      advanceTo(g, t, 1)
    }
  } else advanceTo(g, g.time + mode)
  frame.simTime = g.time
  frame.invalidate?.()
  const after = lastId()
  const tx = after !== before ? g.txlog?.[g.txlog.length - 1] : undefined
  const own = typeof mode === 'object' && 'worker' in mode ? mode.worker : null
  const w = own ? g.staff.find((x) => x.id === own) : tx ? g.staff.find((x) => x.name === tx.who && x.firedT === null) : undefined
  useGame.setState((s) => ({
    version: s.version + 1,
    slow: s.slow + 1,
    focusTx: tx && (!own || tx.who === w?.name) ? tx.id : s.focusTx,
    selection: w ? { kind: 'worker', id: w.id } : s.selection,
  }))
  return tx ? tx.id : null
}

export function stopClock() {
  cancelAnimationFrame(raf)
  raf = 0
}
