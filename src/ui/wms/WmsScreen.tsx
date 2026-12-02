/**
 * 事務所の PC の WMS 画面（docs/08 §7.1）。業務用の画面に寄せる（表が多い・番号で探す・状態の色）。
 * WMS を入れていない時は、同じ形で「紙の帳簿」を見せる（ズレていても気づけない、を見せる）。
 */
import { useMemo, useState } from 'react'
import { fmtDate, fmtTime } from '../../sim/calendar'
import { asnNo, carrierOf, fmtTracking, gs1Text, itfOf, janOf, locCode, lotNo, orderNo, trackingNo } from '../../sim/codes'
import { SYS } from '../../sim/trace'
import type { GameState, Order, ShippedRecord, Slot, SysId, Tx, TxKind } from '../../sim/types'
import { useGame, type ScreenTab } from '../../game/store'
import { slotList } from '../../sim/warehouse'
import { Barcode } from '../Barcode'
import { Handy } from './Handy'
import { TimeView } from './TimeView'

const TABS: { id: ScreenTab; label: string; icon: string; desc: string }[] = [
  { id: 'home', label: 'ホーム', icon: '🏠', desc: '今日の入荷・出荷・作業の全体' },
  { id: 'inbound', label: '入荷', icon: '📥', desc: '入荷予定（ASN）と検品の状況' },
  { id: 'stock', label: '在庫照会', icon: '📦', desc: '棚番・商品・JAN で在庫を探す' },
  { id: 'outbound', label: '出荷', icon: '📤', desc: '受注 → 引当 → ピッキング → 梱包 → 出荷' },
  { id: 'work', label: '作業進捗', icon: '👷', desc: '作業員ごとの今の作業とハンディの画面' },
  { id: 'log', label: '履歴', icon: '🧾', desc: 'スキャン 1 回・データ 1 通ごとの記録' },
  { id: 'links', label: 'つながり', icon: '🔗', desc: 'WMS と外のシステムの間を流れるデータ' },
  { id: 'trace', label: '追跡', icon: '🔍', desc: '1 つの荷物の道のり（入荷から出荷まで）' },
  { id: 'time', label: '時間分析', icon: '⏱️', desc: 'どこで時間がかかっているか' },
]

export const KIND: Record<TxKind, { label: string; color: string }> = {
  order: { label: '受注', color: 'bg-indigo-100 text-indigo-800' },
  asn: { label: '入荷予定', color: 'bg-violet-100 text-violet-800' },
  arrive: { label: '入荷', color: 'bg-violet-100 text-violet-800' },
  inspect: { label: '入荷検品', color: 'bg-purple-100 text-purple-800' },
  putaway: { label: '棚入れ', color: 'bg-teal-100 text-teal-800' },
  alloc: { label: '引当', color: 'bg-sky-100 text-sky-800' },
  pick: { label: 'ピッキング', color: 'bg-cyan-100 text-cyan-800' },
  check: { label: '出荷検品', color: 'bg-emerald-100 text-emerald-800' },
  pack: { label: '梱包', color: 'bg-emerald-100 text-emerald-800' },
  label: { label: '送り状', color: 'bg-lime-100 text-lime-800' },
  ship: { label: '出荷確定', color: 'bg-green-100 text-green-800' },
  count: { label: '棚卸', color: 'bg-amber-100 text-amber-800' },
  move: { label: 'ロケ移動', color: 'bg-amber-100 text-amber-800' },
  return: { label: '返品', color: 'bg-orange-100 text-orange-800' },
  error: { label: 'エラー', color: 'bg-rose-100 text-rose-800' },
  invoice: { label: '請求', color: 'bg-yellow-100 text-yellow-800' },
  stock: { label: '在庫', color: 'bg-slate-100 text-slate-700' },
}

