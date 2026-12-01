/** 財務：概要（利益と現金のちがい）・PL・BS・CF・仕訳帳・借入 */
import { useState } from 'react'
import { DAY } from '../sim/config'
import { fmtDate, fmtMonth, monthKey, toDate } from '../sim/calendar'
import { FundingView } from './Funding'
import { ACCOUNTS, balanceSheet, balances, cash, cashFlow, plForMonth } from '../sim/ledger'
import type { GameState } from '../sim/types'
import { useGame } from '../game/store'
import { Bars, Section, Stat, Term, yen } from './common'

type Tab = 'overview' | 'pl' | 'bs' | 'cf' | 'journal' | 'loans'

export function FinancePanel() {
  const g = useGame((s) => s.game)!
  const [tab, setTab] = useState<Tab>('overview')
  const tabs: [Tab, React.ReactNode][] = [
    ['overview', '概要'],
    ['pl', <><Term k="PL" />（損益）</>],
    ['bs', <><Term k="BS" />（財産）</>],
    ['cf', <><Term k="CF" />（現金の動き）</>],
    ['journal', '仕訳帳'],
    ['loans', '借入・資金調達'],
  ]
  return (
    <div>
      <div className="mb-4 flex gap-1">
        {tabs.map(([id, label]) => (
          <button key={id} onClick={() => setTab(id)} className={`rounded-lg px-3 py-1.5 text-sm font-bold ${tab === id ? 'bg-slate-800 text-white' : 'text-slate-600 hover:bg-slate-100'}`}>
            {label}
          </button>
        ))}
      </div>
      {tab === 'overview' && <Overview g={g} />}
      {tab === 'pl' && <PLTable g={g} />}
      {tab === 'bs' && <BSView g={g} />}
      {tab === 'cf' && <CFView g={g} />}
      {tab === 'journal' && <Journal g={g} />}
      {tab === 'loans' && (
        <div className="flex flex-col gap-4">
          <FundingView g={g} />
          <Loans g={g} />
        </div>
      )}
    </div>
  )
}

function monthRange(key: string): [number, number] {
  const [y, m] = key.split('-').map(Number)
  const start = Date.UTC(y, m - 1, 1)
  const end = Date.UTC(y, m, 1)
  const base = Date.UTC(2027, 3, 1)
  return [((start - base) / 86400000) * DAY, ((end - base) / 86400000) * DAY]
}

function monthsSoFar(g: GameState): string[] {
  const out: string[] = []
  const first = toDate(0)
  const now = toDate(g.time)
  for (let y = first.y, m = first.m; y < now.y || (y === now.y && m <= now.m); m === 12 ? ((m = 1), y++) : m++) out.push(`${y}-${String(m).padStart(2, '0')}`)
  return out
}

/** 利益と現金の増減がちがう理由（その月の仕訳から正確に計算） */
function bridge(g: GameState, key: string) {
  const [t0, t1] = monthRange(key)
  const b = balances(g, (e) => e.t >= t0 && e.t < t1)
  const profit = Object.entries(ACCOUNTS).reduce((a, [id, ac]) => a + (ac.kind === 'revenue' ? b[id as keyof typeof b] : ac.kind === 'expense' ? -b[id as keyof typeof b] : 0), 0)
  return {
    profit,
    rows: [
      { label: '減価償却（現金が出ない費用）', value: -b.accumDep },
      { label: 'まだ入金されていない売上（売掛金の増加）', value: -(b.unbilledAR + b.ar) },
      { label: '設備・ソフトウェアの購入', value: -(b.equipment + b.software) },
      { label: '敷金の差し入れ', value: -b.deposit },
      { label: '借入（＋）・元本の返済（−）', value: b.loan },
      { label: '資本金の払い込み', value: b.capital },
      { label: 'まだ払っていない税金', value: b.taxPayable },
    ].filter((r) => r.value !== 0),
    cashChange: b.cash,
  }
}

