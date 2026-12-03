/**
 * WMS「入庫指示（ロケーション指示）NYK020」（ADR-0059）。
 * 事務所が、届く商品をどの棚に入れるかを決めて、作業員のハンディに出す。
 * 決めなければ WMS の提案のまま（設定「事務所が指示する」の時は、事務員が 30 分（冷凍・冷蔵は 10 分）で代わりに出す）。
 */
import { useState } from 'react'
import { asnNo, locCode } from '../../sim/codes'
import { candidates, dateOf, planRows, suggest, zoneError, zoneName, zoneOk, type PlanRow } from '../../sim/cold'
import { config } from '../../sim/config'
import { dayIndex, fmtTime } from '../../sim/calendar'
import type { GameState, Zone } from '../../sim/types'
import { useGame } from '../../game/store'
import { Table } from './Grid'
import { Cond } from './Screens2'

export function ZoneBadge({ z }: { z?: Zone }) {
  if (!z) return <span className="rounded bg-slate-100 px-1 text-[10px] text-slate-500">常温</span>
  return <span className={`rounded px-1 text-[10px] font-bold text-white ${z === 'frozen' ? 'bg-indigo-600' : 'bg-sky-500'}`}>{z === 'frozen' ? '❄ 冷凍' : '冷蔵'}</span>
}

const BY = { you: '自分（事務所）', clerk: '事務員', wms: 'WMS の提案' }

export function PutPlan({ g, sel }: { g: GameState; sel?: string }) {
  const command = useGame((s) => s.command)
  const say = useGame((s) => s.say)
  const [only, setOnly] = useState<'all' | 'cold' | 'wait'>('all')
  // 冷凍・冷蔵（急ぎ）→ 指示待ち → 届いた順
  const rank = (r: PlanRow) => (g.skus[r.skuId].temp ? 0 : 2) + (r.state === '空き棚なし' || (r.state === '指示待ち' && !r.plan.length) ? 0 : 1)
  const rows = planRows(g)
    .filter((r) => (only === 'cold' ? !!g.skus[r.skuId].temp : only === 'wait' ? !r.plan.length && (r.state === '指示待ち' || r.state === '空き棚なし') : true))
    .sort((a, b) => rank(a) - rank(b) || a.ib.arriveT - b.ib.arriveT)
  const [cur, setCur] = useState<string | null>(sel ?? null)
  const row = rows.find((r) => `${r.ib.id}|${r.skuId}` === cur) ?? null
  const mode = g.settings.putawayPlan ?? 'wms'
  if (g.company.wms !== 'active') return <p className="rounded bg-amber-50 p-3 text-sm text-amber-900">入庫指示は WMS が稼働してから使えます。紙の時代は、作業員が空いている棚を自分で探して入れ、在庫表に書きます。</p>
  const setMode = (m: 'wms' | 'office') => {
    const r = command({ type: 'putawayMode', mode: m })
    if (r.ok) say(m === 'office' ? '事務所が指示するまで、棚入れは始めません（指示がなければ事務員が代わりに出します）' : 'WMS が棚を自動で決めます')
  }
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-3 border border-slate-400 bg-[#f7f9fc] px-3 py-1.5 text-xs">
        <b className="text-[11px] text-slate-500">棚の決め方</b>
        <label className="flex cursor-pointer items-center gap-1">
          <input type="radio" checked={mode === 'wms'} onChange={() => setMode('wms')} />
          WMS が自動で決める（作業員が台車に積んだ時に、ハンディに出る）
        </label>
        <label className="flex cursor-pointer items-center gap-1">
          <input type="radio" checked={mode === 'office'} onChange={() => setMode('office')} />
          事務所が指示する（指示が出るまで棚入れしない）
        </label>
        <span className="ml-auto text-slate-500">{mode === 'office' ? `指示待ち ${rows.filter((r) => r.state === '指示待ち' && !r.plan.length).length} 件・` : ''}全 {rows.length} 行</span>
      </div>
      <Full g={g} rows={rows} />
      <p className="text-[11px] leading-relaxed text-slate-500">
        流れ：① 事務所が入荷予定（ASN）を見て棚を決める（届く前でもよい）→ ② 作業員が検品（品温・期限・破損）→ ③ ハンディに「指示ロケ」が出る → ④ その棚へ運び、棚番を読んで「ここに置いた」と確定。指示の棚が埋まっていたら、その場で置き場を変えて実際の棚を登録します。
        {mode === 'office' && ` 指示がないまま ${30} 分（冷凍・冷蔵は 10 分）たつと、事務員が WMS の提案のまま出します。`}
      </p>
      <div className="grid grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] gap-3">
        <div>
          <Cond count={`${rows.length} 行`}>
            <span>状態：棚入れが終わっていない入荷</span>
            {(['all', 'cold', 'wait'] as const).map((k) => (
              <label key={k} className="flex cursor-pointer items-center gap-1">
                <input type="radio" checked={only === k} onChange={() => setOnly(k)} />
                {{ all: 'すべて', cold: '冷凍・冷蔵だけ', wait: '未指示だけ' }[k]}
              </label>
            ))}
          </Cond>
          <Table
            head={['入荷予定No', '荷主', '商品', '温度', '数', '期限', '状態', '指示ロケ', '指示']}
            active={row ? rows.indexOf(row) : undefined}
            onRow={(i) => setCur(`${rows[i].ib.id}|${rows[i].skuId}`)}
            rows={rows.map((r) => {
              const sku = g.skus[r.skuId]
              const c = g.customers.find((x) => x.id === r.ib.customerId)
              return [
                <span className="font-mono">{asnNo(r.ib.id)}</span>,
                <span className="block max-w-[7em] truncate">{c?.name ?? ''}</span>,
                sku.name,
                <ZoneBadge z={sku.temp} />,
                `${r.cases}箱・${r.qty}個`,
                r.exp === undefined ? '—' : r.exp2 !== undefined ? `${dateOf(r.exp)}・${dateOf(r.exp2)}` : dateOf(r.exp),
                <StateCell g={g} r={r} />,
                r.plan.length ? <span className="font-mono">{r.plan.slice(0, 2).map((id) => locCode(g, g.slots[id])).join('・')}{r.plan.length > 2 ? ` 他${r.plan.length - 2}` : ''}</span> : <span className="text-slate-400">{mode === 'office' ? '未指示' : '（WMS）'}</span>,
                r.by ? BY[r.by].replace('（事務所）', '') : '',
              ]
            })}
          />
          {rows.length === 0 && <p className="mt-2 text-xs text-slate-500">棚入れを待っている入荷はありません。荷主から入荷予定が届くと、ここに出ます。</p>}
        </div>
        <div>{row ? <Detail g={g} r={row} key={`${row.ib.id}|${row.skuId}`} /> : <p className="rounded border border-dashed border-slate-300 p-4 text-xs text-slate-500">左の一覧で行を選ぶと、置ける棚の候補と WMS の提案が出ます。</p>}</div>
      </div>
    </div>
  )
}