export function WmsScreen() {
  const screen = useGame((s) => s.screen)
  const g = useGame((s) => s.game)
  useGame((s) => s.slow)
  const open = useGame((s) => s.openScreen)
  const close = useGame((s) => s.closeScreen)
  const xray = useGame((s) => s.xray)
  const setXray = useGame((s) => s.setXray)
  if (!screen || !g) return null
  const on = g.company.wms === 'active'
  const tab = TABS.find((t) => t.id === screen.tab) ?? TABS[0]
  return (
    <div className="pointer-events-auto absolute inset-3 z-40 flex flex-col overflow-hidden rounded-xl bg-slate-100 shadow-2xl ring-1 ring-slate-400">
      <header className="flex items-center gap-3 bg-[#1f3a5f] px-4 py-2 text-white">
        <span className="text-lg">🗄️</span>
        <b className="tracking-wide">LOGI-WMS</b>
        <span className="text-xs text-sky-200">{g.company.name}・倉庫管理システム（架空）</span>
        <span className="num ml-4 text-sm">
          {fmtDate(g.time)} {fmtTime(g.time)}
        </span>
        {!on && <span className="rounded bg-amber-400 px-2 py-0.5 text-xs font-bold text-amber-950">WMS 未導入：紙の帳簿を表示中</span>}
        <label className="ml-auto flex cursor-pointer items-center gap-1.5 text-xs" title="WMS が知らない本当のこと（数え間違い・取り間違い）と、書き換わった表を見せます">
          <input type="checkbox" checked={xray} onChange={(e) => setXray(e.target.checked)} />
          🔬 裏側を見る
        </label>
        <button onClick={close} className="rounded bg-white/10 px-3 py-1 text-sm hover:bg-white/20">
          閉じる ✕
        </button>
      </header>
      <div className="flex min-h-0 flex-1">
        <nav className="w-44 shrink-0 overflow-auto border-r border-slate-300 bg-slate-200/70 py-2 text-sm">
          {TABS.map((t) => (
            <button key={t.id} onClick={() => open(t.id)} className={`flex w-full items-center gap-2 px-3 py-2 text-left ${t.id === tab.id ? 'bg-white font-bold text-[#1f3a5f] shadow-sm' : 'text-slate-700 hover:bg-white/60'}`}>
              <span>{t.icon}</span>
              {t.label}
            </button>
          ))}
          <p className="mt-4 px-3 text-[11px] leading-relaxed text-slate-500">
            {on ? '倉庫の 3D・この画面・作業員のハンディは、同じ出来事を見ています。' : 'WMS を入れると、この画面の数字がハンディのスキャンで自動で更新されます。今は紙の在庫表（帳簿）を写しているだけです。'}
          </p>
        </nav>
        <main className="min-w-0 flex-1 overflow-auto p-4">
          <div className="mb-3 flex items-baseline gap-3">
            <h2 className="text-lg font-black text-[#1f3a5f]">
              {tab.icon} {tab.label}
            </h2>
            <span className="text-xs text-slate-500">{tab.desc}</span>
          </div>
          {tab.id === 'home' && <Home g={g} />}
          {tab.id === 'inbound' && <Inbound g={g} sel={screen.ref} />}
          {tab.id === 'stock' && <Stock g={g} sel={screen.ref} xray={xray} />}
          {tab.id === 'outbound' && <Outbound g={g} />}
          {tab.id === 'work' && <Work g={g} sel={screen.ref} />}
          {tab.id === 'log' && <Log g={g} xray={xray} sel={screen.ref} />}
          {tab.id === 'links' && <Links g={g} sel={screen.ref} />}
          {tab.id === 'trace' && <Trace g={g} sel={screen.ref} xray={xray} />}
          {tab.id === 'time' && <TimeView g={g} />}
        </main>
      </div>
    </div>
  )
}

// ───────────── 部品 ─────────────

