/**
 * 資金調達（docs/06 §4）。倒産は、全部の手段を使っても払えない時だけ。
 * 借りるほど返済と利息が重くなることを、財務の画面で見せる。
 */
import { config, DAY } from './config'
import { addLoan } from './finance'
import { cash, post } from './ledger'
import { card, notify } from './notify'
import type { FundKind, GameState } from './types'
import { monthKey } from './calendar'

const F = config.funding

export function emptyFunding(): GameState['funding'] {
  return { credit: F.creditStart, reschedUntilT: null, reschedUsed: 0, founderSavings: F.founderSavings }
}

export function grade(credit: number): string {
  return credit >= 80 ? 'S' : credit >= 65 ? 'A' : credit >= 50 ? 'B' : credit >= 35 ? 'C' : credit >= 20 ? 'D' : 'E'
}

export function changeCredit(s: GameState, d: number): void {
  s.funding.credit = Math.max(0, Math.min(100, s.funding.credit + d))
}

export function reschedActive(s: GameState): boolean {
  return s.funding.reschedUntilT !== null && s.time < s.funding.reschedUntilT
}

/** 最近 n か月（締めた月）の売上の平均 */
export function avgRevenue(s: GameState, n: number): number {
  const months = s.months.slice(-n).map((m) => m.month)
  if (months.length === 0) return 0
  const set = new Set(months)
  let r = 0
  for (const e of s.ledger) {
    if (!set.has(monthKey(e.t))) continue
    for (const l of e.lines) if (l.account.startsWith('rev')) r += l.credit - l.debit
  }
  return r / months.length
}

function balanceOf(s: GameState, kinds: string[]): number {
  return s.loans.filter((l) => kinds.includes(l.kind ?? 'start')).reduce((a, l) => a + l.balance, 0)
}

export type FundOption = {
  kind: FundKind
  name: string
  /** 今使える最大額（リスケは 0。止まる返済額を note に） */
  max: number
  ok: boolean
  why: string
  terms: string
  learn: string
}

const round100k = (x: number) => Math.max(0, Math.floor(x / 100_000) * 100_000)

