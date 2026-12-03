/**
 * 入荷した 1 山の「今どこ・誰が・どこに置く・誰が OK」（ADR-0057）。入荷予定・止めて中を見る、の 2 か所で使う。
 */
import { fmtDate, fmtTime } from '../sim/calendar'
import { janOf } from '../sim/codes'
import { IN_FLOW, IN_PHASE, destsOf, inPhaseOf, jobOfUnit, lineChecked, lotsOf, resolveUnit, roles, spotOf, whyIn, type Unit } from '../sim/inboundflow'
import { SYS, wmsOn } from '../sim/trace'
import type { GameState } from '../sim/types'

export function InboundFlow({ g, unit, setUnit, office = false }: { g: GameState; unit: Unit; setUnit: (u: Unit) => void; office?: boolean }) {
  const u = resolveUnit(g, unit)
  const ib = g.inbounds.find((i) => i.id === u.ib)
  const sku = g.skus[u.sku]
  const line = ib?.lines.find((l) => l.skuId === u.sku)
  const lots = lotsOf(g, u.ib, u.sku)
  const lot = lots.find((l) => l.id === u.lot)
  const p = inPhaseOf(g, u, office)
  const at = IN_FLOW.indexOf(p)
  const w = jobOfUnit(g, u)?.w
  const blind = office && !!w && !w.scanner
  const why = whyIn(g, u, p)
  const who = roles(g)
  const dests = blind ? [] : destsOf(g, u)
  const steps = w && !blind ? w.steps.slice(w.stepIndex, w.stepIndex + 7) : []
  let t = w?.stepEndT ?? 0
  const checked = ib && line ? lineChecked(g, ib, line) : 'none'
  const diff = line && checked === 'done' ? (line.inspected ?? 0) - line.declared : 0
  const name = sku?.name ?? ''
  const data = (g.txlog ?? [])
    .filter((x) =>
      x.ref === u.ib
        ? x.kind !== 'inspect' || /^\d+箱/.test(x.text.split(` ${name} `)[1] ?? '') /* 「パーカー」に「パーカー 6」を混ぜない */
        : x.kind === 'putaway' && !!x.ref && g.slots[x.ref]?.skuId === u.sku && !!ib && x.t >= ib.arriveT,
    )
    .slice(-8)
  return (
    <div className="space-y-2 text-xs">
      <div className="flex gap-0.5">
        {IN_FLOW.map((k, i) => (
          <div key={k} title={IN_PHASE[k].hint} className={`min-w-0 flex-1 rounded px-0.5 py-1 text-center text-[9px] leading-tight ${i < at ? 'bg-emerald-100 text-emerald-800' : i > at ? 'bg-slate-100 text-slate-400' : 'bg-sky-600 font-bold text-white'}`}>
            <div className="text-sm leading-none">{i < at ? '✔' : IN_PHASE[k].icon}</div>
            {IN_PHASE[k].short}
          </div>
        ))}
      </div>
      {lots.length > 1 && (
        <div className="flex flex-wrap items-center gap-1 text-[11px]">
          <span className="text-slate-500">残っている山：</span>
          {lots.slice(0, 12).map((l, i) => (
            <button key={l.id} onClick={() => setUnit({ ...u, lot: l.id })} className={`rounded px-1.5 py-0.5 ring-1 ${l.id === u.lot ? 'bg-sky-600 text-white ring-sky-600' : 'bg-white ring-slate-300 hover:ring-sky-400'}`}>
              {i + 1}（{l.cases}箱・{IN_PHASE[inPhaseOf(g, { ...u, lot: l.id }, office)].short}）
            </button>
          ))}
          {lots.length > 12 && <span className="text-slate-400">ほか {lots.length - 12} 山</span>}
        </div>
      )}
      <div className="rounded border-l-4 border-sky-500 bg-sky-50 p-2">
        <div>
          <b>今：{IN_PHASE[p].short}</b>
          <span className="ml-1 text-slate-500">{IN_PHASE[p].hint}</span>
        </div>
        {blind ? (
          <div className="mt-1">
            <b>なぜ：</b>
            {w.name} は紙で作業中。ハンディがないので、どこまで進んだか事務所の WMS には見えません。
          </div>
        ) : (
          <>
            <div className="mt-1">
              <b>なぜ：</b>
              {why.why}
            </div>
            <div className="mt-0.5">
              <b>次は：</b>
              {why.next}
            </div>
          </>
        )}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div className="rounded bg-white p-2 ring-1 ring-slate-200">
          <b>検品</b>
          {line ? (
            <div className="num mt-1 space-y-0.5">
              <div>
                予定 {line.cases}箱・{line.declared}個
              </div>
              <div>数えた数 {line.inspected === undefined ? '−' : `${line.inspected}個`}</div>
              <div className={checked !== 'done' ? 'text-slate-500' : diff === 0 ? 'font-bold text-emerald-700' : 'font-bold text-rose-600'}>
                {checked === 'none' ? 'まだ数えていない' : checked === 'part' ? '途中（残りの山がある）' : diff === 0 ? '予定と一致 → OK' : `差異 ${diff > 0 ? '+' : ''}${diff}個 → 荷主に確認`}
              </div>
            </div>
          ) : (
            <div className="mt-1 text-slate-400">入荷予定の記録がもうありません</div>
          )}
        </div>
        <div className="rounded bg-white p-2 ring-1 ring-slate-200">
          <b>置き場所</b>
          {lot && <div className="mt-1">仮置き：{spotOf(lot)}</div>}
          {dests.slice(0, 4).map((d, i) => (
            <div key={i} className="mt-1">
              {d.fixed ? '決定' : '今決めるなら'}：<b className="font-mono">{d.loc}</b> に {d.qty}個
              <div className="text-[10px] text-slate-500">
                {d.why}（{d.who}）
              </div>
            </div>
          ))}
          {dests.length === 0 && <div className="mt-1 text-slate-400">{p === 'stored' ? '棚入れ済み（下の記録に棚番）' : p === 'sched' || p === 'unload' ? '荷下ろしの後に決まる' : blind ? '紙なので見えない' : '入れられる棚がない'}</div>}
        </div>
      </div>
      <div className="overflow-hidden rounded bg-white ring-1 ring-slate-200">
        <div className="space-y-0.5 p-2">
          <b>誰がやるか（{IN_PHASE[p].short}）</b>
          <div>
            <b className="text-sky-700">{w && !blind ? w.name : who[p].who}</b>：{who[p].does}
          </div>
          <div>
            <b>OK を決める：</b>
            {who[p].ok}
          </div>
          <div className="text-slate-500">
            <b>大きい現場では：</b>
            {who[p].big}
          </div>
        </div>
        <details className="border-t border-slate-100 px-2 py-1">
          <summary className="cursor-pointer text-sky-700">全部の工程の分担を見る（このゲームでは 1 人の作業員が何でもする）</summary>
        <table className="mt-1 w-full text-[11px] [&_td]:px-1.5 [&_td]:py-0.5 [&_td]:align-top [&_th]:px-1.5">
          <thead className="text-left text-slate-500">
            <tr>
              <th>工程</th>
              <th>誰が・何を</th>
              <th>OK を決める</th>
              <th>大きい現場では</th>
            </tr>
          </thead>
          <tbody>
            {IN_FLOW.map((k) => (
              <tr key={k} className={`border-t border-slate-100 ${k === p ? 'bg-amber-100' : ''}`}>
                <td className="whitespace-nowrap">
                  {IN_PHASE[k].icon} {IN_PHASE[k].short}
                </td>
                <td>
                  <b>{k === p && w && !blind ? w.name : who[k].who}</b>：{who[k].does}
                </td>
                <td>{who[k].ok}</td>
                <td className="text-slate-500">{who[k].big}</td>
              </tr>
            ))}
          </tbody>
        </table>
        </details>
      </div>
      {steps.length > 0 && (
        <div className="rounded bg-white p-2 ring-1 ring-slate-200">
          <b>{w!.name} のこの先の手順</b>
          <ol className="mt-1 space-y-0.5">
            {steps.map((st, i) => {
              if (i > 0) t += st.dur
              return (
                <li key={i} className={`flex gap-2 rounded px-1 ${i === 0 ? 'bg-amber-100 font-bold' : 'text-slate-600'}`}>
                  <span className="num w-24 shrink-0 whitespace-nowrap text-slate-400">{i === 0 ? '▶ 今' : ''} 〜{fmtTime(t)}</span>
                  <span>{st.label}</span>
                </li>
              )
            })}
          </ol>
        </div>
      )}
      <div className="rounded bg-white p-2 ring-1 ring-slate-200">
        <b>データの動き</b>
        <span className="ml-1 text-slate-500">（{name}・{sku ? janOf(sku.id) : ''}。誰が記録したかも出ます{wmsOn(g) ? '' : '。紙の帳簿'}）</span>
        {data.length === 0 && <div className="text-slate-400">最近の記録には残っていません（古い記録から消えます）</div>}
        {data.map((x) => (
          <div key={x.id} className="mt-1 border-t border-slate-100 pt-1">
            <span className="num text-slate-400">{fmtDate(x.t)} {fmtTime(x.t)}</span> <b>{x.who}</b> {SYS[x.from].icon}→{SYS[x.to].icon} {x.text}
            {x.table && (
              <div className="text-[11px] text-slate-500">
                {x.table}：{x.before ?? '（なし）'} → <b className="text-slate-800">{x.after}</b>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}
