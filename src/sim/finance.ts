/** 毎月のお金：固定費・人件費・減価償却・借入・決算・資金ショート */
import { config, DAY } from './config'
import { daysInMonth, monthKey, toDate } from './calendar'
import { balances, cash, plForRange, post } from './ledger'
import { card, notify } from './notify'
import { schedule } from './queue'
import type { GameState, Loan } from './types'
import { payroll } from './staff'
import { MODULE_IDS, monthlyFee, subscribed } from './wms'

export function monthStartT(s: GameState): number {
  const g = toDate(s.time)
  return (g.day - (g.d - 1)) * DAY
}

export function addLoan(s: GameState, name: string, amount: number, annualRate: number, months: number): Loan {
  const loan: Loan = {
    id: `L${s.idSeq++}`, name, principal: amount, balance: amount, annualRate,
    monthlyPrincipal: Math.ceil(amount / months), startT: s.time,
  }
  s.loans.push(loan)
  post(s, `${name}（${(amount / 10000).toLocaleString()}万円）`, [['cash', amount, 0], ['loan', 0, amount]], { cf: 'financing', tag: '借入' })
  return loan
}

/** 25日：役員報酬 */
export function payday(s: GameState): void {
  const p = config.staff.founder.pay
  post(s, '役員報酬（社長の給料）', [['expOfficerPay', p, 0], ['cash', 0, p]], { tag: '役員報酬' })
  card(s, 'payday')
}

/** 月末に払う物と、現金が出ない費用（減価償却） */
/** 冷凍冷蔵庫の毎月の費用（建てた部屋の数 × 月額。ADR-0058） */
export function coldMonthly(s: GameState): number {
  const n = s.layout.rackSpots.filter((sp) => sp.zone).length
  return Math.round(n / config.equipment.cold.spots) * config.equipment.cold.monthly
}

export function monthEndCosts(s: GameState): void {
  const c = config
  const wh = c.warehouses.find((w) => w.id === s.company.warehouseId)!
  const rent = wh.rent + s.company.expansions * c.expansion.rent
  post(s, '倉庫の家賃', [['expRent', rent, 0], ['cash', 0, rent]], { tag: '家賃' })
  const m = c.monthlyCosts
  post(s, '水道光熱費', [['expUtilities', m.utilities, 0], ['cash', 0, m.utilities]], { tag: '経費' })
  post(s, 'システム利用料（会計・メールなど）', [['expSystem', m.system, 0], ['cash', 0, m.system]], { tag: '経費' })
  const cold = coldMonthly(s)
  if (cold > 0) post(s, '冷凍冷蔵庫の電気代・保守', [['expUtilities', cold, 0], ['cash', 0, cold]], { tag: '経費' })
  const fee = monthlyFee(s)
  if (fee > 0) {
    const names = MODULE_IDS.filter((id) => subscribed(s, id)).map((id) => c.wms.modules[id].short)
    post(s, `WMS の月額（${names.join('・')}）`, [['expSystem', fee, 0], ['cash', 0, fee]], { tag: 'WMS の月額' })
  }
  post(s, '保険・管理費', [['expInsurance', m.insurance, 0], ['cash', 0, m.insurance]], { tag: '経費' })

  const p = payroll(s, monthStartT(s), s.time + 30)
  const founderSocial = c.staff.founder.socialInsurance
  if (p.salary + p.overtime > 0)
    post(s, `従業員の給料${p.overtime > 0 ? `（残業代 ${p.overtime.toLocaleString()}円を含む）` : ''}`, [['expSalary', p.salary + p.overtime, 0], ['cash', 0, p.salary + p.overtime]], { tag: '給料' })
  post(s, '社会保険などの会社負担', [['expSocial', founderSocial + p.social, 0], ['cash', 0, founderSocial + p.social]], { tag: '社会保険' })

  // 減価償却（定額法・月割り。買った月から）
  let dep = 0
  for (const a of s.assets) {
    const left = a.cost - a.depreciated
    if (left <= 0) continue
    const amt = Math.min(left, Math.floor(a.cost / a.lifeMonths))
    a.depreciated += amt
    dep += amt
  }
  if (dep > 0) {
    post(s, '減価償却（設備の価値が少し減った分を費用に）', [['expDepreciation', dep, 0], ['accumDep', 0, dep]], { tag: '減価償却' })
    card(s, 'depreciation')
  }

  // 借入：利息は費用、元本の返済は費用ではない
  // リスケ中は、銀行系（ビジネスローン以外）の元本返済を止める。利息は払う
  const resched = s.funding.reschedUntilT !== null && s.time < s.funding.reschedUntilT
  for (const l of s.loans) {
    if (l.balance <= 0) continue
    const interest = Math.floor((l.balance * l.annualRate) / 12)
    post(s, `${l.name}の利息`, [['expInterest', interest, 0], ['cash', 0, interest]], { tag: '支払利息' })
    if (l.feeRate) {
      const g = Math.floor((l.balance * l.feeRate) / 12)
      post(s, `${l.name}の保証料`, [['expGuarantee', g, 0], ['cash', 0, g]], { tag: '保証料' })
    }
    if (resched && l.kind !== 'business') continue
    const repay = Math.min(l.balance, l.monthlyPrincipal)
    post(s, `${l.name}の元本返済`, [['loan', repay, 0], ['cash', 0, repay]], { cf: 'financing', tag: '借入の返済' })
    l.balance -= repay
    card(s, 'loanRepay')
  }
}

