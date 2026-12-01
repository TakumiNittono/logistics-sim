import { useEffect, useState } from 'react'
import { startClock } from './game/clock'
import { advanceTo } from './sim/engine'
import { useGame } from './game/store'
import { GameCanvas } from './render/Scene'
import { Advisor, BottomMenu, Bankrupt, CardModal, ClearScreen, Notifications, Objectives, ShortageModal, Toast, TopBar } from './ui/Hud'
import { Detail } from './ui/Detail'
import { Drawer } from './ui/Panels'
import { Setup, Title } from './ui/Title'

export default function App() {
  const game = useGame((s) => s.game)
  const phase = useGame((s) => s.game?.phase)
  const cleared = useGame((s) => s.game?.progress.cleared)
  const [clearSeen, setClearSeen] = useState(false)
  useEffect(() => {
    startClock()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        const s = useGame.getState()
        if (s.placing) s.setPlacing(null)
        else if (s.panel) s.setPanel(null)
        else s.select(null)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  // テスト・観察用：ブラウザから状態を読めるように。開発中だけ時間を進める道具も出す
  useEffect(() => {
    const w = window as unknown as Record<string, unknown>
    w.__game = () => useGame.getState().game
    if (import.meta.env.DEV) {
      w.__advance = (hours: number) => {
        const g = useGame.getState().game
        if (g) advanceTo(g, g.time + hours * 3600)
        useGame.getState().bump()
      }
    }
  }, [])
  return (
    <div className="relative h-full w-full">
      {!game ? (
        <Title />
      ) : phase === 'setup' ? (
        <Setup />
      ) : (
        <>
          <div className="absolute inset-0">
            <GameCanvas />
          </div>
          <div className="pointer-events-none absolute inset-0">
            <TopBar />
            <Objectives />
            <Advisor />
            <Detail />
            <Notifications />
            <Drawer />
            <BottomMenu />
            <CardModal />
            <ShortageModal />
            <Bankrupt />
            {cleared && !clearSeen && <ClearScreen onClose={() => setClearSeen(true)} />}
          </div>
        </>
      )}
      <Toast />
    </div>
  )
}