function Overview({ g }: { g: GameState }) {
  const key = monthKey(g.time)
  const months = monthsSoFar(g).slice(-6)
  const pls = months.map((m) => ({ m, pl: plForMonth(g, m) }))
  const br = bridge(g, key)
  const bal = balances(g)
  // 日ごとの現金（直近 60 日）
  const series = (() => {
    const days = 60
    const today = Math.floor(g.time / DAY)
    const from = Math.max(0, today - days + 1)
    const byDay = new Map<number, number>()
    let c = 0
    for (const e of g.ledger) {
      for (const l of e.lines) if (l.account === 'cash') c += l.debit - l.credit
      byDay.set(Math.floor(e.t / DAY), c)
    }
    const out: { d: number; v: number }[] = []
    let last = 0
    for (let d = 0; d <= today; d++) {
      if (byDay.has(d)) last = byDay.get(d)!
      if (d >= from) out.push({ d, v: last })
    }
    return out
  })()
  return (
    <div className="grid grid-cols-[1.1fr_1fr] gap-6">
      <div>
        <div className="mb-4 grid grid-cols-3 gap-3">
          <Stat label="現金" value={yen(cash(g))} />
          <Stat label={<><Term k="未請求売掛金">未請求の売上</Term></>} value={yen(bal.unbilledAR)} sub="今月の作業分。月末に請求" />
          <Stat label={<><Term k="売掛金" />（請求済み・未入金）</>} value={yen(bal.ar)} />
        </div>
        <Section title="現金の動き（直近60日）">
          <CashLine data={series} />
        </Section>
        <Section title="月ごとの利益">
          <Bars data={pls.map(({ m, pl }) => ({ label: `${Number(m.slice(5))}月`, value: pl.profit }))} />
        </Section>
      </div>
      <Section title={`${fmtMonth(key)}：利益と現金の増え方は、なぜちがう？`}>
        <table className="num w-full text-sm">
          <tbody>
            <tr className="border-b border-slate-200">
              <td className="py-1.5 font-bold">今月の利益（PL）</td>
              <td className={`text-right font-bold ${br.profit < 0 ? 'text-rose-600' : ''}`}>{yen(br.profit)}</td>
            </tr>
            {br.rows.map((r) => (
              <tr key={r.label} className="border-b border-slate-100">
                <td className="py-1.5 text-slate-600">{r.label}</td>
                <td className={`text-right ${r.value < 0 ? 'text-rose-600' : 'text-emerald-700'}`}>
                  {r.value > 0 ? '＋' : ''}
                  {yen(r.value)}
                </td>
              </tr>
            ))}
            <tr>
              <td className="py-2 font-bold">今月の現金の増減</td>
              <td className={`text-right text-lg font-black ${br.cashChange < 0 ? 'text-rose-600' : 'text-emerald-700'}`}>{yen(br.cashChange)}</td>
            </tr>
          </tbody>
        </table>
        <p className="mt-2 text-xs leading-relaxed text-slate-500">
          利益は「稼いだ − 使った」、現金は「入った − 出た」。売上はまだ入金されていなかったり、設備や返済は利益に関係なく現金を減らしたりするので、2つはずれます。黒字でも現金が足りなくなるのはこのためです。
        </p>
      </Section>
    </div>
  )
}

