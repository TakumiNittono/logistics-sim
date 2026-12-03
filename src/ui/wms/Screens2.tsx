/**
 * 本物の WMS に近づけるための画面（本人の指示 2026-12-02「WMS の画面をもっとリアルに」）。
 * ロケーション一覧・ピッキングリスト・送り状と出荷確定・商品マスタ・荷主マスタ・ユーザーと権限。
 * どれも sim の状態を読むだけ（書き換えない）。
 */
import { DEVICE, deviceOf } from '../../sim/trace'
import { useState } from 'react'
import { fmtDate, fmtTime } from '../../sim/calendar'
import { carrierOf, fmtTracking, itfOf, janOf, locCode, orderNo, trackingNo } from '../../sim/codes'
import type { GameState, Order } from '../../sim/types'
import { has } from '../../sim/wms'
import { RULE_NAME } from '../../sim/cold'
import { useGame } from '../../game/store'
import { Barcode } from '../Barcode'
import { Table } from './Grid'
import { ACCESS, ALL_ITEMS, ROLE } from './roles'

const custName = (g: GameState, id: string) => g.customers.find((c) => c.id === id)?.name ?? id

/** 検索条件の枠（業務システムの上の部分） */
export function Cond({ children, count }: { children: React.ReactNode; count?: string }) {
  return (
    <div className="mb-2 flex flex-wrap items-center gap-3 border border-slate-400 bg-[#f7f9fc] px-3 py-1.5 text-xs">
      <b className="text-[11px] text-slate-500">検索条件</b>
      {children}
      {count && <span className="ml-auto text-slate-500">{count}</span>}
    </div>
  )
}

// ───────────── ロケーション一覧 ─────────────

