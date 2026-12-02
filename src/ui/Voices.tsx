/** 現場の声（docs/08 §10）。記録から出た困りごと・原因・打てる手・解決したか */
import { fmtDate } from '../sim/calendar'
import { useGame } from '../game/store'
import { Btn } from './common'

const fmtV = (key: string, v: number) =>
  ['idle', 'walk', 'search', 'table', 'late', 'full'].includes(key) ? `${v < 0.1 ? (v * 100).toFixed(1) : Math.round(v * 100)}%` : key === 'overtime' ? `${v.toFixed(1)}h` : String(Math.round(v))

export function Voices() {
  const g = useGame((s) => s.game)!
  const command = useGame((s) => s.command)
  const openScreen = useGame((s) => s.openScreen)
  const all = [...(g.voices ?? [])].reverse()
  const open = all.filter((v) => v.status === 'open')
  const done = all.filter((v) => v.status === 'resolved').slice(0, 6)
  return (
    <div className="mb-5 rounded-2xl bg-white p-4 ring-1 ring-slate-200">
      <div className="mb-2 flex items-baseline justify-between">
        <b>💬 現場の声</b>
        <span className="text-xs text-slate-500">毎週月曜の朝、先週の記録から「足りない物・時間がかかっている事」と打てる手を出します。数字が目安まで良くなった週に「解決」します</span>
      </div>
      {open.length === 0 && <p className="text-sm text-slate-400">今は困りごとの声はありません。</p>}
      <div className="grid grid-cols-2 gap-3">
        {open.map((v) => (
          <div key={v.id} className={`rounded-xl p-3 ring-1 ${(v.weeks ?? 0) >= 2 ? 'bg-rose-50 ring-rose-200' : 'bg-amber-50 ring-amber-200'}`}>
            <div className="text-sm">
              <b>{v.who}</b>「{v.text}」
            </div>
            <div className="mt-1 text-xs text-slate-600">
              {v.cause}（今週 {fmtV(v.key, v.now)}／解決の目安 {fmtV(v.key, v.off)} 以下）{(v.weeks ?? 0) >= 2 && <b className="ml-1 text-rose-600">{v.weeks}週放置・やる気が下がっています</b>}
            </div>
            <div className="mt-1 text-xs font-bold text-emerald-700">改善策</div>
            <ul className="list-disc pl-4 text-xs text-slate-700">
              {v.hints.map((h) => (
                <li key={h}>{h}</li>
              ))}
            </ul>
            <div className="mt-2 flex gap-2">
              <Btn small kind="ghost" onClick={() => openScreen('time')}>
                ⏱️ 時間分析で確かめる
              </Btn>
              {!v.heard && (
                <Btn small kind="ghost" onClick={() => command({ type: 'hearVoice', id: v.id })}>
                  話を聞く（やる気 +3・この声で下がる分が半分に）
                </Btn>
              )}
            </div>
          </div>
        ))}
      </div>
      {done.length > 0 && (
        <div className="mt-3 text-xs text-slate-500">
          最近の解決・出来事：
          {done.map((v) => (
            <span key={v.id} className="ml-2">
              {v.key === 'quit' ? '😢' : '✅'} {fmtDate(v.resolvedT ?? v.t)} {v.who}「{v.text.slice(0, 18)}…」
            </span>
          ))}
        </div>
      )}
    </div>
  )
}
