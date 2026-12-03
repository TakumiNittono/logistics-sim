/**
 * 1 件の注文の「今どこ・なぜ・次は」（ADR-0056）。受注一覧・出荷追跡・止めて中を見る、の 3 か所で使う。
 */
import { fmtDate, fmtTime } from '../sim/calendar'
import { orderNo } from '../sim/codes'
import { FLOW, PHASE, STUCK, jobsByOrder, outSteps, phaseOf, shortages, whyHere } from '../sim/orderflow'
import { SYS } from '../sim/trace'
import type { GameState, Order } from '../sim/types'

/** office：事務所の WMS で分かる範囲だけで見る（紙のリストの人の細かい工程は見えない） */
export function OrderFlow({ g, o, office = false }: { g: GameState; o: Order; office?: boolean }) {
  const job = jobsByOrder(g).get(o.id)
  const p = phaseOf(o, job, office)
  const why = whyHere(g, o, p, job)
  // 欠品は「引当」で、送り状エラーは「梱包済」で、流れから外れている
  const at = FLOW.indexOf(p === 'backorder' ? 'waiting' : p === 'hold' ? 'carry' : p === 'stop' ? 'table' : p)
  const bad = STUCK.includes(p)
  const w = job?.w
  const blind = office && o.status === 'picking' && !!w && !w.scanner
  const steps = w && !blind ? w.steps.slice(w.stepIndex, w.stepIndex + 9) : []
  const rest = w ? w.steps.length - w.stepIndex - steps.length : 0
  let t = w?.stepEndT ?? 0
  const data = (g.txlog ?? []).filter((x) => x.ref === o.id).slice(-8)
  const out = outSteps(g, o, p, job)
  return (
    <div className="space-y-2 text-xs">
      <div className="flex gap-0.5">
        {FLOW.map((k, i) => (
          <div
            key={k}
            title={PHASE[k].hint}
            className={`min-w-0 flex-1 rounded px-0.5 py-1 text-center text-[9px] leading-tight ${i < at ? 'bg-emerald-100 text-emerald-800' : i > at ? 'bg-slate-100 text-slate-400' : bad ? 'bg-rose-600 font-bold text-white' : 'bg-sky-600 font-bold text-white'}`}
          >
            <div className="text-sm leading-none">{i < at ? '✔' : PHASE[i === at ? p : k].icon}</div>
            {i === at && bad ? PHASE[p].short : PHASE[k].short}
          </div>
        ))}
      </div>
      <div className={`rounded border-l-4 p-2 ${bad ? 'border-rose-500 bg-rose-50' : 'border-sky-500 bg-sky-50'}`}>
        <div>
          <b>今：{PHASE[p].label}</b>
          <span className="ml-1 text-slate-500">{PHASE[p].hint}</span>
        </div>
        {blind ? (
          <div className="mt-1">
            <b>なぜ：</b>
            {w.name} は紙のリストで作業中。ハンディがないので、どこまで進んだか事務所の WMS には見えません。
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
      {(p === 'waiting' || p === 'backorder') && (
        <table className="num w-full bg-white text-[11px] ring-1 ring-slate-200 [&_td]:px-1.5 [&_td]:py-0.5 [&_th]:px-1.5">
          <thead className="text-left text-slate-500">
            <tr>
              <th>商品</th>
              <th>必要</th>
              <th title="帳簿の在庫 − ほかの注文に引当済み">使える在庫</th>
              <th>棚入れ待ち</th>
              <th>次の入荷</th>
            </tr>
          </thead>
          <tbody>
            {shortages(g, o).map((x) => (
              <tr key={x.skuId} className="border-t border-slate-100">
                <td>{x.name}</td>
                <td>{x.need}</td>
                <td className={x.free < x.need ? 'font-bold text-rose-600' : 'text-emerald-700'}>{x.free}</td>
                <td>{x.staging}</td>
                <td>{x.next ? `${fmtDate(x.next.t)} ${x.next.qty}個` : 'なし'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {out.length > 0 && !blind && (
        <div className="rounded bg-white p-2 ring-1 ring-slate-200">
          <b>梱包 → 出荷の手順</b>
          <ol className="mt-1 space-y-0.5">
            {out.map((x, i) => (
              <li key={i} className={`rounded px-1 ${x.state === 'now' ? (x.bad ? 'bg-rose-100 font-bold text-rose-700' : 'bg-amber-100 font-bold') : x.state === 'done' ? 'text-emerald-700' : 'text-slate-400'}`}>
                {x.state === 'done' ? '✔' : x.state === 'now' ? '▶' : '・'} {x.label}
              </li>
            ))}
          </ol>
        </div>
      )}
      {steps.length > 0 && (
        <div className="rounded bg-white p-2 ring-1 ring-slate-200">
          <b>{w!.name} のこの先の手順</b>
          {(job!.task.orderIds?.length ?? 0) > 1 && <span className="ml-1 text-slate-500">（{job!.task.orderIds!.length} 件まとめて。青＝この注文の分）</span>}
          <ol className="mt-1 space-y-0.5">
            {steps.map((st, i) => {
              if (i > 0) t += st.dur
              return (
                <li key={i} className={`flex gap-2 rounded px-1 ${i === 0 ? 'bg-amber-100 font-bold' : st.orderId === o.id ? 'bg-sky-50 text-sky-800' : 'text-slate-600'}`}>
                  <span className="num w-24 shrink-0 whitespace-nowrap text-slate-400">{i === 0 ? '▶ 今' : ''} 〜{fmtTime(t)}</span>
                  <span>{st.label}</span>
                </li>
              )
            })}
          </ol>
          {rest > 0 && <div className="text-[10px] text-slate-400">このあと {rest} 手順</div>}
        </div>
      )}
      <div className="rounded bg-white p-2 ring-1 ring-slate-200">
        <b>データの動き</b>
        <span className="ml-1 text-slate-500">（どのシステムから、どの表がどう変わったか）</span>
        {data.length === 0 && <div className="text-slate-400">最近の記録には残っていません（古い記録から消えます）</div>}
        {data.map((x) => (
          <div key={x.id} className="mt-1 border-t border-slate-100 pt-1">
            <span className="num text-slate-400">{fmtDate(x.t)} {fmtTime(x.t)}</span> {SYS[x.from].icon}→{SYS[x.to].icon} {x.text}
            {x.table && (
              <div className="text-[11px] text-slate-500">
                {x.table}：{x.before ?? '（なし）'} → <b className="text-slate-800">{x.after}</b>
              </div>
            )}
          </div>
        ))}
      </div>
      <div className="text-[10px] text-slate-400">{orderNo(o.id)}・締め {fmtDate(o.dueDay * 86400)}</div>
    </div>
  )
}
