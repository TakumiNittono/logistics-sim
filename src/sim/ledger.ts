/**
 * 会計（複式簿記）。記録するのは仕訳だけ。PL・BS・CF は仕訳から毎回集計する（ADR-0005）。
 */
import { dayStartOf, monthKey } from './calendar'
import type { AccountId, CfCategory, GameState, JournalEntry, JournalLine } from './types'

export type AccountKind = 'asset' | 'liability' | 'equity' | 'revenue' | 'expense'

export const ACCOUNTS: Record<AccountId, { name: string; kind: AccountKind; term?: string }> = {
  cash: { name: '現金預金', kind: 'asset' },
  unbilledAR: { name: '未請求売掛金', kind: 'asset', term: '未請求売掛金' },
  ar: { name: '売掛金', kind: 'asset', term: '売掛金' },
  deposit: { name: '差入保証金（敷金）', kind: 'asset', term: '敷金' },
  equipment: { name: '器具備品', kind: 'asset', term: '固定資産' },
  software: { name: 'ソフトウェア', kind: 'asset', term: '固定資産' },
  accumDep: { name: '減価償却累計額', kind: 'asset', term: '減価償却' },
  loan: { name: '借入金', kind: 'liability', term: '借入金' },
  officerLoan: { name: '役員借入金', kind: 'liability', term: '役員借入金' },
  taxPayable: { name: '未払法人税等', kind: 'liability' },
  capital: { name: '資本金', kind: 'equity', term: '資本金' },
  revBase: { name: '基本料収入', kind: 'revenue' },
  revInbound: { name: '入荷料収入', kind: 'revenue' },
  revStorage: { name: '保管料収入', kind: 'revenue' },
  revPickPack: { name: '出荷作業料収入', kind: 'revenue' },
  revReturn: { name: '返品処理料収入', kind: 'revenue' },
  expOpening: { name: '開業費', kind: 'expense' },
  expRent: { name: '地代家賃', kind: 'expense' },
  expOfficerPay: { name: '役員報酬', kind: 'expense' },
  expSalary: { name: '給料手当', kind: 'expense' },
  expSocial: { name: '法定福利費', kind: 'expense', term: '法定福利費' },
  expRecruit: { name: '採用費', kind: 'expense' },
  expUtilities: { name: '水道光熱費', kind: 'expense' },
  expSystem: { name: '通信・システム費', kind: 'expense' },
  expInsurance: { name: '保険・管理費', kind: 'expense' },
  expSupplies: { name: '消耗品費', kind: 'expense' },
  expDepreciation: { name: '減価償却費', kind: 'expense', term: '減価償却' },
  expInterest: { name: '支払利息', kind: 'expense' },
  expGuarantee: { name: '信用保証料', kind: 'expense' },
  expFactoring: { name: 'ファクタリング手数料', kind: 'expense', term: 'ファクタリング' },
  expMisship: { name: '誤出荷対応費', kind: 'expense' },
  expCompensation: { name: '商品弁償損', kind: 'expense' },
  expTax: { name: '法人税等', kind: 'expense' },
}

/** 固定費（売上や作業量に関係なく出ていく費用）。損益分岐点の説明に使う */
export const FIXED_EXPENSES: AccountId[] = [
  'expRent', 'expOfficerPay', 'expSalary', 'expSocial', 'expUtilities', 'expSystem', 'expInsurance', 'expDepreciation', 'expInterest', 'expGuarantee',
]

export class UnbalancedEntryError extends Error {}

export function post(
  s: GameState,
  memo: string,
  lines: Array<[AccountId, number, number]>,
  opts: { cf?: CfCategory; tag?: string } = {},
): JournalEntry | null {
  const ls: JournalLine[] = lines
    .filter(([, d, c]) => d !== 0 || c !== 0)
    .map(([account, debit, credit]) => ({ account, debit, credit }))
  if (ls.length === 0) return null
  let dr = 0
  let cr = 0
  for (const l of ls) {
    if (!Number.isInteger(l.debit) || !Number.isInteger(l.credit) || l.debit < 0 || l.credit < 0) {
      throw new UnbalancedEntryError(`金額は 0 以上の整数（${memo}）`)
    }
    dr += l.debit
    cr += l.credit
  }
  if (dr !== cr) throw new UnbalancedEntryError(`借方 ${dr} と貸方 ${cr} が一致しない（${memo}）`)
  const touchesCash = ls.some((l) => l.account === 'cash')
  const e: JournalEntry = {
    id: s.idSeq++,
    t: s.time,
    memo,
    lines: ls,
    cf: touchesCash ? (opts.cf ?? 'operating') : undefined,
    tag: opts.tag,
  }
  s.ledger.push(e)
  return e
}

/** 借方 − 貸方 */
function rawBalance(entries: JournalEntry[], filter?: (e: JournalEntry) => boolean): Record<AccountId, number> {
  const b = Object.fromEntries(Object.keys(ACCOUNTS).map((k) => [k, 0])) as Record<AccountId, number>
  for (const e of entries) {
    if (filter && !filter(e)) continue
    for (const l of e.lines) b[l.account] += l.debit - l.credit
  }
  return b
}

/** 科目の残高（資産・費用は借方、負債・純資産・収益は貸方をプラスで返す） */
export function balances(s: GameState, filter?: (e: JournalEntry) => boolean): Record<AccountId, number> {
  const raw = rawBalance(s.ledger, filter)
  const out = { ...raw }
  for (const [id, a] of Object.entries(ACCOUNTS) as [AccountId, (typeof ACCOUNTS)[AccountId]][]) {
    if (a.kind === 'liability' || a.kind === 'equity' || a.kind === 'revenue') out[id] = -raw[id]
  }
  return out
}