/** 空き棚がない温度帯があれば、いちばん上に理由と打つ手を出す */
function Full({ g, rows }: { g: GameState; rows: PlanRow[] }) {
  const stuck = rows.filter((r) => r.state === '空き棚なし')
  if (stuck.length === 0) return null
  const zones = [...new Set(stuck.map((r) => zoneName(g.skus[r.skuId].temp)))]
  return (
    <div className="rounded border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-800">
      <b>{zones.join('・')}の空き棚がありません。</b> {stuck.length} 行の商品は、棚に入れられず入荷場で待っています（このままだと出荷もできません）。
      <br />
      打つ手：建設・設備で{zones.includes('常温') ? 'ラックを足す／倉庫を借り増す／奥に増築する' : '冷凍冷蔵庫をもう 1 つ建てる'}。または、動かない在庫を荷主に引き取ってもらう。
    </div>
  )
}

/** 届く時刻。今日でなければ日付も */
const when = (g: GameState, t: number) => `${dayIndex(t) !== dayIndex(g.time) ? `${dateOf(dayIndex(t))} ` : ''}${fmtTime(t)}`

function StateCell({ g, r }: { g: GameState; r: PlanRow }) {
  const wmsMode = g.settings.putawayPlan !== 'office'
  const label = r.state === '指示待ち' && wmsMode ? '棚入れ待ち' : r.state
  const tone = r.state === '空き棚なし' ? 'text-rose-600 font-bold' : r.state === '指示待ち' && !wmsMode ? 'text-amber-700 font-bold' : r.state === '到着前' ? 'text-slate-500' : 'text-sky-800'
  return (
    <span className={tone}>
      {label}
      {r.state === '到着前' && <span className="text-[10px] text-slate-400">（{when(g, r.ib.arriveT)}）</span>}
      {g.skus[r.skuId].temp && r.state !== '到着前' && <span className="ml-1 text-[10px] text-indigo-600">急ぎ</span>}
    </span>
  )
}