/** 決算（12か月ごと）：法人税等を計上し、2か月後に払う（ADR-0011 で簡略化） */
export function fiscalYearEnd(s: GameState): void {
  const g = toDate(s.time)
  const monthsSince = (g.y * 12 + g.m) - (toDate(s.fiscal.startT).y * 12 + toDate(s.fiscal.startT).m) + 1
  if (monthsSince < config.finance.fiscalMonths) return
  const pl = plForRange(s, s.fiscal.startT, s.time + 1)
  const tax = Math.floor(Math.max(0, pl.profit) * config.finance.corporateTaxRate) + config.finance.perCapitaTax
  post(s, `第${s.fiscal.year}期の法人税等`, [['expTax', tax, 0], ['taxPayable', 0, tax]], { tag: '法人税等' })
  const total = g.y * 12 + (g.m - 1) + config.finance.taxPayMonthsAfter
  const ny = Math.floor(total / 12)
  const nm = (total % 12) + 1
  const dueDay = Math.round((Date.UTC(ny, nm - 1, daysInMonth(ny, nm)) - Date.UTC(config.start.date.y, config.start.date.m - 1, config.start.date.d)) / 86400000)
  schedule(s, dueDay * DAY + 12 * 3600, 'taxDue', { amount: tax, year: s.fiscal.year })
  notify(s, `第${s.fiscal.year}期の決算：利益 ${pl.profit.toLocaleString()}円、法人税等 ${tax.toLocaleString()}円（${config.finance.taxPayMonthsAfter}か月後に払う）`, 'info')
  card(s, 'tax')
  s.fiscal = { startT: s.time + 31, year: s.fiscal.year + 1 }
}

export function payTax(s: GameState, amount: number, year: number): void {
  const owed = balances(s).taxPayable
  const amt = Math.min(owed, amount)
  if (amt > 0) post(s, `第${year}期の法人税等を納付`, [['taxPayable', amt, 0], ['cash', 0, amt]], { tag: '税金の納付' })
}

/** 現金がマイナスになっていたら資金ショート */
export function checkShortage(s: GameState): void {
  if (s.phase !== 'running') return
  if (cash(s) >= 0) return
  s.phase = 'shortage'
  s.company.shortageCount++
  s.funding.credit = Math.max(0, s.funding.credit + config.funding.credit.shortage)
  notify(s, `資金ショート！ 現金が ${cash(s).toLocaleString()}円 になりました`, 'bad')
  card(s, 'cashShortage')
}

export function emergencyLimit(s: GameState): number {
  const e = config.finance.emergencyLoan
  if (s.company.emergencyUsed || s.company.shortageCount >= 2) return 0
  const months = s.months.slice(-e.revenueMonths)
  const revs = months.map((m) => plForMonthRevenue(s, m.month))
  const avg = revs.length ? revs.reduce((a, b) => a + b, 0) / revs.length : 0
  return Math.min(e.max, Math.floor((avg * e.multiple) / 100000) * 100000)
}

function plForMonthRevenue(s: GameState, month: string): number {
  let r = 0
  for (const e of s.ledger) {
    if (monthKey(e.t) !== month) continue
    for (const l of e.lines) if (l.account.startsWith('rev')) r += l.credit - l.debit
  }
  return r
}