function CashLine({ data }: { data: { d: number; v: number }[] }) {
  if (data.length < 2) return <p className="text-sm text-slate-500">まだデータがありません。</p>
  const w = 520
  const h = 120
  const min = Math.min(0, ...data.map((x) => x.v))
  const max = Math.max(...data.map((x) => x.v), 1)
  const X = (i: number) => (i / (data.length - 1)) * w
  const Y = (v: number) => h - ((v - min) / (max - min)) * (h - 10) - 5
  const path = data.map((p, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)},${Y(p.v).toFixed(1)}`).join(' ')
  return (
    <svg viewBox={`0 0 ${w} ${h + 16}`} className="w-full">
      {min < 0 && <line x1={0} x2={w} y1={Y(0)} y2={Y(0)} stroke="#f43f5e" strokeDasharray="4 3" strokeWidth={1} />}
      <path d={`${path} L${w},${h} L0,${h} Z`} fill="#0ea5e922" />
      <path d={path} fill="none" stroke="#0284c7" strokeWidth={2} />
      <text x={0} y={h + 14} fontSize={11} fill="#64748b">
        {fmtDate(data[0].d * DAY)}
      </text>
      <text x={w} y={h + 14} fontSize={11} fill="#64748b" textAnchor="end">
        {fmtDate(data[data.length - 1].d * DAY)}
      </text>
      <text x={w} y={12} fontSize={11} fill="#0f172a" textAnchor="end">
        {yen(data[data.length - 1].v)}
      </text>
    </svg>
  )
}

function PLTable({ g }: { g: GameState }) {
  const months = monthsSoFar(g).slice(-6)
  const pls = months.map((m) => plForMonth(g, m))
  const rows = pls[0]
  return (
    <div>
      <table className="num w-full text-sm">
        <thead>
          <tr className="text-left text-xs text-slate-500">
            <th className="py-1">科目</th>
            {months.map((m) => (
              <th key={m} className="py-1 text-right">
                {Number(m.slice(5))}月{m === monthKey(g.time) ? '（途中）' : ''}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          <tr className="bg-sky-50 font-bold">
            <td className="py-1">売上</td>
            {pls.map((p, i) => (
              <td key={i} className="text-right">
                {yen(p.totalRevenue)}
              </td>
            ))}
          </tr>
          {rows.revenue.map((r, ri) => (
            <tr key={r.id} className="text-slate-600">
              <td className="py-0.5 pl-4">{r.name}</td>
              {pls.map((p, i) => (
                <td key={i} className="text-right">
                  {p.revenue[ri].amount ? yen(p.revenue[ri].amount) : '−'}
                </td>
              ))}
            </tr>
          ))}
          <tr className="bg-rose-50 font-bold">
            <td className="py-1">費用</td>
            {pls.map((p, i) => (
              <td key={i} className="text-right">
                {yen(p.totalExpense)}
              </td>
            ))}
          </tr>
          {rows.expenses.map((r, ri) =>
            pls.some((p) => p.expenses[ri].amount) ? (
              <tr key={r.id} className="text-slate-600">
                <td className="py-0.5 pl-4">{r.name}</td>
                {pls.map((p, i) => (
                  <td key={i} className="text-right">
                    {p.expenses[ri].amount ? yen(p.expenses[ri].amount) : '−'}
                  </td>
                ))}
              </tr>
            ) : null,
          )}
          <tr className="border-t-2 border-slate-300 font-black">
            <td className="py-1.5">利益</td>
            {pls.map((p, i) => (
              <td key={i} className={`text-right ${p.profit < 0 ? 'text-rose-600' : 'text-emerald-700'}`}>
                {yen(p.profit)}
              </td>
            ))}
          </tr>
          <tr className="text-xs text-slate-500">
            <td className="py-1">
              うち<Term k="固定費" />
            </td>
            {pls.map((p, i) => (
              <td key={i} className="text-right">
                {yen(p.fixedCost)}
              </td>
            ))}
          </tr>
        </tbody>
      </table>
      <p className="mt-2 text-xs text-slate-500">売上は「作業した日」に計上します（入金された日ではありません）。借入の元本返済・設備の購入・敷金は費用ではないので、ここには出ません。</p>
    </div>
  )
}

function List({ items }: { items: { id: string; name: string; amount: number }[] }) {
  return (
    <table className="num w-full text-sm">
      <tbody>
        {items
          .filter((x) => x.amount !== 0)
          .map((x) => (
            <tr key={x.id} className="border-b border-slate-100">
              <td className="py-1 text-slate-600">{x.name}</td>
              <td className={`text-right ${x.amount < 0 ? 'text-rose-600' : ''}`}>{yen(x.amount)}</td>
            </tr>
          ))}
      </tbody>
    </table>
  )
}

function BSView({ g }: { g: GameState }) {
  const bs = balanceSheet(g)
  const ok = bs.totalAssets === bs.totalLiabilities + bs.totalEquity
  return (
    <div>
      <div className="grid grid-cols-2 gap-6">
        <div className="rounded-2xl bg-white p-4 ring-1 ring-slate-200">
          <div className="mb-2 flex justify-between font-bold">
            <span>資産（持っている物）</span>
            <span className="num">{yen(bs.totalAssets)}</span>
          </div>
          <List items={bs.assets} />
        </div>
        <div className="flex flex-col gap-4">
          <div className="rounded-2xl bg-white p-4 ring-1 ring-slate-200">
            <div className="mb-2 flex justify-between font-bold">
              <span>負債（返すお金）</span>
              <span className="num">{yen(bs.totalLiabilities)}</span>
            </div>
            <List items={bs.liabilities} />
          </div>
          <div className="rounded-2xl bg-white p-4 ring-1 ring-slate-200">
            <div className="mb-2 flex justify-between font-bold">
              <span>純資産（自分のお金）</span>
              <span className="num">{yen(bs.totalEquity)}</span>
            </div>
            <List items={bs.equity} />
          </div>
        </div>
      </div>
      <div className={`mt-3 rounded-xl px-4 py-2 text-sm font-bold ${ok ? 'bg-emerald-50 text-emerald-800' : 'bg-rose-50 text-rose-700'}`}>
        資産 {yen(bs.totalAssets)} ＝ 負債 {yen(bs.totalLiabilities)} ＋ 純資産 {yen(bs.totalEquity)} {ok ? '✓ 一致しています' : '✗ 一致していません'}
      </div>
      <p className="mt-2 text-xs text-slate-500">倉庫に預かっているお客さんの商品は、あなたの会社の物ではないので資産に入りません。</p>
    </div>
  )
}

function CFView({ g }: { g: GameState }) {
  const months = monthsSoFar(g)
  const [key, setKey] = useState(months[months.length - 1])
  const [t0, t1] = monthRange(key)
  const cf = cashFlow(g, t0, t1)
  const label = { operating: '営業（本業の出入り）', investing: '投資（設備・敷金）', financing: '財務（借入・返済・資本金）' }
  return (
    <div>
      <div className="mb-3 flex items-center gap-2 text-sm">
        月：
        <select className="rounded border border-slate-300 px-2 py-1" value={key} onChange={(e) => setKey(e.target.value)}>
          {months.map((m) => (
            <option key={m} value={m}>
              {fmtMonth(m)}
            </option>
          ))}
        </select>
      </div>
      <div className="grid grid-cols-4 gap-3">
        <Stat label="月初の現金" value={yen(cf.opening)} />
        <Stat label={label.operating} value={yen(cf.operating)} tone={cf.operating < 0 ? 'bad' : 'good'} />
        <Stat label={label.investing} value={yen(cf.investing)} tone={cf.investing < 0 ? 'bad' : 'good'} />
        <Stat label={label.financing} value={yen(cf.financing)} tone={cf.financing < 0 ? 'bad' : 'good'} />
      </div>
      <div className="mt-3 grid grid-cols-3 gap-4">
        {(['operating', 'investing', 'financing'] as const).map((c) => (
          <div key={c} className="rounded-xl bg-white p-3 ring-1 ring-slate-200">
            <div className="mb-1 text-xs font-bold text-slate-500">{label[c]}</div>
            <table className="num w-full text-sm">
              <tbody>
                {cf.items
                  .filter((x) => x.cf === c)
                  .map((x) => (
                    <tr key={x.memo}>
                      <td className="py-0.5 text-slate-600">{x.memo}</td>
                      <td className={`text-right ${x.amount < 0 ? 'text-rose-600' : 'text-emerald-700'}`}>{yen(x.amount)}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        ))}
      </div>
      <div className="mt-3 text-sm font-bold">
        月末の現金：{yen(cf.opening)} {cf.net >= 0 ? '＋' : '−'} {yen(Math.abs(cf.net))} ＝ {yen(cf.closing)}
      </div>
    </div>
  )
}

function Journal({ g }: { g: GameState }) {
  const [n, setN] = useState(60)
  const entries = g.ledger.slice(-n).reverse()
  return (
    <div>
      <p className="mb-2 text-xs text-slate-500">お金の動きはすべて、左（借方）と右（貸方）が同じ金額になる「仕訳」として自動で記録されます。PL・BS・CF はこの仕訳を集計したものです。</p>
      <table className="num w-full text-xs">
        <thead>
          <tr className="text-left text-slate-500">
            <th className="py-1">日時</th>
            <th>内容</th>
            <th>借方（左）</th>
            <th>貸方（右）</th>
          </tr>
        </thead>
        <tbody>
          {entries.map((e) => (
            <tr key={e.id} className="border-t border-slate-100 align-top">
              <td className="whitespace-nowrap py-1 pr-2 text-slate-500">{fmtDate(e.t)}</td>
              <td className="pr-2">{e.memo}</td>
              <td className="pr-2">
                {e.lines
                  .filter((l) => l.debit)
                  .map((l, i) => (
                    <div key={i}>
                      {ACCOUNTS[l.account].name} {yen(l.debit)}
                    </div>
                  ))}
              </td>
              <td>
                {e.lines
                  .filter((l) => l.credit)
                  .map((l, i) => (
                    <div key={i}>
                      {ACCOUNTS[l.account].name} {yen(l.credit)}
                    </div>
                  ))}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {n < g.ledger.length && (
        <button className="mt-2 text-sm text-sky-700 underline" onClick={() => setN(n + 100)}>
          もっと見る
        </button>
      )}
    </div>
  )
}

function Loans({ g }: { g: GameState }) {
  return (
    <table className="num w-full text-sm">
      <thead>
        <tr className="text-left text-xs text-slate-500">
          <th>借入</th>
          <th className="text-right">借りた額</th>
          <th className="text-right">残り</th>
          <th className="text-right">年利</th>
          <th className="text-right">毎月の元本返済</th>
          <th className="text-right">今の毎月の利息</th>
        </tr>
      </thead>
      <tbody>
        {g.loans.map((l) => (
          <tr key={l.id} className="border-t border-slate-100">
            <td className="py-1.5">{l.name}{l.feeRate ? `（保証料 年${(l.feeRate * 100).toFixed(1)}%）` : ''}</td>
            <td className="text-right">{yen(l.principal)}</td>
            <td className="text-right">{yen(l.balance)}</td>
            <td className="text-right">{(l.annualRate * 100).toFixed(1)}%</td>
            <td className="text-right">{yen(Math.min(l.balance, l.monthlyPrincipal))}</td>
            <td className="text-right">{yen(Math.floor((l.balance * l.annualRate) / 12))}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}
