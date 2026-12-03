import { useEffect, useState } from 'react'
import { focus, startClock } from './game/clock'
import { advanceTo } from './sim/engine'
import { useGame } from './game/store'
import { GameCanvas } from './render/Scene'
import { Advisor, BottomMenu, Bankrupt, CardModal, ClearScreen, Notifications, Objectives, OfficeModal, ShortageModal, Toast, TopBar } from './ui/Hud'
import { Detail } from './ui/Detail'
import { Drawer } from './ui/Panels'
import { Setup, Title } from './ui/Title'
import { WmsScreen } from './ui/wms/WmsScreen'
import { LiveView } from './ui/Live'
import { RoleView } from './ui/Roles'
import { SceneTags } from './ui/SceneTags'

export default function App() {
  const game = useGame((s) => s.game)
  const phase = useGame((s) => s.game?.phase)
  const cleared = useGame((s) => s.game?.progress.cleared)
  // 止めると「中を見る」画面になる（社長として見ている時）
  const selected = useGame((s) => s.selection !== null)
  const watching = useGame((s) => s.speed === 0 && s.viewer.kind === 'owner' && s.game?.phase === 'running')
  const [clearSeen, setClearSeen] = useState(false)
  useEffect(() => {
    startClock()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        const s = useGame.getState()
        if (s.screen) s.closeScreen()
        else if (s.placing) s.setPlacing(null)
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
            {watching && <SceneTags />}
            <TopBar />
            {watching ? <LiveView /> : <Objectives />}
            {!(watching && selected) && <Advisor />}
            <Detail />
            {/* 止めている間は、ハンディの画面と重なるので出さない（再開すると直近の分が出る） */}
            {!watching && <Notifications />}
            <Drawer />
            <BottomMenu />
            <CardModal />
            <OfficeModal />
            <ShortageModal />
            <Bankrupt />
            {cleared && !clearSeen && <ClearScreen onClose={() => setClearSeen(true)} />}
            <WmsScreen />
            <RoleView />
          </div>
          <AwayNote />
        </>
      )}
      <Toast />
    </div>
  )
}

/** ほかのアプリを使っている間は止めている（パソコン全体を重くしないため）。戻れば続きから */
function AwayNote() {
  useGame((s) => s.version)
  if (!focus.away) return null
  return (
    <div className="pointer-events-none absolute inset-x-0 top-16 flex justify-center">
      <div className="rounded-full bg-slate-800/85 px-4 py-1.5 text-sm text-white shadow">一時停止中：ほかのアプリを使っている間は止まります（クリックで再開）</div>
    </div>
  )
}
