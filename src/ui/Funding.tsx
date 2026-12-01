/** 資金調達（docs/06 §4）：財務パネルと資金ショートの画面で使う */
import { useState } from 'react'
import { config } from '../sim/config'
import { fundOptions, grade, officerLoanBalance, reschedActive } from '../sim/funding'
import { cash } from '../sim/ledger'
import { monthlyOutflow } from '../sim/advice'
import type { GameState } from '../sim/types'
import { useGame } from '../game/store'
import { Btn, Stat, Term, yen } from './common'

const GRADE_TONE: Record<string, 'good' | 'warn' | 'bad' | undefined> = { S: 'good', A: 'good', B: undefined, C: 'warn', D: 'bad', E: 'bad' }

export function FundingView({ g, compact = false }: { g: GameState; compact?: boolean }) {
  const command = useGame((s) => s.command)
  const say = useGame((s) => s.say)
  const opts = fundOptions(g)
  const c = cash(g)
  const need = Math.max(0, -c)
  const [amounts, setAmounts] = useState<Record<string, number>>({})
  const officer = officerLoanBalance(g)
  const gr = grade(g.funding.credit)
  const debt = g.loans.reduce((a, l) => a + l.balance, 0) + officer
  const monthlyDebt = g.loans.reduce((a, l) => a + (l.balance > 0 ? Math.min(l.balance, l.monthlyPrincipal) + (l.balance * l.annualRate) / 12 : 0), 0)
  return (
    <div>
      {!compact && (
        <div className="mb-3 grid grid-cols-4 gap-3">
          <Stat label={<><Term k="信用" />（銀行から見た評価）</>} value={`${gr}（${Math.round(g.funding.credit)}）`} sub="黒字の月 +2・赤字 −1・ショート −10" tone={GRADE_TONE[gr]} />
          <Stat label="借りているお金の合計" value={yen(debt)} sub={officer > 0 ? `うち社長から ${yen(officer)}` : undefined} />
          <Stat label="毎月の返済＋利息" value={yen(monthlyDebt)} sub={`出ていくお金の ${Math.round((monthlyDebt / Math.max(1, monthlyOutflow(g))) * 100)}%`} tone={monthlyDebt > monthlyOutflow(g) * 0.3 ? 'warn' : undefined} />
          <Stat label="社長の個人の貯金" value={yen(g.funding.founderSavings)} sub={reschedActive(g) ? 'リスケ中（新しい融資は不可）' : undefined} />
        </div>
      )}
      <div className="grid grid-cols-2 gap-2">
        {opts.map((o) => {
          const def = Math.min(o.max, Math.max(100_000, Math.ceil((need + 300_000) / 100_000) * 100_000))
          const amt = Math.min(o.max, amounts[o.kind] ?? def)
          const takesAmount = o.kind !== 'factoring' && o.kind !== 'reschedule'
          return (
            <div key={o.kind} className={`rounded-xl p-3 ring-1 ${o.ok ? 'bg-white ring-slate-200' : 'bg-slate-50 ring-slate-100'}`}>
              <div className="flex items-baseline justify-between">
                <b className={`text-sm ${o.ok ? '' : 'text-slate-400'}`}>{o.name}</b>
                {o.max > 0 && <span className="num text-xs text-slate-500">最大 {yen(o.max)}</span>}
              </div>
              <div className="mt-0.5 text-[11px] text-slate-500">{o.terms}</div>
              {!compact && <div className="mt-1 text-[11px] leading-relaxed text-slate-600">{o.learn}</div>}
              {o.ok ? (
                <div className="mt-2 flex items-center gap-2">
                  {takesAmount && (
                    <input
                      type="range" min={100_000} max={Math.max(100_000, o.max)} step={100_000} value={amt}
                      onChange={(e) => setAmounts({ ...amounts, [o.kind]: Number(e.target.value) })}
                      className="flex-1"
                    />
                  )}
                  <Btn small kind={o.kind === 'business' || o.kind === 'reschedule' ? 'danger' : 'good'} onClick={() => command({ type: 'fund', kind: o.kind, amount: amt }).ok && say(`${o.name}を使いました`)}>
                    {takesAmount ? `${yen(amt)} 借りる` : o.kind === 'factoring' ? '請求書を売る' : '銀行に頼む'}
                  </Btn>
                </div>
              ) : (
                <div className="mt-2 text-[11px] text-rose-500">{o.why}</div>
              )}
            </div>
          )
        })}
      </div>
      {!compact && officer > 0 && (
        <div className="mt-3 flex items-center justify-between rounded-xl bg-white p-3 text-sm ring-1 ring-slate-200">
          <span>
            社長からの借入 <b>{yen(officer)}</b> を返す（利息なし・いつでも）
          </span>
          <Btn small kind="ghost" disabled={c <= 0} onClick={() => command({ type: 'repayFounder', amount: Math.min(officer, Math.max(0, c - monthlyOutflow(g))) }).ok && say('社長へ返しました')}>
            来月分を残して返す
          </Btn>
        </div>
      )}
      {!compact && (
        <p className="mt-2 text-[11px] text-slate-500">
          金額や金利は学習用の仮設定です。銀行の融資枠は「最近3か月の売上平均 × {config.funding.bank.multiple} × 信用」で決まります。
        </p>
      )}
    </div>
  )
}
