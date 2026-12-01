import { useState, type ReactNode } from 'react'
import { GLOSSARY } from '../content/glossary'

export const yen = (n: number) => `${n < 0 ? '−' : ''}${Math.abs(Math.round(n)).toLocaleString('ja-JP')}円`
export const man = (n: number) => `${n < 0 ? '−' : ''}${(Math.abs(n) / 10000).toLocaleString('ja-JP', { maximumFractionDigits: 1 })}万円`
export const pct = (n: number) => `${(n * 100).toFixed(1)}%`

/** 専門用語：点線の下線。マウスを乗せると説明が出る */
export function Term({ k, children }: { k: string; children?: ReactNode }) {
  const [open, setOpen] = useState(false)
  const text = GLOSSARY[k]
  if (!text) return <>{children ?? k}</>
  return (
    <span className="relative inline-block" onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}>
      <span className="term">{children ?? k}</span>
      {open && (
        <span className="absolute left-1/2 top-full z-50 mt-1 w-64 -translate-x-1/2 rounded-lg bg-slate-800 px-3 py-2 text-xs font-normal leading-relaxed text-white shadow-xl">
          <b className="mb-0.5 block text-amber-300">{k}</b>
          {text}
        </span>
      )}
    </span>
  )
}

export function Btn({
  children, onClick, kind = 'primary', disabled, small, title,
}: { children: ReactNode; onClick?: () => void; kind?: 'primary' | 'ghost' | 'danger' | 'good'; disabled?: boolean; small?: boolean; title?: string }) {
  const base = 'inline-flex items-center justify-center gap-1 rounded-lg font-bold transition active:scale-[.98] disabled:cursor-not-allowed disabled:opacity-40'
  const size = small ? 'px-2.5 py-1 text-xs' : 'px-3.5 py-2 text-sm'
  const color = {
    primary: 'bg-sky-600 text-white hover:bg-sky-700 shadow-sm',
    good: 'bg-emerald-600 text-white hover:bg-emerald-700 shadow-sm',
    danger: 'bg-rose-600 text-white hover:bg-rose-700 shadow-sm',
    ghost: 'bg-white text-slate-700 ring-1 ring-slate-300 hover:bg-slate-50',
  }[kind]
  return (
    <button title={title} className={`${base} ${size} ${color}`} onClick={onClick} disabled={disabled}>
      {children}
    </button>
  )
}

export function Stat({ label, value, sub, tone }: { label: ReactNode; value: ReactNode; sub?: ReactNode; tone?: 'good' | 'bad' | 'warn' }) {
  const c = tone === 'good' ? 'text-emerald-700' : tone === 'bad' ? 'text-rose-600' : tone === 'warn' ? 'text-amber-600' : 'text-slate-800'
  return (
    <div className="rounded-xl bg-white/70 px-3 py-2 ring-1 ring-slate-200">
      <div className="text-[11px] text-slate-500">{label}</div>
      <div className={`num text-lg font-bold ${c}`}>{value}</div>
      {sub && <div className="text-[11px] text-slate-500">{sub}</div>}
    </div>
  )
}

export function Section({ title, children, right }: { title: ReactNode; children: ReactNode; right?: ReactNode }) {
  return (
    <section className="mb-4">
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-sm font-bold text-slate-700">{title}</h3>
        {right}
      </div>
      {children}
    </section>
  )
}

/** 小さな棒グラフ（SVG）。値がマイナスなら赤 */
export function Bars({ data, height = 90, fmt = yen }: { data: { label: string; value: number }[]; height?: number; fmt?: (n: number) => string }) {
  const max = Math.max(1, ...data.map((d) => Math.abs(d.value)))
  const hasNeg = data.some((d) => d.value < 0)
  const mid = hasNeg ? height / 2 : height
  return (
    <div className="flex items-end gap-1.5">
      {data.map((d) => {
        const h = (Math.abs(d.value) / max) * (hasNeg ? height / 2 : height)
        return (
          <div key={d.label} className="flex max-w-14 flex-1 flex-col items-center" title={`${d.label}：${fmt(d.value)}`}>
            <svg width="100%" height={height} viewBox={`0 0 20 ${height}`} preserveAspectRatio="none">
              {hasNeg && <line x1="0" x2="20" y1={mid} y2={mid} stroke="#cbd5e1" strokeWidth="0.5" />}
              <rect x="3" width="14" y={d.value >= 0 ? mid - h : mid} height={Math.max(0.5, h)} rx="2" fill={d.value >= 0 ? '#0ea5e9' : '#f43f5e'} />
            </svg>
            <div className="mt-0.5 text-[10px] text-slate-500">{d.label}</div>
          </div>
        )
      })}
    </div>
  )
}
