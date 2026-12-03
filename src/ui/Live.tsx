/**
 * 止めて中を見る（本人の指示 2026-12-02「現場で動いてるものを止めたら中が見える」）。
 * 一時停止すると左に出る。いま倉庫のどこに何があるか（流れ）と、たった今の記録（届いた・ハンディで読んだ…）。
 * コマ送りで、記録 1 件ずつ進めて追える。シミュレーションの結果は変えない（見るだけ・時間を進めるだけ）。
 */
import { useEffect, useState } from 'react'
import { fmtDate, fmtTime } from '../sim/calendar'
import { asnNo, orderNo } from '../sim/codes'
import { SYS, scanWord } from '../sim/trace'
import type { GameState, Tx } from '../sim/types'
import { FLOW, PHASE, STUCK, jobsByOrder, phaseOf, type Phase } from '../sim/orderflow'
import { useGame } from '../game/store'
import { frame, stepSim } from '../game/clock'
import { OrderFlow } from './OrderFlow'
import { InboundFlow } from './InboundFlow'
import { inPhaseOf, jobOfUnit, resolveUnit, type Unit } from '../sim/inboundflow'
import { Badge } from './wms/WmsScreen'

type Item = { key: string; label: string; sub?: string; go: () => void }
type Stage = { id: string; icon: string; name: string; n: number; unit: string; hint: string; items: Item[]; tone?: 'bad' }

const cust = (g: GameState, id: string) => g.customers.find((c) => c.id === id)?.name ?? ''

function stages(g: GameState, act: { order: (id: string) => void; unit: (u: Unit) => void; stock: () => void }): { inb: Stage[]; out: Stage[]; stuck: Stage[] } {
  const today = Math.floor(g.time / 86400)
  const order = (o: GameState['orders'][number], p: Phase): Item => {
    const w = jobs.get(o.id)?.w
    return {
      key: o.id,
      label: `${orderNo(o.id)} ${cust(g, o.customerId)}`,
      sub: p === 'shipped' ? `${fmtTime(o.shippedT!)} 出荷` : w && o.status === 'picking' ? `${w.name}：${w.doing}` : `${fmtTime(o.receivedT)} 受注・${o.lines.reduce((a, l) => a + l.qty, 0)}個`,
      go: () => act.order(o.id),
    }
  }
  const ib = (st: GameState['inbounds'][number]['status']) => g.inbounds.filter((i) => i.status === st)
  const lots = (sts: string[]) => g.staging.filter((l) => !l.ret && sts.includes(l.state))
  const lotItem = (l: GameState['staging'][number]): Item => {
    const w = g.staff.find((x) => x.firedT === null && g.tasks.find((t) => t.id === x.taskId)?.lotId === l.id)
    return {
      key: l.id,
      label: `${g.skus[l.skuId]?.name ?? l.skuId} ${l.cases}箱`,
      sub: w ? `${w.name}：${w.doing}` : `${asnNo(l.inboundId)}・${{ unchecked: '検品待ち', checking: '検品中', checked: '棚入れ待ち', moving: '棚へ運搬中' }[l.state]}`,
      go: () => act.unit({ ib: l.inboundId, sku: l.skuId, lot: l.id }),
    }
  }
  const stored = Object.values(g.slots).reduce((a, s) => a + s.actual, 0)
  const sched = g.inbounds.filter((i) => i.status === 'scheduled').sort((a, b) => a.arriveT - b.arriveT)
  const arrived = ib('arrived')
  const unchecked = lots(['unchecked', 'checking'])
  const checked = lots(['checked', 'moving'])
  const jobs = jobsByOrder(g)
  const by = new Map<Phase, GameState['orders']>()
  for (const o of g.orders) {
    if (o.status === 'shipped' && Math.floor(o.shippedT! / 86400) !== today) continue
    const p = phaseOf(o, jobs.get(o.id))
    const l = by.get(p)
    if (l) l.push(o)
    else by.set(p, [o])
  }
  const stage = (p: Phase): Stage => {
    const l = by.get(p) ?? []
    return { id: p, icon: PHASE[p].icon, name: PHASE[p].short, n: l.length, unit: '件', hint: PHASE[p].hint, items: (p === 'shipped' ? l.slice(-30).reverse() : l).map((o) => order(o, p)), tone: STUCK.includes(p) ? 'bad' : undefined }
  }
  return {
    inb: [
      { id: 'sched', icon: '📋', name: '入荷予定', n: sched.length, unit: '便', hint: '荷主から「いつ・何を・何個送る」というデータ（ASN）が届いている', items: sched.map((i) => ({ key: i.id, label: `${asnNo(i.id)} ${cust(g, i.customerId)}`, sub: `${fmtDate(i.arriveT)} ${fmtTime(i.arriveT)} 着予定・${i.lines.reduce((a, l) => a + l.cases, 0)}箱`, go: () => act.unit({ ib: i.id, sku: i.lines[0].skuId }) })) },
      { id: 'arrived', icon: '🚚', name: '到着・荷下ろし', n: arrived.length, unit: '台', hint: 'トラックが着いて、箱を入荷場に降ろしている', items: arrived.map((i) => ({ key: i.id, label: `${asnNo(i.id)} ${cust(g, i.customerId)}`, sub: `${fmtTime(i.arriveT)} 着`, go: () => act.unit({ ib: i.id, sku: i.lines[0].skuId }) })) },
      { id: 'uncheck', icon: '🔎', name: '検品待ち・検品中', n: unchecked.length, unit: '山', hint: '箱のバーコードを読んで、予定の数と合っているか確かめる', items: unchecked.map(lotItem) },
      { id: 'checked', icon: '🛒', name: '棚入れ待ち・運搬中', n: checked.length, unit: '山', hint: '検品が済んだ箱を台車で棚へ。棚番を読んで「ここに置いた」を記録', items: checked.map(lotItem) },
      { id: 'stored', icon: '🗄️', name: '棚の中（保管）', n: stored, unit: '個', hint: '出荷を待っている在庫', items: [{ key: 'stock', label: 'WMS の在庫照会で見る', go: act.stock }] },
    ],
    out: FLOW.map(stage),
    stuck: STUCK.map(stage),
  }
}