export function Locations({ g, xray, client }: { g: GameState; xray: boolean; client: string | null }) {
  const open = useGame((s) => s.openScreen)
  const [onlyFree, setOnlyFree] = useState(false)
  const [rack, setRack] = useState('')
  const known = g.company.labelsDone || g.company.wms === 'active'
  const all = g.racks.flatMap((r) => r.slotIds.map((id) => g.slots[id]))
  const used = all.filter((s) => s.book > 0 || s.bookSkuId).length
  const list = all.filter((s) => {
    const id = s.bookSkuId ?? s.skuId
    if (onlyFree && (s.book > 0 || s.incoming > 0)) return false
    if (rack && !locCode(g, s).startsWith(rack)) return false
    if (client && (!id || g.skus[id]?.customerId !== client)) return false
    return true
  })
  return (
    <div>
      <Cond count={`全 ${list.length} 件（使用 ${used} / ${all.length} ロケ・使用率 ${all.length ? Math.round((used / all.length) * 100) : 0}%）`}>
        <label>
          列：
          <select value={rack} onChange={(e) => setRack(e.target.value)} className="rounded border border-slate-300 px-1">
            <option value="">すべて</option>
            {g.racks.map((r) => (
              <option key={r.id} value={r.code}>
                {r.code}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-1">
          <input type="checkbox" checked={onlyFree} onChange={(e) => setOnlyFree(e.target.checked)} /> 空きロケのみ
        </label>
      </Cond>
      {!known && <p className="mb-2 rounded bg-amber-50 p-2 text-xs text-amber-800">棚番号ラベルがまだないので、ロケーションは「台帳の上だけ」の番号です。現場の人は棚を番号で呼べません。</p>}
      <Table
        head={['ロケーション', 'ゾーン', '段', '状態', '荷主', '商品', '帳簿数', '容量', '入庫予定', '出庫予定', ...(xray ? ['実物（裏側）'] : [])]}
        rows={list.map((s) => {
          const id = s.bookSkuId ?? s.skuId
          const sku = id ? g.skus[id] : null
          const st = s.book > 0 ? (sku && s.book >= sku.unitsPerSlot ? '満杯' : '使用中') : s.incoming > 0 ? '入庫予定' : '空き'
          return [
            <b className="font-mono">{locCode(g, s)}</b>,
            `保管 ${g.racks.find((r) => r.id === s.rackId)?.code ?? ''}`,
            `${s.level + 1}段`,
            <span className={st === '空き' ? 'text-slate-400' : st === '満杯' ? 'font-bold text-amber-700' : 'text-emerald-700'}>{st}</span>,
            sku ? custName(g, sku.customerId) : '',
            sku?.name ?? '',
            s.book || '',
            sku?.unitsPerSlot ?? '',
            s.incoming || '',
            s.outgoing || '',
            ...(xray ? [<span className={s.actual !== s.book ? 'font-bold text-rose-600' : 'text-slate-400'}>{s.actual}</span>] : []),
          ]
        })}
        onRow={(i) => open('stock', list[i].id)}
      />
    </div>
  )
}

// ───────────── ピッキングリスト ─────────────

export function PickList({ g, sel }: { g: GameState; sel?: string }) {
  const open = useGame((s) => s.openScreen)
  const pickers = g.staff.filter((w) => w.firedT === null && g.tasks.find((t) => t.id === w.taskId)?.type === 'pickpack')
  const w = pickers.find((x) => x.id === sel) ?? pickers[0]
  const task = w ? g.tasks.find((t) => t.id === w.taskId) : undefined
  const method = task?.method ?? 'single'
  const rows = w ? w.steps.map((st, i) => ({ st, i })).filter((x) => x.st.kind === 'pick') : []
  const listNo = task ? `PL-${task.id.replace(/\D/g, '').padStart(6, '0')}` : ''
  return (
    <div className="grid grid-cols-[260px_1fr] gap-4">
      <div>
        <Table
          head={['作業者', '方式', '件数', '進み']}
          rows={pickers.map((x) => {
            const t = g.tasks.find((k) => k.id === x.taskId)
            const ps = x.steps.filter((s) => s.kind === 'pick').length
            const dn = x.steps.slice(0, x.stepIndex).filter((s) => s.kind === 'pick').length
            return [x.name, { single: '1件ずつ', batch: 'まとめ', total: 'トータル' }[t?.method ?? 'single'], t?.orderIds?.length ?? 0, `${dn}/${ps}`]
          })}
          onRow={(i) => open('picklist', pickers[i].id)}
          active={w ? pickers.indexOf(w) : undefined}
        />
        {pickers.length === 0 && <p className="mt-2 text-xs text-slate-500">今ピッキングしている人はいません。注文が来て、誰かが取りに行くとここに出ます。</p>}
      </div>
      {w && task && (
        <div className="rounded border border-slate-400 bg-white p-4 font-mono text-xs shadow-sm">
          <div className="flex items-start justify-between">
            <div>
              <div className="text-base font-black">ピッキングリスト</div>
              <div>
                リスト No. {listNo}　発行 {fmtDate(task.createdT)} {fmtTime(task.createdT)}
              </div>
              <div>
                作業者 {w.name}（{w.scanner ? 'ハンディ' : '紙'}）　方式 {{ single: '1件ずつ（オーダーピッキング）', batch: 'まとめ取り（仕切りカート）', total: 'トータルピッキング → 梱包台で仕分け' }[method]}
              </div>
              <div>対象注文 {(task.orderIds ?? []).map(orderNo).join('・')}</div>
            </div>
            <Barcode kind="code128" value={listNo} height={30} module={1.1} />
          </div>
          <table className="mt-3 w-full border-collapse">
            <thead>
              <tr className="border-y-2 border-slate-800 text-left">
                <th className="py-1">順</th>
                <th>ロケーション</th>
                <th>商品</th>
                <th>JAN</th>
                <th className="pr-4 text-right">数量</th>
                <th>注文</th>
                <th className="text-center">済</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ st, i }, n) => {
                const done = i < w.stepIndex
                const now = i === w.stepIndex
                const sku = st.skuId ? g.skus[st.skuId] : null
                return (
                  <tr key={i} className={`border-b border-dotted border-slate-300 ${now ? 'bg-amber-100' : done ? 'text-slate-400' : ''}`}>
                    <td className="py-1">{n + 1}</td>
                    <td className="font-bold">{st.slotId && g.slots[st.slotId] ? locCode(g, g.slots[st.slotId]) : ''}</td>
                    <td>{sku?.name}</td>
                    <td>{st.skuId ? janOf(st.skuId) : ''}</td>
                    <td className="pr-4 text-right font-bold">{st.qty}</td>
                    <td>{st.orderId ? orderNo(st.orderId) : method === 'total' ? '（合計）' : ''}</td>
                    <td className="text-center">{done ? '✓' : now ? '▶' : '□'}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          <p className="mt-3 font-sans text-[11px] text-slate-500">
            WMS は「歩く距離が短くなる順」にロケーションを並べて印刷します（道順の機能がない時は、注文の行の順）。▶ が今取っている行、✓ は取り終わった行。この紙（またはハンディ）の通りに作業員が動いています。
          </p>
        </div>
      )}
    </div>
  )
}

// ───────────── 送り状・出荷確定 ─────────────

export function Shipping({ g, sel, client }: { g: GameState; sel?: string; client: string | null }) {
  const open = useGame((s) => s.openScreen)
  const today = Math.floor(g.time / 86400)
  const packed = g.orders.filter((o) => o.status === 'packed' && (!client || o.customerId === client))
  const shipped = (g.shipped ?? []).filter((r) => Math.floor(r.shippedT / 86400) === today && (!client || r.customerId === client))
  type Row = { id: string; customerId: string; b2b?: boolean; tracking?: string; state: string; o?: Order }
  const rows: Row[] = [...packed.map((o) => ({ id: o.id, customerId: o.customerId, b2b: o.b2b, tracking: o.tracking, state: '送り状発行済・集荷待ち', o })), ...[...shipped].reverse().map((r) => ({ id: r.id, customerId: r.customerId, b2b: r.b2b, tracking: r.tracking, state: '出荷確定（データ送信済）' }))]
  const cur = rows.find((r) => r.id === sel) ?? rows[0]
  const lines = cur ? (cur.o?.lines ?? (g.shipped ?? []).find((r) => r.id === cur.id)?.lines ?? []) : []
  const auto = has(g, 'shipLabel')
  return (
    <div className="grid grid-cols-[1fr_340px] gap-4">
      <div>
        <Cond count={`集荷待ち ${packed.length} 件・本日出荷確定 ${g.orders.filter((o) => o.status === 'shipped' && Math.floor(o.shippedT! / 86400) === today && (!client || o.customerId === client)).length} 件（一覧は控えのある最近の分）`}>
          <span>出荷日：{fmtDate(g.time)}</span>
          <span>送り状：{auto ? 'WMS から自動発行（ラベルプリンター）' : '手書き・運送会社の伝票'}</span>
        </Cond>
        <Table
          head={['注文番号', '荷主', '運送会社', '追跡番号', '状態']}
          rows={rows.slice(0, 300).map((r) => [
            <b className="font-mono">{orderNo(r.id)}</b>,
            custName(g, r.customerId),
            carrierOf(r).short,
            r.tracking ? <span className="font-mono">{fmtTracking(r.tracking)}</span> : '−',
            <span className={r.o ? 'text-amber-700' : 'text-emerald-700'}>{r.state}</span>,
          ])}
          onRow={(i) => open('shipping', rows[i].id)}
          active={cur ? rows.indexOf(cur) : undefined}
        />
        <p className="mt-2 text-[11px] text-slate-500">集荷のトラックが荷物を積むと、WMS は「出荷確定」として、運送会社に送り状番号を、荷主に「出荷しました」を送ります。荷主はそれをお客さんへの発送メールに使います。</p>
      </div>
      {cur && (
        <div>
          <div className="text-[11px] text-slate-500">送り状（ラベル）のイメージ</div>
          <div className="mt-1 rounded border-2 border-slate-800 bg-white p-3 font-mono text-[11px] shadow">
            <div className="flex items-center justify-between border-b-2 border-slate-800 pb-1">
              <b className="text-sm">{carrierOf(cur).name}</b>
              <span>{cur.b2b ? '法人便' : '宅配便'}</span>
            </div>
            <div className="mt-2 grid grid-cols-[52px_1fr] gap-y-1">
              <span className="text-slate-500">お届け先</span>
              <span>（通販サイトの購入者 様）※ゲームでは個人情報を作りません</span>
              <span className="text-slate-500">ご依頼主</span>
              <span>{custName(g, cur.customerId)}</span>
              <span className="text-slate-500">発送元</span>
              <span>{g.company.name} 本社倉庫（WH01）</span>
              <span className="text-slate-500">品名</span>
              <span>{lines.map((l) => `${g.skus[l.skuId]?.name ?? ''}×${l.qty}`).join('、')}</span>
              <span className="text-slate-500">注文番号</span>
              <span>{orderNo(cur.id)}</span>
            </div>
            <div className="mt-2 border-t border-dashed border-slate-400 pt-2 text-center">
              <Barcode kind="code128" value={cur.tracking ?? trackingNo(cur)} height={44} module={1.3} />
              <div className="text-[10px]">お問い合わせ番号 {fmtTracking(cur.tracking ?? trackingNo(cur))}</div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

// ───────────── 商品マスタ ─────────────

export function Items({ g, client }: { g: GameState; client: string | null }) {
  const [q, setQ] = useState('')
  const skus = Object.values(g.skus).filter((s) => {
    const c = g.customers.find((x) => x.id === s.customerId)
    if (!c || c.startT === null) return false
    if (client && s.customerId !== client) return false
    const k = q.trim().toLowerCase()
    return !k || s.name.toLowerCase().includes(k) || janOf(s.id).includes(k) || s.id.toLowerCase().includes(k)
  })
  const stock: Record<string, number> = {}
  for (const sl of Object.values(g.slots)) {
    const id = sl.bookSkuId ?? sl.skuId
    if (id) stock[id] = (stock[id] ?? 0) + sl.book
  }
  const registered = g.company.wms !== 'none'
  return (
    <div>
      <Cond count={`全 ${skus.length} 件`}>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="商品コード・商品名・JAN" className="w-64 rounded border border-slate-300 px-2 py-0.5" />
      </Cond>
      {!registered && <p className="mb-2 rounded bg-amber-50 p-2 text-xs text-amber-800">WMS を入れる時、最初にするのが「マスタ登録」です。商品ごとに JAN・入数・期限管理の有無を登録しておかないと、ハンディで読んでも「知らない商品」になります。</p>}
      <Table
        head={['商品コード', '荷主', '商品名', 'JAN（EAN-13）', 'ケース（ITF-14）', '入数', '1ロケの容量', '期限管理', '帳簿在庫']}
        rows={skus.map((s) => [
          <b className="font-mono">{s.id.toUpperCase()}</b>,
          custName(g, s.customerId),
          s.name,
          <span className="font-mono">{janOf(s.id)}</span>,
          <span className="font-mono">{itfOf(s.id)}</span>,
          s.unitsPerCase,
          s.unitsPerSlot,
          s.shelfDays ? `あり（${s.shelfDays}日・先に期限が来る物から出す）` : 'なし',
          stock[s.id] ?? 0,
        ])}
      />
    </div>
  )
}

// ───────────── 荷主マスタ ─────────────

export function Clients({ g }: { g: GameState }) {
  const list = g.customers.filter((c) => c.startT !== null)
  return (
    <div>
      <Cond count={`全 ${list.length} 件`}>
        <span>状態：契約中・終了</span>
      </Cond>
      <Table
        head={['荷主コード', '荷主名', '業種', '状態', '契約開始', '商品数', '温度帯', '引当ルール', '基本料/月', '入荷 1個', '保管 1区画/日', '出荷 1件', '支払条件']}
        rows={list.map((c) => [
          <b className="font-mono">{c.id.toUpperCase()}</b>,
          c.name,
          c.industry,
          c.status === 'active' ? <span className="text-emerald-700">契約中</span> : <span className="text-slate-400">終了</span>,
          c.startT !== null ? fmtDate(c.startT) : '',
          c.skuIds.length,
          <span className={c.cold ? 'font-bold text-sky-700' : 'text-slate-400'}>{[...new Set(c.skuIds.map((id) => g.skus[id]?.temp ?? 'amb'))].map((z) => ({ amb: '常温', chilled: '冷蔵', frozen: '冷凍' })[z]).join('・')}</span>,
          <RuleCell g={g} c={c} />,
          `${c.prices.baseFee.toLocaleString()}円`,
          `${c.prices.inboundPerUnit}円`,
          `${c.prices.storagePerSlotDay}円`,
          `${c.prices.pickPackPerOrder}円`,
          c.payTerms.label,
        ])}
      />
      <div className="mt-2 rounded border border-slate-300 bg-slate-50 p-2 text-[11px] leading-relaxed text-slate-700">
        <b>引当ルール</b>：注文が来た時に、同じ商品のどの棚から取るかの決まり（期限管理の機能がある時だけ効く）。
        <b>FIFO</b>＝先に入荷した物から。<b>FEFO</b>＝賞味期限の早い物から。入荷日と期限の順番が入れ違う（後から来た物の方が期限が早い）と、結果が変わります。
        どちらでも、出荷先の期限の条件（一般は残り日数、店舗向けは 1/3 ルール）を満たさない棚は飛ばして、次の棚から取ります。
      </div>
      <p className="mt-2 text-[11px] text-slate-500">月末に WMS は、この単価 × その月の作業の記録（入荷した個数・使った区画の日数・出荷件数）で請求の明細を作ります。記録が正しくないと、請求も正しくなりません。</p>
    </div>
  )
}

function RuleCell({ g, c }: { g: GameState; c: GameState['customers'][number] }) {
  const command = useGame((s) => s.command)
  const dated = c.skuIds.some((id) => g.skus[id]?.shelfDays)
  if (!dated) return <span className="text-slate-400">—（期限なし）</span>
  const rule = c.rule ?? 'fefo'
  return (
    <select value={rule} disabled={c.status !== 'active'} onChange={(e) => command({ type: 'allocRule', customerId: c.id, rule: e.target.value as 'fifo' | 'fefo' })} className="rounded border border-slate-300 bg-white px-1 text-[11px]" title={RULE_NAME[rule]}>
      <option value="fefo">FEFO（期限順）</option>
      <option value="fifo">FIFO（入荷順）</option>
    </select>
  )
}

// ───────────── ユーザー・権限 ─────────────

export function Users({ g }: { g: GameState }) {
  const staff = g.staff.filter((w) => w.firedT === null && w.kind !== 'founder')
  const clients = g.customers.filter((c) => c.status === 'active')
  const accounts: [string, string, string, string][] = [
    ['admin', '社長', ROLE.owner.name, 'PC・すべて'],
    ['office01', '事務所', ROLE.office.name, 'PC'],
    ['leader01', '現場', ROLE.leader.name, 'PC・ハンディ'],
    ...staff.map((w): [string, string, string, string] => [`HT-${w.id.replace(/\D/g, '').padStart(3, '0')}`, w.name, ROLE.worker.name, DEVICE[deviceOf(g, w)].label]),
    ...clients.map((c): [string, string, string, string] => [`cl-${c.id}`, c.name, ROLE.client.name, '荷主ポータル（Web）']),
    ['api-carrier', 'こぐま便・ハヤテ運輸', ROLE.carrier.name, 'データ連携（API）'],
  ]
  const roles = ['owner', 'office', 'leader'] as const
  return (
    <div className="grid grid-cols-[1fr_1.1fr] gap-4">
      <div>
        <b className="text-xs">ユーザー一覧</b>
        <Table head={['ユーザー ID', '名前', '権限グループ', '使う端末']} rows={accounts.map((a) => [<span className="font-mono">{a[0]}</span>, a[1], a[2], a[3]])} />
      </div>
      <div>
        <b className="text-xs">権限グループ × 画面</b>
        <Table
          head={['画面', ...roles.map((r) => ROLE[r].name)]}
          rows={ALL_ITEMS.map((it) => [
            <span>
              <span className="font-mono text-slate-400">{it.code}</span> {it.label}
            </span>,
            ...roles.map((r) => (ACCESS[r].includes(it.id) ? <b className="text-emerald-700">○</b> : <span className="text-slate-300">×</span>)),
          ])}
        />
        <p className="mt-2 text-[11px] leading-relaxed text-slate-500">
          作業員はハンディの画面だけ、荷主は自分の会社の在庫と出荷だけ、運送会社は送り状のデータだけ。見せる範囲を絞るのは、間違った操作を防ぐためと、ほかの荷主の情報を守るためです。この表はゲームの説明用で、ここでは変更できません。
        </p>
      </div>
    </div>
  )
}
