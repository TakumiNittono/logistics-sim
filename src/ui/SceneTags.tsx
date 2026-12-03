/**
 * 止めている時の吹き出し（止めて中を見る）。位置は 3D 側（TagProjector）が計算して tagStore に入れる。
 * 人：名前・今していること・直前に読んだバーコード。トラック：何の車か・何をしているか。
 */
import { doingNow } from '../sim/orderflow'
import { create } from 'zustand'
import { useGame } from '../game/store'
import type { Tx } from '../sim/types'
import { DEVICE, deviceOf, scanWord } from '../sim/trace'

type TagPos = { id: string; kind: 'worker' | 'truck'; x: number; y: number }
export const tagStore = create<{ pos: TagPos[] }>(() => ({ pos: [] }))

export function SceneTags() {
  const pos = tagStore((s) => s.pos)
  const g = useGame((s) => s.game)
  useGame((s) => s.version)
  const focusTx = useGame((s) => s.focusTx)
  const selId = useGame((s) => (s.selection?.kind === 'worker' ? s.selection.id : null))
  const select = useGame((s) => s.select)
  if (!g || pos.length === 0) return null
  const log = g.txlog ?? []
  const lastOf = (name: string): Tx | undefined => {
    for (let i = log.length - 1; i >= 0 && i > log.length - 300; i--) if (log[i].who === name) return log[i]
    return undefined
  }
  return (
    <>
      {pos.map((p) => {
        if (p.kind === 'truck') {
          const t = g.trucks.find((x) => x.id === p.id)
          if (!t) return null
          const ib = t.kind === 'inbound' ? g.inbounds.find((x) => x.id === t.inboundId) : undefined
          const text = t.kind === 'inbound' ? `入荷トラック：${ib?.status === 'arrived' ? '荷下ろし中' : '荷下ろし済'}（${ib?.lines.reduce((a, l) => a + l.cases, 0) ?? 0}箱）` : `集荷：出荷場の荷物を積む（${g.parcels.length}個）`
          return (
            <button key={p.id} onClick={() => select({ kind: 'truck', id: p.id })} style={{ left: p.x, top: p.y }} className="pointer-events-auto absolute z-0 -translate-x-1/2 -translate-y-full whitespace-nowrap rounded-lg bg-slate-900/85 px-2 py-1 text-[10px] font-bold text-white shadow">
              🚚 {text}
            </button>
          )
        }
        const w = g.staff.find((x) => x.id === p.id)
        if (!w) return null
        const last = lastOf(w.name)
        const fresh = last && g.time - last.t < 120
        const hot = !!last && last.id === focusTx
        return (
          <button
            key={p.id}
            onClick={() => select({ kind: 'worker', id: p.id })}
            style={{ left: p.x, top: p.y }}
            className={`pointer-events-auto absolute z-0 max-w-[190px] -translate-x-1/2 -translate-y-full rounded-lg px-2 py-1 text-left text-[10px] leading-tight shadow ${hot ? 'bg-amber-300 text-amber-950 ring-2 ring-amber-500' : selId === p.id ? 'bg-sky-600 text-white' : 'bg-white/95 text-slate-800 ring-1 ring-slate-300'}`}
          >
            <b>
              {DEVICE[deviceOf(g, w)].icon} {w.name}
            </b>
            <div className="truncate">{w.state === 'busy' || w.state === 'idle' ? doingNow(g, w) : { idle: '', lunch: '休憩中', away: '移動中', off: '', sales: '外出中', busy: '' }[w.state]}</div>
            {fresh && last && (
              <div className={`truncate font-mono ${last.ok === false ? 'text-rose-600' : hot ? '' : 'text-emerald-700'}`}>
                {scanWord(last)} {last.code ?? last.text.slice(0, 18)}
              </div>
            )}
          </button>
        )
      })}
    </>
  )
}
