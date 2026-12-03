/**
 * WMS「荷主別の採算 SEI010」（ADR-0060）。締めた月ごとに、荷主ごとの 売上・かかった費用・もうけ を 1 行で。
 * 行を押すと、その月に請求した内訳（何を何回 × 単価）が出る。
 */
import { useState } from 'react'
import { clientProfit, KIND_LABEL } from '../../sim/billing'
import type { GameState, WorkRecord } from '../../sim/types'
import { Table } from './Grid'

const yen = (n: number) => `${n.toLocaleString()}円`
const UNIT: Record<WorkRecord['kind'], string> = { base: 'か月', inbound: '個', storage: '区画×日', pickpack: '件', returns: '件' }

export function Profit({ g }: { g: GameState }) {
  const months = g.months.filter((m) => m.clients).map((m) => m.month).reverse()
  const [month, setMonth] = useState(months[0] ?? '')
  const [cur, setCur] = useState<string | null>(null)
  if (months.length === 0)
    return <p className="p-4 text-sm text-slate-500">まだ締めた月がありません。月末に、その月の請求と作業時間から荷主ごとの もうけ を出します。</p>
  const r = clientProfit(g, month)
  if (!r) return null
  const sel = r.rows.find((x) => x.customerId === cur)
  const detail = sel ? g.months.find((m) => m.month === month)?.clients?.[sel.customerId] : undefined
  const tot = r.rows.reduce((a, x) => a + x.profit, 0)
  return (
    <div className="space-y-3 p-3 text-xs">
      <div className="flex items-center gap-3 rounded border border-slate-300 bg-white px-3 py-2">
        <b>月</b>
        <select className="rounded border px-1" value={month} onChange={(e) => (setMonth(e.target.value), setCur(null))}>
          {months.map((m) => (
            <option key={m} value={m}>{`${m.slice(0, 4)}年${Number(m.slice(5))}月`}</option>
          ))}
        </select>
        <span className="text-slate-500">もうけ ＝ 売上 − 人の費用 − 場所の費用 − 資材（その月の実際の費用を、作業時間・使った棚・出荷件数で分けた目安）</span>
      </div>
      <div className="grid grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] gap-3">
        <div>
          <Table
            head={['荷主', '売上', '人の費用', '場所の費用', '資材', 'もうけ', 'ひとこと']}
            active={sel ? r.rows.indexOf(sel) : undefined}
            onRow={(i) => setCur(r.rows[i].customerId)}
            rows={r.rows.map((x) => [
              x.name,
              yen(x.revenue),
              yen(x.labor),
              yen(x.space),
              yen(x.material),
              <b className={x.profit < 0 ? 'text-rose-600' : 'text-emerald-700'}>{yen(x.profit)}</b>,
              <span className={x.profit < 0 ? 'text-rose-600' : 'text-slate-500'}>{x.why}</span>,
            ])}
          />
          <p className="mt-2 text-slate-600">
            荷主の分の合計 <b>{yen(tot)}</b> − 会社全体の費用（社長の給料・WMS・保険・利息など） {yen(r.common)} ＝ <b>{yen(tot - r.common)}</b>
          </p>
        </div>
        <div className="rounded border border-slate-300 bg-white p-3">
          {!sel || !detail ? (
            <p className="text-slate-500">荷主を押すと、この月に請求した内訳が出ます。</p>
          ) : (
            <>
              <b className="text-sm">{sel.name}：請求の内訳</b>
              <table className="mt-2 w-full">
                <tbody>
                  {(Object.keys(detail.rev) as WorkRecord['kind'][]).map((k) => (
                    <tr key={k} className="border-b border-slate-100">
                      <td className="py-1">{KIND_LABEL[k]}</td>
                      <td className="text-right">{(detail.qty[k] ?? 0).toLocaleString()}{UNIT[k]}</td>
                      <td className="text-right font-mono">{yen(detail.rev[k] ?? 0)}</td>
                    </tr>
                  ))}
                  <tr>
                    <td className="py-1 font-bold">請求の合計</td>
                    <td />
                    <td className="text-right font-mono font-bold">{yen(sel.revenue)}</td>
                  </tr>
                </tbody>
              </table>
              <p className="mt-2 text-slate-600">この荷主の作業時間：{sel.hours} 時間</p>
              <p className={`mt-1 ${sel.profit < 0 ? 'text-rose-600' : 'text-emerald-700'}`}>{sel.why}</p>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