function Detail({ g, r }: { g: GameState; r: PlanRow }) {
  const command = useGame((s) => s.command)
  const say = useGame((s) => s.say)
  const sku = g.skus[r.skuId]
  const cands = candidates(g, r.skuId, r.exp)
  const wmsPick = suggest(g, r.skuId, r.qty, r.exp)
  const [chosen, setChosen] = useState<string[]>(r.plan.length ? r.plan : [])
  const [err, setErr] = useState('')
  const room = chosen.reduce((a, id) => a + (cands.find((c) => c.slot.id === id)?.room ?? Math.max(0, sku.unitsPerSlot - g.slots[id].actual - g.slots[id].incoming)), 0)
  const send = (ids: string[]) => {
    const res = command({ type: 'planPutaway', inboundId: r.ib.id, skuId: r.skuId, slotIds: ids })
    if (res.ok) {
      setChosen(ids)
      setErr('')
      say(ids.length ? `入庫指示を出しました：${ids.map((id) => locCode(g, g.slots[id])).join('・')}（作業員のハンディに出ます）` : '入庫指示を取り消しました（WMS が決めます）')
    } else setErr(res.msg ?? '')
  }
  const toggle = (id: string, block?: string) => {
    if (block) {
      setErr(block)
      return
    }
    setErr('')
    setChosen(chosen.includes(id) ? chosen.filter((x) => x !== id) : [...chosen, id])
  }
  const T = sku.temp ? config.temp[sku.temp] : null
  return (
    <div className="space-y-2 rounded border border-slate-400 bg-white p-2 text-xs">
      <div className="flex items-center gap-2 border-b border-slate-200 pb-1">
        <b className="text-sm">{sku.name}</b>
        <ZoneBadge z={sku.temp} />
        <span className="text-slate-500">
          {asnNo(r.ib.id)}・{r.cases}箱・{r.qty}個（1 区画に {sku.unitsPerSlot}個）
        </span>
      </div>
      {T && (
        <div className="rounded bg-indigo-50 px-2 py-1 text-[11px] text-indigo-900">
          {zoneName(sku.temp)}品：{T.label}の棚だけ。荷下ろしから {T.outMin} 分以内に庫内へ。検品で品温を測り、{sku.expInCode === false ? '期限は箱の印字を見て手で入力' : '期限はバーコード（GS1-128 の (17)）から読む'}。
        </div>
      )}
      {!cands.some((c) => !c.block) && (
        <div className="rounded bg-rose-50 px-2 py-1 text-[11px] text-rose-800">
          {zoneName(sku.temp)}の棚に空きがありません。この商品は入荷場で待ちます（下は温度帯が違うので入れられない棚です）。
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-slate-500">WMS の提案：</span>
        {wmsPick.map((id) => (
          <span key={id} className="rounded bg-slate-100 px-1 font-mono">
            {locCode(g, g.slots[id])}
          </span>
        ))}
        <button className="rounded border border-slate-400 bg-gradient-to-b from-white to-slate-200 px-2 py-0.5" onClick={() => setChosen(wmsPick)}>
          提案を選ぶ
        </button>
      </div>
      <table className="num w-full text-[11px]">
        <thead>
          <tr className="border-b border-slate-300 text-left text-slate-500">
            <th />
            <th>棚</th>
            <th>温度帯</th>
            <th>今の中身</th>
            <th className="text-right">空き</th>
            <th className="text-right">入口から</th>
            <th>注意</th>
          </tr>
        </thead>
        <tbody>
          {cands.map((c) => {
            const on = chosen.includes(c.slot.id)
            const bad = !zoneOk(sku, c.slot)
            return (
              <tr key={c.slot.id} onClick={() => toggle(c.slot.id, c.block)} className={`cursor-pointer border-b border-slate-100 ${on ? 'bg-sky-100' : bad ? 'bg-slate-50 text-slate-400' : 'hover:bg-sky-50'}`}>
                <td>{c.block ? '🚫' : on ? '☑' : '☐'}</td>
                <td className="font-mono font-bold">{locCode(g, c.slot)}</td>
                <td>
                  <ZoneBadge z={c.slot.zone} />
                </td>
                <td className="max-w-[9em] truncate">{c.same ? `${sku.name} ${c.slot.actual}個${c.slot.exp != null ? `（期限 ${dateOf(c.slot.exp)}）` : ''}` : '空き'}</td>
                <td className="text-right">{c.room}個</td>
                <td className="text-right">{c.dist}m</td>
                <td className={`pl-2 ${c.block ? 'text-rose-600' : 'text-amber-700'}`}>{c.block ? (bad ? '温度帯が違う' : c.block) : c.warn ?? (c.same ? '同じ商品に足す（補充）' : '')}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
      {err && <div className="rounded bg-rose-600 px-2 py-1 font-mono text-[11px] text-white">{err.startsWith('E-') ? err : zoneError(sku, g.slots[chosen[0]] ?? cands[0].slot)}</div>}
      <div className="flex items-center gap-2">
        <span className={room >= r.qty ? 'text-emerald-700' : 'text-amber-700'}>
          選んだ棚に入る数：{room} / {r.qty}個{room < r.qty && chosen.length > 0 ? '（入らない分は、WMS が空き棚へ回す）' : ''}
        </span>
        <button disabled={chosen.length === 0} onClick={() => send(chosen)} className="ml-auto rounded bg-[#1f3a5f] px-3 py-1 font-bold text-white disabled:opacity-40">
          指示を出す（F12）
        </button>
        {r.plan.length > 0 && (
          <button onClick={() => send([])} className="rounded border border-slate-400 px-2 py-1">
            取り消す
          </button>
        )}
      </div>
      <div className="flex gap-3 rounded bg-slate-800 p-2 font-mono text-[11px] text-slate-100">
        <div className="text-slate-400">作業員の
          <br />
          ハンディ
        </div>
        <div>
          <div>■ 棚入れ　{sku.name}</div>
          <div>
            指示ロケ：<b className="text-amber-300">{(chosen.length ? chosen : wmsPick).map((id) => locCode(g, g.slots[id])).join('・') || '—'}</b>
            {chosen.length ? '（事務所の指示）' : '（WMS の提案）'}
          </div>
          <div>→ 棚へ移動 → 棚番をスキャン → 商品をスキャン → 確定</div>
        </div>
      </div>
    </div>
  )
}