export function fundOptions(s: GameState): FundOption[] {
  const f = s.funding
  const g = grade(f.credit)
  const resched = reschedActive(s)
  const avg = avgRevenue(s, F.bank.revenueMonths)
  const bankRate = F.bank.rate[g]
  const bankMax = round100k(avg * F.bank.multiple * (f.credit / 50) - balanceOf(s, ['bank', 'emergency']))
  const gMax = round100k(Math.min(F.guarantee.max, avg * F.guarantee.multiple) - balanceOf(s, ['guarantee']))
  const unpaid = s.invoices.filter((i) => i.paidT === null && !i.factored).reduce((a, i) => a + i.amount, 0)
  const bizMax = round100k(Math.min(F.business.max, Math.max(500_000, avg)) - balanceOf(s, ['business']))
  const repayPerMonth = s.loans.filter((l) => l.balance > 0 && (l.kind === 'bank' || l.kind === 'guarantee' || l.kind === 'start' || l.kind === 'emergency' || !l.kind)).reduce((a, l) => a + Math.min(l.balance, l.monthlyPrincipal), 0)
  return [
    {
      kind: 'bank', name: '銀行の追加融資', max: bankMax,
      ok: !resched && f.credit >= F.bank.minCredit && bankMax > 0 && avg > 0,
      why: resched ? 'リスケ中は新しく貸してもらえません' : f.credit < F.bank.minCredit ? `信用が ${g} なので断られました（C 以上が必要）` : avg <= 0 ? 'まだ売上の実績がありません' : bankMax <= 0 ? '今の売上では、これ以上は貸せないそうです' : '',
      terms: bankRate ? `年${(bankRate * 100).toFixed(1)}%・${F.bank.months}回払い（信用 ${g}）` : '―',
      learn: '貸せる額は売上の実績と信用で決まる。ちゃんと返してきた会社ほど、安く多く借りられる。',
    },
    {
      kind: 'guarantee', name: '保証付きの融資', max: gMax,
      ok: !resched && f.credit >= F.guarantee.minCredit && gMax > 0 && avg > 0,
      why: resched ? 'リスケ中は新しく借りられません' : f.credit < F.guarantee.minCredit ? `信用が ${g} なので保証が付きません` : avg <= 0 ? 'まだ売上の実績がありません' : gMax <= 0 ? '保証の枠を使い切っています' : '',
      terms: `年${F.guarantee.rate * 100}%＋保証料 年${F.guarantee.feeRate * 100}%・${F.guarantee.months}回払い`,
      learn: '公的な保証機関が「返せなかったら代わりに払う」と保証することで、実績の少ない会社でも借りやすくなる。代わりに保証料がかかる。',
    },
    {
      kind: 'founder', name: '社長からの借入', max: round100k(f.founderSavings),
      ok: f.founderSavings >= 100_000,
      why: f.founderSavings < 100_000 ? '社長の貯金はもう残っていません' : '',
      terms: `利息なし・返すのは自由（社長の貯金 残り ${f.founderSavings.toLocaleString()}円）`,
      learn: '社長個人のお金を会社に貸す（帳簿では「役員借入金」という負債）。会社のお金と個人のお金は別物。',
    },
    {
      kind: 'factoring', name: 'ファクタリング（請求書を早めに現金に）', max: Math.floor(unpaid * F.factoring.advance),
      ok: unpaid > 0,
      why: unpaid <= 0 ? 'まだ入金されていない請求書がありません' : '',
      terms: `未入金の請求書 ${unpaid.toLocaleString()}円を ${(F.factoring.advance * 100).toFixed(0)}% で売る（手数料 ${((1 - F.factoring.advance) * 100).toFixed(0)}%）`,
      learn: '売上はあるのに入金が先 → 現金がない（黒字倒産）時の手。手数料は高いので、何度も使うと利益が削られる。',
    },
    {
      kind: 'reschedule', name: 'リスケ（返済を待ってもらう）', max: 0,
      ok: !resched && repayPerMonth > 0,
      why: resched ? 'もうリスケ中です' : repayPerMonth <= 0 ? '返している借入がありません' : '',
      terms: `銀行の元本返済（月 ${repayPerMonth.toLocaleString()}円）を ${F.reschedule.months}か月止める。信用 ${F.reschedule.credit}`,
      learn: '一時しのぎにはなるが、銀行からの信用を大きく失い、その間は新しく借りられない。利息は払い続ける。',
    },
    {
      kind: 'business', name: 'ビジネスローン', max: bizMax,
      ok: bizMax > 0,
      why: bizMax <= 0 ? '枠を使い切っています' : '',
      terms: `年${F.business.rate * 100}%・${F.business.months}回払い。すぐ借りられる。信用 ${F.business.credit}`,
      learn: '審査が早く誰でも借りやすいが、利息がとても高い。これに頼り始めると、利息で利益が消えていく。',
    },
  ]
}