/**
 * 現金の残高。仕訳は足すだけ（消さない・書き換えない）なので、前に数えた所から先だけを足す。
 * 毎回全部の仕訳を数えると、長く遊ぶほど重くなる（出来事のたびに呼ばれる）。
 */
const cashMemo = new WeakMap<GameState, { ledger: JournalEntry[]; n: number; c: number }>()
export function cash(s: GameState): number {
  let m = cashMemo.get(s)
  if (!m || m.ledger !== s.ledger || m.n > s.ledger.length) {
    m = { ledger: s.ledger, n: 0, c: 0 }
    cashMemo.set(s, m)
  }
  for (let i = m.n; i < s.ledger.length; i++) for (const l of s.ledger[i].lines) if (l.account === 'cash') m.c += l.debit - l.credit
  m.n = s.ledger.length
  return m.c
}

export type PL = {
  revenue: { id: AccountId; name: string; amount: number }[]
  expenses: { id: AccountId; name: string; amount: number }[]
  totalRevenue: number
  totalExpense: number
  fixedCost: number
  variableCost: number
  profit: number
}

export function plFrom(b: Record<AccountId, number>): PL {
  const revenue: PL['revenue'] = []
  const expenses: PL['expenses'] = []
  for (const [id, a] of Object.entries(ACCOUNTS) as [AccountId, (typeof ACCOUNTS)[AccountId]][]) {
    if (a.kind === 'revenue') revenue.push({ id, name: a.name, amount: b[id] })
    if (a.kind === 'expense') expenses.push({ id, name: a.name, amount: b[id] })
  }
  const totalRevenue = revenue.reduce((x, r) => x + r.amount, 0)
  const totalExpense = expenses.reduce((x, r) => x + r.amount, 0)
  const fixedCost = expenses.filter((e) => FIXED_EXPENSES.includes(e.id)).reduce((x, r) => x + r.amount, 0)
  return { revenue, expenses, totalRevenue, totalExpense, fixedCost, variableCost: totalExpense - fixedCost, profit: totalRevenue - totalExpense }
}

export function plForMonth(s: GameState, month: string): PL {
  // 仕訳ごとに日付へ直すと重い（上のバーが 1 秒に 5 回呼ぶ）ので、月の始まりと終わりの時刻で比べる
  const [y, m] = month.split('-').map(Number)
  return plForRange(s, dayStartOf(y, m, 1), dayStartOf(m === 12 ? y + 1 : y, m === 12 ? 1 : m + 1, 1))
}

/** 確認用：以前の数え方（テストで新しい数え方と一致することを見る） */
export function plForMonthSlow(s: GameState, month: string): PL {
  return plFrom(balances(s, (e) => monthKey(e.t) === month))
}

export function plForRange(s: GameState, t0: number, t1: number): PL {
  return plFrom(balances(s, (e) => e.t >= t0 && e.t < t1))
}

export type BS = {
  assets: { id: AccountId; name: string; amount: number }[]
  liabilities: { id: AccountId; name: string; amount: number }[]
  equity: { id: string; name: string; amount: number }[]
  totalAssets: number
  totalLiabilities: number
  totalEquity: number
}

export function balanceSheet(s: GameState): BS {
  const b = balances(s)
  const pick = (kind: AccountKind) =>
    (Object.entries(ACCOUNTS) as [AccountId, (typeof ACCOUNTS)[AccountId]][])
      .filter(([, a]) => a.kind === kind)
      .map(([id, a]) => ({ id, name: a.name, amount: b[id] }))
  const assets = pick('asset')
  const liabilities = pick('liability')
  const pl = plFrom(b)
  const equity = [
    { id: 'capital', name: '資本金', amount: b.capital },
    { id: 'retained', name: '利益剰余金（これまでの利益の合計）', amount: pl.profit },
  ]
  const sum = (xs: { amount: number }[]) => xs.reduce((x, r) => x + r.amount, 0)
  return { assets, liabilities, equity, totalAssets: sum(assets), totalLiabilities: sum(liabilities), totalEquity: sum(equity) }
}

export type CF = { operating: number; investing: number; financing: number; net: number; opening: number; closing: number; items: { memo: string; amount: number; cf: CfCategory }[] }

/** 直接法のキャッシュフロー（現金が動いた仕訳を区分ごとに足すだけ） */
export function cashFlow(s: GameState, t0: number, t1: number): CF {
  let opening = 0
  const cf: CF = { operating: 0, investing: 0, financing: 0, net: 0, opening: 0, closing: 0, items: [] }
  const grouped = new Map<string, { memo: string; amount: number; cf: CfCategory }>()
  for (const e of s.ledger) {
    let d = 0
    for (const l of e.lines) if (l.account === 'cash') d += l.debit - l.credit
    if (d === 0) continue
    if (e.t < t0) {
      opening += d
      continue
    }
    if (e.t >= t1) continue
    const c = e.cf ?? 'operating'
    cf[c] += d
    const key = `${c}:${e.tag ?? e.memo}`
    const g = grouped.get(key) ?? { memo: e.tag ?? e.memo, amount: 0, cf: c }
    g.amount += d
    grouped.set(key, g)
  }
  cf.opening = opening
  cf.net = cf.operating + cf.investing + cf.financing
  cf.closing = opening + cf.net
  cf.items = [...grouped.values()].sort((a, b) => a.amount - b.amount)
  return cf
}
