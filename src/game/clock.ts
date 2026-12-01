/**
 * 時計：requestAnimationFrame ごとに「実時間の経過 × 速度」だけシミュレーションを進める。
 * 速度の違いは advanceTo の呼び方の違いだけなので、結果は速度に左右されない（ADR-0002）。
 */
import { config } from '../sim/config'
import { advanceTo, isQuiet, nextEventT, nobodyOnShift } from '../sim/engine'
import { dayIndex } from '../sim/calendar'
import { saveTo, useGame } from './store'

let raf = 0
let autoFailed = false

/** 自動保存。遊びは止めず、失敗した時だけ 1 回知らせる */
function autoSave() {
  const st = useGame.getState()
  const g = st.game
  if (!g || g.phase !== 'running') return
  saveTo('auto', g).then(
    () => {
      autoFailed = false
    },
    (e: Error) => {
      if (!autoFailed) st.say(`自動保存に失敗：${e.message}`, false)
      autoFailed = true
    },
  )
}

// タブを切り替えた・閉じかけた時も自動保存しておく
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') autoSave()
  })
}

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
/** 3D が補間に使う：直近で進めた時刻 */
export const frame = { simTime: 0, skipping: false }

function tick(now: number) {
  raf = requestAnimationFrame(tick)
  const dt = Math.min(0.1, (now - last) / 1000)
  last = now
  const st = useGame.getState()
  const g = st.game
  if (!g) return
  const blocked = g.phase !== 'running' || (g.settings.pauseOnCard && g.progress.cardQueue.length > 0)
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
  if (raf) return
  last = performance.now()
  raf = requestAnimationFrame(tick)
}

export function stopClock() {
  cancelAnimationFrame(raf)
  raf = 0
}