/** 資金調達を実行。amount は借りる額（ファクタリング・リスケは無視） */
export function fund(s: GameState, kind: FundKind, amount: number): { ok: boolean; msg?: string } {
  const opt = fundOptions(s).find((o) => o.kind === kind)!
  if (!opt.ok) return { ok: false, msg: opt.why }
  const amt = kind === 'factoring' || kind === 'reschedule' ? 0 : Math.min(opt.max, Math.max(100_000, Math.ceil(amount / 100_000) * 100_000))
  switch (kind) {
    case 'bank': {
      const rate = F.bank.rate[grade(s.funding.credit)]
      addLoan(s, '銀行の追加融資', amt, rate, F.bank.months).kind = 'bank'
      notify(s, `銀行から ${amt.toLocaleString()}円を借りました（年${(rate * 100).toFixed(1)}%）`, 'warn')
      break
    }
    case 'guarantee': {
      const l = addLoan(s, '保証付きの融資', amt, F.guarantee.rate, F.guarantee.months)
      l.kind = 'guarantee'
      l.feeRate = F.guarantee.feeRate
      notify(s, `保証付きの融資で ${amt.toLocaleString()}円を借りました（保証料 年${F.guarantee.feeRate * 100}%）`, 'warn')
      break
    }
    case 'founder': {
      post(s, `社長から借入（${(amt / 10000).toLocaleString()}万円）`, [['cash', amt, 0], ['officerLoan', 0, amt]], { cf: 'financing', tag: '借入' })
      s.funding.founderSavings -= amt
      notify(s, `社長の貯金から ${amt.toLocaleString()}円を会社に貸しました（役員借入金）`, 'warn')
      card(s, 'officerLoan')
      break
    }
    case 'factoring': {
      const invs = s.invoices.filter((i) => i.paidT === null && !i.factored)
      const total = invs.reduce((a, i) => a + i.amount, 0)
      const got = Math.floor(total * F.factoring.advance)
      post(s, `ファクタリング：請求書 ${invs.length}枚を売却`, [['cash', got, 0], ['expFactoring', total - got, 0], ['ar', 0, total]], { cf: 'operating', tag: 'ファクタリング' })
      for (const i of invs) i.factored = true
      notify(s, `請求書 ${total.toLocaleString()}円 を売って ${got.toLocaleString()}円 を受け取りました（手数料 ${(total - got).toLocaleString()}円）`, 'warn')
      card(s, 'factoring')
      break
    }
    case 'reschedule': {
      s.funding.reschedUntilT = s.time + Math.round(F.reschedule.months * 30.4 * DAY)
      s.funding.reschedUsed++
      changeCredit(s, F.reschedule.credit)
      notify(s, `銀行と相談して、元本の返済を ${F.reschedule.months}か月止めてもらいました（リスケ）。信用が下がりました`, 'warn')
      card(s, 'reschedule')
      break
    }
    case 'business': {
      addLoan(s, 'ビジネスローン', amt, F.business.rate, F.business.months).kind = 'business'
      changeCredit(s, F.business.credit)
      notify(s, `ビジネスローンで ${amt.toLocaleString()}円を借りました（年${F.business.rate * 100}%）`, 'bad')
      break
    }
  }
  if (s.phase === 'shortage' && cash(s) >= 0) {
    s.phase = 'running'
    notify(s, '資金ショートを乗り切りました', 'good')
  }
  return { ok: true }
}

/** 社長への返済 */
export function repayFounder(s: GameState, amount: number): { ok: boolean; msg?: string } {
  const owed = officerLoanBalance(s)
  const amt = Math.min(owed, Math.floor(amount), Math.max(0, cash(s)))
  if (amt <= 0) return { ok: false, msg: owed <= 0 ? '社長からの借入はありません' : '現金が足りません' }
  post(s, `社長へ返済（${(amt / 10000).toLocaleString()}万円）`, [['officerLoan', amt, 0], ['cash', 0, amt]], { cf: 'financing', tag: '借入の返済' })
  s.funding.founderSavings += amt
  notify(s, `社長へ ${amt.toLocaleString()}円を返しました`, 'info')
  return { ok: true }
}

export function officerLoanBalance(s: GameState): number {
  let b = 0
  for (const e of s.ledger) for (const l of e.lines) if (l.account === 'officerLoan') b += l.credit - l.debit
  return b
}

/** 資金ショートの時、自動で使える手段を安い順に使う（自動プレイヤー用） */
export function autoFund(s: GameState): boolean {
  const order: FundKind[] = ['founder', 'bank', 'guarantee', 'factoring', 'business', 'reschedule']
  for (const k of order) {
    if (cash(s) >= 0) break
    const o = fundOptions(s).find((x) => x.kind === k)!
    if (!o.ok) continue
    fund(s, k, Math.min(o.max, -cash(s) + 500_000))
  }
  if (cash(s) >= 0 && s.phase === 'shortage') s.phase = 'running'
  return cash(s) >= 0
}

/** 月末：信用の更新 */
export function monthlyCredit(s: GameState, profit: number): void {
  changeCredit(s, profit > 0 ? F.credit.profitMonth : F.credit.lossMonth)
}