export function Table({ head, rows, onRow, active }: { head: string[]; rows: React.ReactNode[][]; onRow?: (i: number) => void; active?: number }) {
  return (
    <div className="overflow-auto rounded-lg bg-white ring-1 ring-slate-300">
      <table className="w-full text-xs">
        <thead className="sticky top-0 bg-slate-200 text-left text-slate-600">
          <tr>
            {head.map((h) => (
              <th key={h} className="whitespace-nowrap px-2 py-1.5 font-bold">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && (
            <tr>
              <td colSpan={head.length} className="px-2 py-6 text-center text-slate-400">
                データがありません
              </td>
            </tr>
          )}
          {rows.map((r, i) => (
            <tr key={i} onClick={onRow ? () => onRow(i) : undefined} className={`border-t border-slate-100 ${onRow ? 'cursor-pointer hover:bg-sky-50' : ''} ${active === i ? 'bg-sky-100' : ''}`}>
              {r.map((c, j) => (
                <td key={j} className="whitespace-nowrap px-2 py-1">
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function Card({ title, value, sub, tone, onClick }: { title: string; value: React.ReactNode; sub?: React.ReactNode; tone?: 'bad' | 'warn' | 'good'; onClick?: () => void }) {
  const c = tone === 'bad' ? 'text-rose-600' : tone === 'warn' ? 'text-amber-600' : tone === 'good' ? 'text-emerald-700' : 'text-slate-800'
  return (
    <button onClick={onClick} className="rounded-lg bg-white p-3 text-left ring-1 ring-slate-300 hover:ring-sky-400">
      <div className="text-[11px] font-bold text-slate-500">{title}</div>
      <div className={`num text-2xl font-black ${c}`}>{value}</div>
      {sub && <div className="text-[11px] text-slate-500">{sub}</div>}
    </button>
  )
}

function Badge({ kind }: { kind: TxKind }) {
  return <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${KIND[kind].color}`}>{KIND[kind].label}</span>
}

const custName = (g: GameState, id: string) => g.customers.find((c) => c.id === id)?.name ?? id

const STATUS: Record<Order['status'], { label: string; color: string }> = {
  waiting: { label: '受注（未引当）', color: 'bg-slate-100 text-slate-700' },
  picking: { label: 'ピッキング中', color: 'bg-cyan-100 text-cyan-800' },
  packed: { label: '梱包済・集荷待ち', color: 'bg-emerald-100 text-emerald-800' },
  shipped: { label: '出荷済', color: 'bg-green-100 text-green-800' },
  backorder: { label: '欠品（入荷待ち）', color: 'bg-rose-100 text-rose-800' },
}

// ───────────── ホーム ─────────────

function Home({ g }: { g: GameState }) {
  const open = useGame((s) => s.openScreen)
  const today = Math.floor(g.time / 86400)
  const ibToday = g.inbounds.filter((i) => Math.floor(i.arriveT / 86400) === today)
  const st = (k: Order['status']) => g.orders.filter((o) => o.status === k).length
  const shippedToday = (g.shipped ?? []).filter((x) => Math.floor(x.shippedT / 86400) === today).length
  const diffs = g.inbounds.flatMap((i) => i.lines.filter((l) => l.inspected !== undefined && i.status === 'done' && l.inspected !== l.declared)).length
  const lastErr = [...(g.txlog ?? [])].reverse().filter((t) => t.ok === false).slice(0, 5)
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-4 gap-3">
        <Card title="今日の入荷予定" value={ibToday.length} sub={`検品待ち ${g.staging.filter((l) => l.state === 'unchecked').length}山`} onClick={() => open('inbound')} />
        <Card title="出荷待ち（未引当）" value={st('waiting')} sub={`ピッキング中 ${st('picking')}`} onClick={() => open('outbound')} />
        <Card title="梱包済・集荷待ち" value={st('packed')} sub={`今日の出荷 ${shippedToday}件`} tone="good" onClick={() => open('outbound')} />
        <Card title="欠品" value={st('backorder')} tone={st('backorder') ? 'bad' : undefined} sub="在庫が足りず止まっている注文" onClick={() => open('outbound')} />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div className="rounded-lg bg-white p-3 ring-1 ring-slate-300">
          <b className="text-sm">作業員</b>
          <div className="mt-2 space-y-1 text-xs">
            {g.staff
              .filter((w) => w.firedT === null)
              .map((w) => (
                <button key={w.id} onClick={() => open('work', w.id)} className="flex w-full justify-between rounded px-1 hover:bg-sky-50">
                  <span>
                    {w.scanner ? '📟' : '📄'} {w.name}
                  </span>
                  <span className="truncate pl-3 text-slate-500">{w.doing}</span>
                </button>
              ))}
          </div>
        </div>
        <div className="rounded-lg bg-white p-3 ring-1 ring-slate-300">
          <b className="text-sm">アラート</b>
          <div className="mt-2 space-y-1 text-xs">
            {diffs > 0 && <div className="text-amber-700">⚠ 入荷予定と検品数が違う品目：{diffs}</div>}
            {lastErr.map((t) => (
              <div key={t.id} className="text-rose-700">
                ✖ {fmtTime(t.t)} {t.text}
              </div>
            ))}
            {diffs === 0 && lastErr.length === 0 && <div className="text-slate-400">ありません</div>}
          </div>
        </div>
      </div>
      <p className="text-xs text-slate-500">ヒント：「🔬 裏側を見る」をオンにすると、WMS が知らない本当のこと（数え間違い・取り間違い・書き忘れ）が赤で出ます。WMS がない時ほど、帳簿と本当がずれていきます。</p>
    </div>
  )
}

// ───────────── 入荷 ─────────────

function Inbound({ g, sel }: { g: GameState; sel?: string }) {
  const open = useGame((s) => s.openScreen)
  const list = [...g.inbounds].reverse().slice(0, 60)
  const ib = g.inbounds.find((x) => x.id === sel) ?? list[0]
  const ST = { scheduled: '予定', arrived: '到着・荷下ろし中', unloaded: '検品・棚入れ中', done: '完了' }
  return (
    <div className="grid grid-cols-[1fr_1.2fr] gap-4">
      <Table
        head={['入荷予定番号', '荷主', '到着', '状態', '品目']}
        rows={list.map((i) => [<b className="font-mono">{asnNo(i.id)}</b>, custName(g, i.customerId), `${fmtDate(i.arriveT)} ${fmtTime(i.arriveT)}`, ST[i.status], i.lines.length])}
        onRow={(i) => open('inbound', list[i].id)}
        active={list.indexOf(ib!)}
      />
      {ib && (
        <div className="space-y-3">
          <div className="rounded-lg bg-white p-3 ring-1 ring-slate-300">
            <div className="flex items-center justify-between">
              <b className="font-mono text-base">{asnNo(ib.id)}</b>
              <span className="text-xs text-slate-500">{custName(g, ib.customerId)}</span>
            </div>
            <Barcode kind="code128" value={asnNo(ib.id)} height={28} module={1.2} />
            <p className="mt-1 text-[11px] text-slate-500">荷主の基幹システムから届いた「入荷予定データ（ASN）」。検品で読んだ数と予定の数を照らし合わせます。</p>
          </div>
          <Table
            head={['商品', 'JAN', 'ケース', '予定', '検品数', '差異', 'ロット', '期限']}
            rows={ib.lines.map((l) => {
              const sku = g.skus[l.skuId]
              const insp = l.inspected
              const diff = insp === undefined ? '' : insp - l.declared
              return [
                sku?.name ?? l.skuId,
                <span className="font-mono">{janOf(l.skuId)}</span>,
                l.cases,
                l.declared,
                insp ?? '−',
                diff === '' ? '' : <span className={diff === 0 ? 'text-emerald-700' : 'font-bold text-rose-600'}>{diff === 0 ? '一致' : diff > 0 ? `+${diff}` : diff}</span>,
                <span className="font-mono">{lotNo(ib.id)}</span>,
                l.exp ? fmtDate(l.exp * 86400) : '−',
              ]
            })}
          />
          {ib.lines[0] && (
            <div className="flex flex-wrap gap-3 rounded-lg bg-white p-3 ring-1 ring-slate-300">
              <div>
                <div className="text-[11px] text-slate-500">ケースのバーコード（ITF-14）</div>
                <Barcode kind="itf14" value={itfOf(ib.lines[0].skuId)} height={36} module={1.1} />
              </div>
              <div>
                <div className="text-[11px] text-slate-500">ロット・期限（GS1-128）</div>
                <Barcode kind="gs1128" value={gs1Text(ib.lines[0].skuId, ib.lines[0].exp, lotNo(ib.id))} height={36} module={1} />
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

// ───────────── 在庫照会 ─────────────

function Stock({ g, sel, xray }: { g: GameState; sel?: string; xray: boolean }) {
  const open = useGame((s) => s.openScreen)
  const [q, setQ] = useState('')
  const rows = useMemo(() => {
    const list = slotList(g).filter((x) => x.book > 0 || x.bookSkuId || (xray && x.actual > 0))
    const k = q.trim().toLowerCase()
    return list.filter((x) => {
      if (!k) return true
      const id = x.bookSkuId ?? x.skuId
      const sku = id ? g.skus[id] : null
      return locCode(g, x).toLowerCase().includes(k) || (sku && (sku.name.toLowerCase().includes(k) || janOf(sku.id).includes(k)))
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [g, g.time, q, xray])
  const cur: Slot | undefined = (sel && g.slots[sel]) || rows[0]
  return (
    <div className="grid grid-cols-[1.4fr_1fr] gap-4">
      <div className="space-y-2">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="棚番（例 A-01）・商品名・JAN で探す" className="w-full rounded border border-slate-300 px-3 py-1.5 text-sm" />
        <Table
          head={['棚番', '荷主', '商品', 'JAN', '期限', '帳簿数', '引当中', '入庫予定', ...(xray ? ['実物（裏側）'] : [])]}
          rows={rows.slice(0, 300).map((x) => {
            const id = x.bookSkuId ?? x.skuId
            const sku = id ? g.skus[id] : null
            const diff = x.book !== x.actual || (x.actual > 0 && x.bookSkuId !== x.skuId)
            return [
              <b className="font-mono">{locCode(g, x)}</b>,
              sku ? custName(g, sku.customerId) : '',
              sku?.name ?? '',
              sku ? <span className="font-mono">{janOf(sku.id)}</span> : '',
              x.exp ? fmtDate(x.exp * 86400) : '−',
              x.book,
              x.outgoing || '',
              x.incoming || '',
              ...(xray ? [<span className={diff ? 'font-bold text-rose-600' : 'text-slate-400'}>{x.actual}{x.skuId && x.bookSkuId && x.skuId !== x.bookSkuId ? `（別の商品：${g.skus[x.skuId]?.name}）` : ''}</span>] : []),
            ]
          })}
          onRow={(i) => open('stock', rows[i].id)}
          active={cur ? rows.indexOf(cur) : undefined}
        />
        <p className="text-[11px] text-slate-500">{rows.length}区画。WMS の「帳簿数」は、スキャンと入力の積み重ね。実物と合っているかは、棚卸をするまで分かりません。</p>
      </div>
      {cur && <SlotCard g={g} sl={cur} xray={xray} />}
    </div>
  )
}

export function SlotCard({ g, sl, xray }: { g: GameState; sl: Slot; xray: boolean }) {
  const id = sl.bookSkuId ?? sl.skuId
  const sku = id ? g.skus[id] : null
  const loc = locCode(g, sl)
  const recent = (g.txlog ?? []).filter((t) => t.ref === sl.id || t.table?.includes(loc)).slice(-6).reverse()
  return (
    <div className="space-y-3">
      <div className="rounded-lg bg-white p-3 ring-1 ring-slate-300">
        <div className="text-[11px] text-slate-500">棚番ラベル（Code128）：列 {loc.split('-')[0]}・連 {loc.split('-')[1]}・段 {loc.split('-')[2]}</div>
        <Barcode kind="code128" value={loc} height={40} module={1.6} />
      </div>
      {sku ? (
        <div className="rounded-lg bg-white p-3 ring-1 ring-slate-300">
          <b>{sku.name}</b>
          <span className="ml-2 text-xs text-slate-500">{custName(g, sku.customerId)}・入数 {sku.unitsPerCase}</span>
          <div className="mt-1 flex flex-wrap gap-3">
            <div>
              <div className="text-[11px] text-slate-500">商品（JAN・EAN-13）</div>
              <Barcode kind="ean13" value={janOf(sku.id)} height={40} module={1.5} />
            </div>
            {sl.exp != null && (
              <div className="max-w-full overflow-x-auto">
                <div className="text-[11px] text-slate-500">期限（GS1-128）</div>
                <Barcode kind="gs1128" value={gs1Text(sku.id, sl.exp)} height={40} module={1} />
              </div>
            )}
          </div>
          <div className="mt-2 grid grid-cols-3 gap-2 text-center text-xs">
            <div className="rounded bg-slate-50 p-1">
              帳簿<div className="num text-lg font-black">{sl.book}</div>
            </div>
            <div className="rounded bg-slate-50 p-1">
              引当中<div className="num text-lg font-black">{sl.outgoing}</div>
            </div>
            <div className={`rounded p-1 ${xray ? (sl.actual !== sl.book ? 'bg-rose-50 text-rose-700' : 'bg-emerald-50') : 'bg-slate-50'}`}>
              実物{xray ? '' : '（？）'}
              <div className="num text-lg font-black">{xray ? sl.actual : '?'}</div>
            </div>
          </div>
        </div>
      ) : (
        <div className="rounded-lg bg-white p-3 text-sm text-slate-400 ring-1 ring-slate-300">空きロケーション</div>
      )}
      <div className="rounded-lg bg-white p-3 ring-1 ring-slate-300">
        <b className="text-xs">この棚の最近の記録</b>
        <div className="mt-1 space-y-1 text-[11px]">
          {recent.length === 0 && <div className="text-slate-400">まだありません</div>}
          {recent.map((t) => (
            <div key={t.id}>
              <span className="num text-slate-400">{fmtTime(t.t)}</span> <Badge kind={t.kind} /> {t.who}：{t.before}→{t.after}
              {xray && t.truth && <div className="text-rose-600">🔬 {t.truth}</div>}
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

// ───────────── 出荷 ─────────────

function Outbound({ g }: { g: GameState }) {
  const open = useGame((s) => s.openScreen)
  const [f, setF] = useState<Order['status'] | 'all'>('all')
  const live = g.orders.filter((o) => o.status !== 'shipped')
  const list = (f === 'all' ? live : live.filter((o) => o.status === f)).slice(0, 300)
  const flow: Order['status'][] = ['waiting', 'picking', 'packed', 'backorder']
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2 text-xs">
        <button onClick={() => setF('all')} className={`rounded px-2 py-1 ${f === 'all' ? 'bg-[#1f3a5f] text-white' : 'bg-white ring-1 ring-slate-300'}`}>
          すべて {live.length}
        </button>
        {flow.map((k, i) => (
          <span key={k} className="flex items-center gap-2">
            {i > 0 && i < 3 && <span className="text-slate-400">→</span>}
            <button onClick={() => setF(k)} className={`rounded px-2 py-1 ${f === k ? 'bg-[#1f3a5f] text-white' : `${STATUS[k].color}`}`}>
              {STATUS[k].label} {g.orders.filter((o) => o.status === k).length}
            </button>
          </span>
        ))}
        <span className="text-slate-400">→</span>
        <button onClick={() => open('trace')} className="rounded bg-green-100 px-2 py-1 text-green-800">
          出荷済 {(g.shipped ?? []).length}（追跡へ）
        </button>
      </div>
      <Table
        head={['注文番号', '荷主', '受注', '締め', '行', '個数', '状態', '運送会社', '追跡番号']}
        rows={list.map((o) => [
          <b className="font-mono">{orderNo(o.id)}</b>,
          custName(g, o.customerId),
          `${fmtDate(o.receivedT)} ${fmtTime(o.receivedT)}`,
          fmtDate(o.dueDay * 86400),
          o.lines.length,
          o.lines.reduce((a, l) => a + l.qty, 0),
          <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${STATUS[o.status].color}`}>{STATUS[o.status].label}</span>,
          carrierOf(o).short,
          o.tracking ? <span className="font-mono">{fmtTracking(o.tracking)}</span> : '−',
        ])}
        onRow={(i) => open('trace', list[i].id)}
      />
    </div>
  )
}

// ───────────── 作業進捗 ─────────────

function Work({ g, sel }: { g: GameState; sel?: string }) {
  const open = useGame((s) => s.openScreen)
  const staff = g.staff.filter((w) => w.firedT === null)
  const w = staff.find((x) => x.id === sel) ?? staff[0]
  const last = w ? [...(g.txlog ?? [])].reverse().find((t) => t.who === w.name) : undefined
  const mine = w ? (g.txlog ?? []).filter((t) => t.who === w.name).slice(-12).reverse() : []
  return (
    <div className="grid grid-cols-[1.3fr_1fr] gap-4">
      <Table
        head={['作業員', '端末', '状態', '今していること']}
        rows={staff.map((x) => [x.name, x.scanner ? '📟 ハンディ' : '📄 紙', { off: '退勤', idle: '待機', busy: '作業中', lunch: '休憩', sales: '外出', away: '移動' }[x.state], <span className="text-slate-600">{x.doing}</span>])}
        onRow={(i) => open('work', staff[i].id)}
        active={w ? staff.indexOf(w) : undefined}
      />
      {w && (
        <div className="space-y-3">
          <Handy s={g} w={w} last={last} />
          <div className="rounded-lg bg-white p-3 ring-1 ring-slate-300">
            <b className="text-xs">{w.name} さんの記録</b>
            <div className="mt-1 space-y-1 text-[11px]">
              {mine.length === 0 && <div className="text-slate-400">まだありません</div>}
              {mine.map((t) => (
                <div key={t.id}>
                  <span className="num text-slate-400">{fmtTime(t.t)}</span> <Badge kind={t.kind} /> {t.text}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

// ───────────── 履歴 ─────────────

function Log({ g, xray, sel }: { g: GameState; xray: boolean; sel?: string }) {
  const open = useGame((s) => s.openScreen)
  const [k, setK] = useState<TxKind | 'all'>('all')
  const list = [...(g.txlog ?? [])].reverse().filter((t) => k === 'all' || t.kind === k).slice(0, 300)
  const cur = list.find((t) => String(t.id) === sel) ?? list[0]
  const kinds = Object.keys(KIND) as TxKind[]
  return (
    <div className="grid grid-cols-[1.5fr_1fr] gap-4">
      <div className="space-y-2">
        <div className="flex flex-wrap gap-1 text-[11px]">
          <button onClick={() => setK('all')} className={`rounded px-2 py-0.5 ${k === 'all' ? 'bg-[#1f3a5f] text-white' : 'bg-white ring-1 ring-slate-300'}`}>
            すべて
          </button>
          {kinds.map((x) => (
            <button key={x} onClick={() => setK(x)} className={`rounded px-2 py-0.5 ${k === x ? 'bg-[#1f3a5f] text-white' : KIND[x].color}`}>
              {KIND[x].label}
            </button>
          ))}
        </div>
        <Table
          head={['時刻', '種類', '誰', '経路', '内容', '結果']}
          rows={list.map((t) => [
            <span className="num">{fmtTime(t.t)}</span>,
            <Badge kind={t.kind} />,
            t.who,
            <span className="text-[10px] text-slate-500">
              {SYS[t.from].icon}→{SYS[t.to].icon}
            </span>,
            <span className="inline-block max-w-[420px] truncate align-bottom">
              {t.text}
              {xray && t.truth && <span className="ml-1 font-bold text-rose-600">🔬{t.truth}</span>}
            </span>,
            t.ok === false ? <b className="text-rose-600">NG</b> : t.ok ? <span className="text-emerald-700">OK</span> : '',
          ])}
          onRow={(i) => open('log', String(list[i].id))}
          active={cur ? list.indexOf(cur) : undefined}
        />
      </div>
      {cur && <BehindTheScenes t={cur} xray={xray} />}
    </div>
  )
}

/** バーコード 1 回・データ 1 通の裏側（docs/08 §7.3 の 5 段） */
export function BehindTheScenes({ t, xray }: { t: Tx; xray: boolean }) {
  const paper = t.from === 'paper' || t.to === 'paper'
  const steps: { n: string; title: string; body: React.ReactNode }[] = [
    {
      n: '①',
      title: t.code ? `${SYS[t.from].name}で読む` : `${SYS[t.from].name}で発生`,
      body: t.code ? <Barcode kind={t.codeKind ?? 'code128'} value={t.code} height={34} module={t.codeKind === 'gs1128' ? 0.9 : 1.2} /> : <span>{t.who} が {paper ? '紙に書く・紙を見る' : 'データを作る'}</span>,
    },
    {
      n: '②',
      title: `${SYS[t.from].name} → ${SYS[t.to].name}`,
      body: paper ? (
        <span>紙で渡す（WMS には入らない。書き写すまで、誰も知らない）</span>
      ) : (
        <pre className="overflow-auto rounded bg-slate-900 p-2 text-[10px] leading-snug text-emerald-300">
          {JSON.stringify({ type: KIND[t.kind].label, by: t.who, ref: t.ref, code: t.code, at: fmtTime(t.t) }, null, 1)}
        </pre>
      ),
    },
    { n: '③', title: paper ? '照合（人の目）' : 'WMS が照合', body: <span>{t.ok === false ? '✖ 合わない → エラー' : paper ? '人が「たぶん合っている」と判断' : '✓ マスタ・予定・指示と一致'}</span> },
    {
      n: '④',
      title: t.table ? `表を書き換え：${t.table}` : '表の書き換えなし',
      body: t.table ? (
        <span className="font-mono">
          {t.before ?? '（なし）'} → <b>{t.after}</b>
        </span>
      ) : (
        <span className="text-slate-400">−</span>
      ),
    },
    { n: '⑤', title: '結果を返す', body: <span className={t.ok === false ? 'font-bold text-rose-600' : 'text-emerald-700'}>{t.ok === false ? '「ブブー」赤い画面' : paper ? '（返事はない）' : '「ピッ」緑の画面'}</span> },
  ]
  return (
    <div className="space-y-2">
      <div className="rounded-lg bg-white p-3 ring-1 ring-slate-300">
        <div className="text-xs text-slate-500">
          {fmtTime(t.t)}・<Badge kind={t.kind} /> {t.who}
        </div>
        <div className="mt-1 text-sm font-bold">{t.text}</div>
        {xray && t.truth && <div className="mt-1 rounded bg-rose-50 p-2 text-xs font-bold text-rose-700">🔬 裏側：{t.truth}（WMS はこのことを知りません）</div>}
      </div>
      {steps.map((s) => (
        <div key={s.n} className="rounded-lg bg-white p-2 ring-1 ring-slate-200">
          <div className="text-xs font-bold text-[#1f3a5f]">
            {s.n} {s.title}
          </div>
          <div className="mt-1 text-xs">{s.body}</div>
        </div>
      ))}
    </div>
  )
}

// ───────────── つながり ─────────────

const NODES: Record<SysId, { x: number; y: number }> = {
  ec: { x: 90, y: 60 },
  client: { x: 90, y: 200 },
  billing: { x: 90, y: 340 },
  wms: { x: 380, y: 200 },
  handy: { x: 380, y: 360 },
  pc: { x: 380, y: 50 },
  printer: { x: 650, y: 330 },
  carrier: { x: 650, y: 120 },
  paper: { x: 650, y: 230 },
}

function Links({ g, sel }: { g: GameState; sel?: string }) {
  const open = useGame((s) => s.openScreen)
  const flows = g.flows ?? {}
  const recent = new Set((g.txlog ?? []).filter((t) => g.time - t.t < 1800).map((t) => `${t.from}>${t.to}`))
  const keys = Object.keys(flows)
  const cur = sel ?? keys.sort((a, b) => flows[b] - flows[a])[0]
  const curTx = cur ? (g.txlog ?? []).filter((t) => `${t.from}>${t.to}` === cur).slice(-20).reverse() : []
  return (
    <div className="grid grid-cols-[760px_1fr] gap-4">
      <div className="rounded-lg bg-white p-2 ring-1 ring-slate-300">
        <svg viewBox="0 0 760 420" className="w-full">
          <defs>
            <marker id="arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M0,0 L10,5 L0,10 z" fill="#64748b" />
            </marker>
          </defs>
          {keys.map((k) => {
            const [a, b] = k.split('>') as [SysId, SysId]
            if (a === b) return null
            const A = NODES[a]
            const B = NODES[b]
            const hot = recent.has(k)
            const mx = (A.x + B.x) / 2
            const my = (A.y + B.y) / 2 - 12
            return (
              <g key={k} className="cursor-pointer" onClick={() => open('links', k)}>
                <line x1={A.x} y1={A.y} x2={B.x} y2={B.y} stroke={k === cur ? '#0284c7' : hot ? '#38bdf8' : '#cbd5e1'} strokeWidth={k === cur ? 4 : hot ? 3 : 2} markerEnd="url(#arr)" className={hot ? 'flowline' : ''} />
                <rect x={mx - 18} y={my - 10} width={36} height={18} rx={9} fill={k === cur ? '#0284c7' : '#f1f5f9'} />
                <text x={mx} y={my + 3} textAnchor="middle" fontSize={11} fontWeight={700} fill={k === cur ? '#fff' : '#334155'}>
                  {flows[k]}
                </text>
              </g>
            )
          })}
          {(Object.keys(NODES) as SysId[]).map((id) => (
            <g key={id}>
              <rect x={NODES[id].x - 70} y={NODES[id].y - 24} width={140} height={48} rx={10} fill={id === 'wms' ? '#1f3a5f' : id === 'paper' ? '#fef3c7' : '#fff'} stroke="#94a3b8" />
              <text x={NODES[id].x} y={NODES[id].y + 5} textAnchor="middle" fontSize={13} fontWeight={700} fill={id === 'wms' ? '#fff' : '#1e293b'}>
                {SYS[id].icon} {SYS[id].name}
              </text>
            </g>
          ))}
        </svg>
        <p className="px-2 text-[11px] text-slate-500">線の数字は今日送ったデータの数。光っている線は 30 分以内に流れたもの。クリックで中身。{g.company.wms !== 'active' && 'WMS がない今は、ほとんどが「紙」を通っています。'}</p>
      </div>
      <div>
        <b className="text-sm">{cur ? `${SYS[cur.split('>')[0] as SysId].name} → ${SYS[cur.split('>')[1] as SysId].name}` : ''}</b>
        <div className="mt-2 space-y-1 text-[11px]">
          {curTx.map((t) => (
            <button key={t.id} onClick={() => open('log', String(t.id))} className="block w-full rounded bg-white px-2 py-1 text-left ring-1 ring-slate-200 hover:ring-sky-400">
              <span className="num text-slate-400">{fmtTime(t.t)}</span> <Badge kind={t.kind} /> {t.text}
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}

// ───────────── 追跡 ─────────────

function Trace({ g, sel, xray }: { g: GameState; sel?: string; xray: boolean }) {
  const open = useGame((s) => s.openScreen)
  const [q, setQ] = useState('')
  const shipped = [...(g.shipped ?? [])].reverse()
  const live = g.orders.filter((o) => o.status !== 'shipped')
  type Item = { id: string; rec?: ShippedRecord; o?: Order }
  const all: Item[] = [...live.map((o) => ({ id: o.id, o })), ...shipped.map((r) => ({ id: r.id, rec: r }))]
  const k = q.replace(/[-\s]/g, '').toUpperCase()
  const list = all.filter((x) => !k || orderNo(x.id).replace('-', '').includes(k) || (x.rec?.tracking ?? x.o?.tracking ?? '').includes(k)).slice(0, 200)
  const cur = all.find((x) => x.id === sel) ?? list.find((x) => (x.rec?.trail ?? x.o?.trail ?? []).length > 1) ?? list[0]
  const trail = cur?.rec?.trail ?? cur?.o?.trail ?? []
  const lines = cur?.rec?.lines ?? cur?.o?.lines ?? []
  const tracking = cur?.rec?.tracking ?? cur?.o?.tracking
  return (
    <div className="grid grid-cols-[1fr_1.3fr] gap-4">
      <div className="space-y-2">
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="注文番号 か 追跡番号で探す" className="w-full rounded border border-slate-300 px-3 py-1.5 text-sm" />
        <Table
          head={['注文番号', '荷主', '状態', '追跡番号']}
          rows={list.map((x) => [
            <b className="font-mono">{orderNo(x.id)}</b>,
            custName(g, (x.rec ?? x.o)!.customerId),
            x.rec ? (x.rec.wrong && xray ? <span className="font-bold text-rose-600">出荷済（実は誤出荷）</span> : '出荷済') : STATUS[x.o!.status].label,
            x.rec ? <span className="font-mono">{fmtTracking(x.rec.tracking)}</span> : x.o?.tracking ? <span className="font-mono">{fmtTracking(x.o.tracking)}</span> : '−',
          ])}
          onRow={(i) => open('trace', list[i].id)}
          active={cur ? list.indexOf(cur) : undefined}
        />
      </div>
      {cur && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-start gap-4 rounded-lg bg-white p-3 ring-1 ring-slate-300">
            <div>
              <div className="font-mono text-lg font-black">{orderNo(cur.id)}</div>
              <div className="text-xs text-slate-500">
                {custName(g, (cur.rec ?? cur.o)!.customerId)}・{carrierOf({ id: cur.id, b2b: (cur.rec ?? cur.o)!.b2b }).name}
              </div>
              <div className="mt-1 text-xs">
                {lines.map((l) => (
                  <div key={l.skuId}>
                    {g.skus[l.skuId]?.name ?? l.skuId} ×{l.qty} <span className="font-mono text-slate-400">{janOf(l.skuId)}</span>
                  </div>
                ))}
              </div>
            </div>
            <div className="ml-auto">
              <div className="text-[11px] text-slate-500">送り状の追跡番号</div>
              <Barcode kind="code128" value={tracking ?? trackingNo({ id: cur.id, b2b: (cur.rec ?? cur.o)!.b2b })} height={34} module={1.2} />
            </div>
          </div>
          <div className="rounded-lg bg-white p-3 ring-1 ring-slate-300">
            <b className="text-sm">道のり</b>
            <ol className="relative mt-2 border-l-2 border-sky-200 pl-4">
              {trail.map((st, i) => {
                const prev = trail[i - 1]
                const gap = prev ? st.t - prev.t : 0
                return (
                  <li key={i} className="mb-3">
                    <span className="absolute -left-[7px] mt-1 h-3 w-3 rounded-full bg-sky-500" />
                    <div className="text-[11px] text-slate-500">
                      {fmtDate(st.t)} {fmtTime(st.t)}
                      {prev && <span className={`ml-2 ${gap > 4 * 3600 ? 'font-bold text-amber-600' : ''}`}>（前から {fmtGap(gap)}）</span>}
                    </div>
                    <div className="text-sm">
                      <Badge kind={st.kind} /> {st.text}
                      {st.loc && <span className="ml-1 font-mono text-xs text-slate-500">@{st.loc}</span>}
                    </div>
                    <div className="text-[11px] text-slate-400">{st.who}</div>
                  </li>
                )
              })}
              {trail.length === 0 && <li className="text-xs text-slate-400">記録がありません（この機能を入れる前の注文）</li>}
            </ol>
            <p className="text-[11px] text-slate-500">「前から」が長いところが、荷物が待たされていたところです（注文が来てから引当まで・梱包してから集荷まで…）。</p>
          </div>
        </div>
      )}
    </div>
  )
}

export function fmtGap(sec: number): string {
  if (sec < 60) return `${sec}秒`
  if (sec < 3600) return `${Math.round(sec / 60)}分`
  if (sec < 86400) return `${(sec / 3600).toFixed(1)}時間`
  return `${(sec / 86400).toFixed(1)}日`
}
