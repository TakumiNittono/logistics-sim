/** 時間分析（docs/08 §8「時間」）：作業の時間がどこに使われ、荷物がどこで待たされているか */
import type { GameState, Kpi } from '../../sim/types'
import { fmtGap } from './WmsScreen'

const PARTS: { k: keyof Kpi['workSec'] | 'wait'; label: string; color: string; hint: string }[] = [
  { k: 'walk', label: '歩く', color: '#0ea5e9', hint: '売れ筋が遠い・順路がバラバラ → ABC 配置・順路最適化・ロボット' },
  { k: 'search', label: '探す', color: '#f97316', hint: 'どこに何があるか分からない → 棚番ラベル・WMS（ロケーション管理）' },
  { k: 'pick', label: '取る', color: '#22c55e', hint: '1 個ずつ取っている → まとめ取り・ケースで取る' },
  { k: 'pack', label: '梱包・検品', color: '#a855f7', hint: '詰める・確かめる・送り状 → 出荷検品・送り状連携・自動梱包' },
  { k: 'inspect', label: '入荷検品', color: '#6366f1', hint: '目で数えている → 入荷検品（バーコード）' },
  { k: 'putaway', label: '棚入れ', color: '#14b8a6', hint: '運ぶ量が少ない → 台車・ロケーション指示' },
  { k: 'other', label: 'その他（棚卸・ラベル・移動）', color: '#94a3b8', hint: '一斉棚卸で止まる → 循環棚卸' },
  { k: 'wait', label: '待つ', color: '#ef4444', hint: '梱包台が空かない → 梱包台を増やす・時間をずらす' },
]

function bars(k: Kpi) {
  const v = PARTS.map((p) => ({ ...p, sec: p.k === 'wait' ? (k.waitSec ?? 0) : k.workSec[p.k] }))
  const total = v.reduce((a, x) => a + x.sec, 0)
  return { v, total }
}

export function TimeView({ g }: { g: GameState }) {
  const cur = bars(g.kpi)
  const last = g.months[g.months.length - 1]
  const prev = last ? bars(last.kpi) : null
  const recs = (g.shipped ?? []).slice(-200)
  const gaps: Record<string, number[]> = { '注文 → 引当': [], '引当 → 梱包': [], '梱包 → 集荷': [] }
  for (const r of recs) {
    const t = (k: string) => r.trail.find((x) => x.kind === k)?.t
    const o = t('order'), a = t('alloc'), p = t('pack'), s = t('ship')
    if (o != null && a != null) gaps['注文 → 引当'].push(a - o)
    if (a != null && p != null) gaps['引当 → 梱包'].push(p - a)
    if (p != null && s != null) gaps['梱包 → 集荷'].push(s - p)
  }
  const per = g.kpi.ordersShipped ? (g.kpi.workSec.walk + g.kpi.workSec.search + g.kpi.workSec.pick + g.kpi.workSec.pack) / g.kpi.ordersShipped : 0
  return (
    <div className="space-y-4">
      <div className="rounded-lg bg-white p-4 ring-1 ring-slate-300">
        <div className="flex items-baseline justify-between">
          <b>今月の作業時間の内わけ</b>
          <span className="text-xs text-slate-500">合計 {(cur.total / 3600).toFixed(1)} 時間・1 件の出荷に {Math.round(per / 60 * 10) / 10} 分</span>
        </div>
        <Stack v={cur.v} total={cur.total} />
        {prev && (
          <>
            <div className="mt-3 text-xs text-slate-500">先月（{last!.month}）</div>
            <Stack v={prev.v} total={prev.total} />
          </>
        )}
        <table className="mt-3 w-full text-xs">
          <tbody>
            {cur.v
              .filter((x) => x.sec > 0)
              .sort((a, b) => b.sec - a.sec)
              .map((x) => (
                <tr key={x.k} className="border-t border-slate-100">
                  <td className="py-1">
                    <span className="mr-1 inline-block h-2.5 w-2.5 rounded-sm" style={{ background: x.color }} />
                    {x.label}
                  </td>
                  <td className="num text-right">{(x.sec / 3600).toFixed(1)}時間</td>
                  <td className="num w-14 text-right font-bold">{cur.total ? Math.round((x.sec / cur.total) * 100) : 0}%</td>
                  <td className="pl-4 text-slate-500">{x.hint}</td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>
      <div className="rounded-lg bg-white p-4 ring-1 ring-slate-300">
        <b>荷物が待たされている時間（最近の出荷 {recs.length} 件の平均）</b>
        <div className="mt-2 grid grid-cols-3 gap-3">
          {Object.entries(gaps).map(([k, xs]) => (
            <div key={k} className="rounded bg-slate-50 p-2 text-center">
              <div className="text-xs text-slate-500">{k}</div>
              <div className="num text-xl font-black">{xs.length ? fmtGap(Math.round(xs.reduce((a, b) => a + b, 0) / xs.length)) : '−'}</div>
            </div>
          ))}
        </div>
        <p className="mt-2 text-[11px] text-slate-500">「注文 → 引当」が長い＝人が足りない・作業が詰まっている。「梱包 → 集荷」は集荷の時刻待ち（17 時）なので、午前に梱包が終わっていれば長くなるのは普通です。</p>
      </div>
    </div>
  )
}

function Stack({ v, total }: { v: { k: string; label: string; color: string; sec: number }[]; total: number }) {
  return (
    <div className="mt-2 flex h-6 overflow-hidden rounded">
      {v.map((x) =>
        x.sec > 0 ? <div key={x.k} title={`${x.label} ${Math.round((x.sec / total) * 100)}%`} style={{ width: `${(x.sec / total) * 100}%`, background: x.color }} /> : null,
      )}
      {total === 0 && <div className="w-full bg-slate-100 text-center text-[11px] leading-6 text-slate-400">まだ作業がありません</div>}
    </div>
  )
}