export function LiveView() {
  const g = useGame((s) => s.game)!
  useGame((s) => s.version)
  const setSpeed = useGame((s) => s.setSpeed)
  const select = useGame((s) => s.select)
  const openScreen = useGame((s) => s.openScreen)
  const focusTx = useGame((s) => s.focusTx)
  const setFocusTx = useGame((s) => s.setFocusTx)
  const xray = useGame((s) => s.xray)
  const [open, setOpen] = useState<string | null>(null)
  const [tab, setTab] = useState<'flow' | 'feed'>('flow')
  const [pick, setPick] = useState<string | null>(null)
  const [unit, setUnit] = useState<Unit | null>(null)
  // 止めた直後に 3D を 1 枚描いて、人の頭の上の吹き出しの位置を出す
  useEffect(() => frame.invalidate?.(), [])
  const act = {
    order: (id: string) => setPick(id),
    unit: (u: Unit) => setUnit(u),
    stock: () => openScreen('stock'),
  }
  const { inb, out, stuck } = stages(g, act)
  const picked = pick ? g.orders.find((o) => o.id === pick) : undefined
  const worker = picked ? jobsByOrder(g).get(picked.id)?.w : undefined
  const feed = [...(g.txlog ?? [])].slice(-60).reverse()
  const step = (m: 'tx' | number) => {
    stepSim(m)
    setTab('feed')
  }
  const clickTx = (t: Tx) => {
    setFocusTx(t.id)
    const w = g.staff.find((x) => x.name === t.who && x.firedT === null)
    if (w) select({ kind: 'worker', id: w.id })
    else openScreen('log', String(t.id))
  }
  return (
    <div className="glass pointer-events-auto absolute bottom-24 left-3 top-[84px] z-10 flex w-[430px] flex-col rounded-2xl shadow-lg ring-2 ring-sky-400">
      <div className="rounded-t-2xl bg-sky-600 px-3 py-2 text-white">
        <div className="flex items-center justify-between">
          <b>⏸ 止めて中を見ています</b>
          <span className="num text-sm">
            {fmtDate(g.time)} {fmtTime(g.time)}
          </span>
        </div>
        <div className="mt-1.5 flex flex-wrap gap-1.5 text-xs">
          <button onClick={() => step('tx')} className="rounded-md bg-white px-2 py-1 font-bold text-sky-700 shadow hover:bg-sky-50" title="次にスキャン・データ・到着などの記録が出るところまで進めて止める">
            ▶| 次の記録まで
          </button>
          <button onClick={() => step(60)} className="rounded-md bg-white/20 px-2 py-1 hover:bg-white/30">
            +1分
          </button>
          <button onClick={() => step(600)} className="rounded-md bg-white/20 px-2 py-1 hover:bg-white/30">
            +10分
          </button>
          <button onClick={() => step(3600)} className="rounded-md bg-white/20 px-2 py-1 hover:bg-white/30">
            +1時間
          </button>
          <button onClick={() => setSpeed(1)} className="ml-auto rounded-md bg-emerald-500 px-2 py-1 font-bold hover:bg-emerald-400">
            ▶ 再開（スペース）
          </button>
        </div>
      </div>
      <div className="flex border-b border-slate-200 text-sm">
        {(
          [
            ['flow', '🗺️ いまどこに何がある'],
            ['feed', '📟 たった今の記録'],
          ] as const
        ).map(([k, l]) => (
          <button key={k} onClick={() => setTab(k)} className={`flex-1 py-1.5 ${tab === k ? 'border-b-2 border-sky-600 font-bold text-sky-700' : 'text-slate-500'}`}>
            {l}
          </button>
        ))}
      </div>
      <div className="min-h-0 flex-1 overflow-auto p-3">
        {tab === 'flow' && unit ? (
          <InboundDetail g={g} unit={unit} setUnit={setUnit} />
        ) : tab === 'flow' && pick ? (
          <div className="space-y-2">
            <div className="flex items-center gap-2 text-xs">
              <button onClick={() => setPick(null)} className="rounded bg-slate-100 px-2 py-1 hover:bg-slate-200">← 全体の流れ</button>
              <b className="font-mono text-sm">{orderNo(pick)}</b>
              <span className="truncate text-slate-500">{picked && cust(g, picked.customerId)}</span>
            </div>
            {picked ? (
              <>
                <div className="flex flex-wrap gap-1.5 text-xs">
                  {picked.status !== 'shipped' && (
                    <button onClick={() => stepSim({ order: picked.id })} className="rounded-md bg-sky-600 px-2 py-1 font-bold text-white hover:bg-sky-500" title="この注文が次の工程に移るところまで、倉庫全体の時間を進めて止める（最大 2 日）">
                      ▶| この注文が次に動くまで
                    </button>
                  )}
                  {worker && <button onClick={() => select({ kind: 'worker', id: worker.id })} className="rounded-md bg-slate-100 px-2 py-1 hover:bg-slate-200">👤 {worker.name} を見る</button>}
                  <button onClick={() => openScreen('trace', picked.id)} className="rounded-md bg-slate-100 px-2 py-1 hover:bg-slate-200">🔍 WMS で追跡</button>
                </div>
                <OrderFlow g={g} o={picked} />
              </>
            ) : (
              <p className="text-sm text-slate-500">この注文はもう一覧にありません（取消、または出荷から 1 日たった）。</p>
            )}
          </div>
        ) : tab === 'flow' ? (
          <div className="space-y-3">
            <Lane title="入荷の流れ（荷主 → 棚）" stages={inb} open={open} setOpen={setOpen} />
            <Lane title="出荷の流れ（注文 → お客さん）" stages={out} open={open} setOpen={setOpen} />
            <Lane title="流れから外れて止まっている注文" stages={stuck} open={open} setOpen={setOpen} arrow={false} />
            <p className="text-[11px] leading-relaxed text-slate-500">
              数字を押すと中身が出ます。入荷の箱や注文を押すと、今どこ・誰が・なぜ・次は何かと、担当の人のこの先の手順が出ます。「次に動くまで」で 1 工程ずつ追えます。3D の人の頭の上にも、今していることが出ています。
            </p>
          </div>
        ) : (
          <div className="space-y-1">
            {feed.length === 0 && <p className="text-sm text-slate-400">まだ記録がありません。「次の記録まで」を押してください。</p>}
            {feed.map((t) => (
              <button key={t.id} onClick={() => clickTx(t)} className={`block w-full rounded-lg px-2 py-1.5 text-left text-xs ring-1 ${t.id === focusTx ? 'bg-amber-50 ring-2 ring-amber-400' : t.ok === false ? 'bg-rose-50 ring-rose-200' : 'bg-white ring-slate-200 hover:ring-sky-400'}`}>
                <div className="flex items-center gap-1.5">
                  <span className="num text-slate-400">{fmtTime(t.t)}</span>
                  <Badge kind={t.kind} />
                  <b className="truncate">{t.who}</b>
                  <span className="ml-auto shrink-0 text-[10px] text-slate-400">
                    {SYS[t.from].icon}→{SYS[t.to].icon}
                  </span>
                </div>
                <div className="mt-0.5 text-slate-700">{t.text}</div>
                {t.code && (
                  <div className={`mt-0.5 font-mono text-[10px] ${t.ok === false ? 'text-rose-600' : 'text-emerald-700'}`}>
                    {SYS[t.from].icon} {scanWord(t)}：{t.code}
                  </div>
                )}
                {t.table && (
                  <div className="text-[10px] text-slate-500">
                    {t.table}：{t.before ?? '（なし）'} → <b>{t.after}</b>
                  </div>
                )}
                {xray && t.truth && <div className="text-[10px] font-bold text-rose-600">🔬 {t.truth}</div>}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

function InboundDetail({ g, unit, setUnit }: { g: GameState; unit: Unit; setUnit: (u: Unit | null) => void }) {
  const select = useGame((s) => s.select)
  const openScreen = useGame((s) => s.openScreen)
  const u = resolveUnit(g, unit)
  const ib = g.inbounds.find((i) => i.id === u.ib)
  const w = jobOfUnit(g, u)?.w
  const go = () => {
    stepSim({ unit: u })
    // 荷下ろしが済むと山ができる。同じ山を追い続ける
    setUnit(resolveUnit(g, u))
  }
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2 text-xs">
        <button onClick={() => setUnit(null)} className="shrink-0 rounded bg-slate-100 px-2 py-1 hover:bg-slate-200">← 全体の流れ</button>
        <b className="font-mono text-sm">{asnNo(u.ib)}</b>
        <span className="truncate text-slate-500">{ib && cust(g, ib.customerId)}</span>
      </div>
      {ib && (
        <select value={u.sku} onChange={(e) => setUnit({ ib: u.ib, sku: e.target.value })} className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs">
          {ib.lines.map((l) => (
            <option key={l.skuId} value={l.skuId}>
              {g.skus[l.skuId]?.name ?? l.skuId}（{l.cases}箱・{l.declared}個）
            </option>
          ))}
        </select>
      )}
      <div className="flex flex-wrap gap-1.5 text-xs">
        {inPhaseOf(g, u) !== 'stored' && (
          <button onClick={go} className="rounded-md bg-sky-600 px-2 py-1 font-bold text-white hover:bg-sky-500" title="この箱が次の工程に移るところまで、倉庫全体の時間を進めて止める（最大 7 日）">
            ▶| この箱が次に動くまで
          </button>
        )}
        {w && <button onClick={() => select({ kind: 'worker', id: w.id })} className="rounded-md bg-slate-100 px-2 py-1 hover:bg-slate-200">👤 {w.name} を見る</button>}
        <button onClick={() => openScreen('inbound', u.ib)} className="rounded-md bg-slate-100 px-2 py-1 hover:bg-slate-200">📥 WMS の入荷画面</button>
      </div>
      <InboundFlow g={g} unit={u} setUnit={setUnit} />
    </div>
  )
}

function Lane({ title, stages, open, setOpen, arrow = true }: { arrow?: boolean; title: string; stages: Stage[]; open: string | null; setOpen: (s: string | null) => void }) {
  const cur = stages.find((s) => s.id === open)
  return (
    <div className="rounded-xl bg-white p-2 ring-1 ring-slate-200">
      <div className="mb-1.5 text-xs font-bold text-slate-600">{title}</div>
      <div className="flex items-stretch gap-0.5">
        {stages.map((s, i) => (
          <div key={s.id} className="flex min-w-0 flex-1 items-center gap-0.5">
            {i > 0 && arrow && <span className="text-slate-300">›</span>}
            <button
              onClick={() => setOpen(open === s.id ? null : s.id)}
              title={s.hint}
              className={`min-w-0 flex-1 rounded-lg px-0.5 py-1.5 text-center ring-1 transition ${open === s.id ? 'bg-sky-600 text-white ring-sky-600' : s.tone === 'bad' && s.n > 0 ? 'bg-rose-50 ring-rose-200' : s.n > 0 ? 'bg-sky-50 ring-sky-200 hover:ring-sky-400' : 'bg-slate-50 text-slate-400 ring-slate-100'}`}
            >
              <div className="text-base leading-none">{s.icon}</div>
              <div className={`num font-black leading-5 ${s.n >= 1000 && stages.length > 5 ? 'text-[11px]' : 'text-sm'}`}>{s.n.toLocaleString('ja-JP')}</div>
              <div className="text-[9px] leading-tight">{s.name}</div>
            </button>
          </div>
        ))}
      </div>
      {cur && (
        <div className="mt-2 rounded-lg bg-slate-50 p-2">
          <div className="mb-1 text-[11px] text-slate-500">{cur.hint}</div>
          {cur.items.length === 0 && <div className="text-xs text-slate-400">今はありません</div>}
          {cur.items.slice(0, 12).map((it) => (
            <button key={it.key} onClick={it.go} className="block w-full rounded px-1.5 py-1 text-left text-xs hover:bg-white">
              <span className="font-mono font-bold">{it.label}</span>
              {it.sub && <span className="ml-1 text-slate-500">{it.sub}</span>}
            </button>
          ))}
          {cur.items.length > 12 && <div className="text-[11px] text-slate-400">ほか {cur.items.length - 12}</div>}
        </div>
      )}
    </div>
  )
}
