/**
 * WMS の一覧表。本物の業務システムと同じ動き：行番号・見出しを押すと並べ替え・ページ送り・CSV 出力・帳票の印刷イメージ。
 * CSV と印刷は、いま画面に出ている表（いちばん行の多いもの）を使う。
 */
import { isValidElement, useEffect, useRef, useState } from 'react'

type Node = React.ReactNode
export type Sheet = { head: string[]; rows: Node[][] }
const live = new Map<symbol, Sheet>()

/** 画面の部品から文字だけを取り出す（並べ替え・CSV 用） */
export function textOf(n: Node): string {
  if (n === null || n === undefined || typeof n === 'boolean') return ''
  if (typeof n === 'string' || typeof n === 'number') return String(n)
  if (Array.isArray(n)) return n.map(textOf).join('')
  if (isValidElement(n)) return textOf((n.props as { children?: Node }).children)
  return ''
}

/** いま出ている表のうち、いちばん行の多いもの */
export function currentSheet(): Sheet | null {
  let best: Sheet | null = null
  for (const s of live.values()) if (!best || s.rows.length > best.rows.length) best = s
  return best
}

export function csvOf(s: Sheet): string {
  // 表計算ソフトが式として動かさないように、= + - @ で始まる文字には ' を付ける（数字はそのまま）
  const cell = (v: string) => `"${(/^[=+\-@]/.test(v) && Number.isNaN(Number(v)) ? `'${v}` : v).replaceAll('"', '""')}"`
  return [s.head, ...s.rows.map((r) => r.map(textOf))].map((r) => r.map(cell).join(',')).join('\r\n')
}

export function downloadCsv(name: string): number | null {
  const s = currentSheet()
  if (!s || s.rows.length === 0) return null
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob(['﻿' + csvOf(s)], { type: 'text/csv' }))
  a.download = `${name}.csv`
  a.click()
  URL.revokeObjectURL(a.href)
  return s.rows.length
}

const num = (s: string) => {
  const m = /^[+-]?[\d,]+(\.\d+)?(?=円|個|日|%|段|$)/.exec(s.trim())
  return m ? Number(m[0].replaceAll(',', '')) : null
}
/** 並べ替え：両方が数字なら数の順、そうでなければ文字の順 */
export function compareCells(a: string, b: string): number {
  const [x, y] = [num(a), num(b)]
  return x !== null && y !== null ? x - y : a.localeCompare(b, 'ja', { numeric: true })
}

const PER = 50
export function Table({ head, rows, onRow, active }: { head: string[]; rows: Node[][]; onRow?: (i: number) => void; active?: number }) {
  const [sort, setSort] = useState<{ c: number; dir: 1 | -1 } | null>(null)
  const [page, setPage] = useState(0)
  const key = useRef(Symbol('grid'))
  const order = rows.map((_, i) => i)
  if (sort && sort.c < head.length) {
    const t = rows.map((r) => textOf(r[sort.c]))
    order.sort((a, b) => sort.dir * compareCells(t[a], t[b]) || a - b)
  }
  // CSV・印刷は、画面と同じ並び順で出す
  useEffect(() => {
    const k = key.current
    live.set(k, { head, rows: order.map((i) => rows[i]) })
    return () => void live.delete(k)
  })
  const pages = Math.max(1, Math.ceil(rows.length / PER))
  const p = Math.min(page, pages - 1)
  const shown = order.slice(p * PER, (p + 1) * PER)
  const nav = 'border border-slate-400 bg-white px-1.5 disabled:opacity-40 hover:bg-sky-50'
  return (
    <div className="border border-slate-400 bg-white">
      <div className="overflow-auto">
        <table className="w-full border-collapse text-xs">
          <thead className="sticky top-0 text-left text-[#1f3a5f]">
            <tr className="bg-gradient-to-b from-[#f2f5f9] to-[#d5dde8]">
              <th className="w-8 border-b border-r border-slate-400 px-1 text-center font-normal text-slate-500">No</th>
              {head.map((h, c) => (
                <th
                  key={`${c}${h}`}
                  title="押すと並べ替え"
                  onClick={() => setSort(sort?.c !== c ? { c, dir: 1 } : sort.dir === 1 ? { c, dir: -1 } : null)}
                  className="cursor-pointer select-none whitespace-nowrap border-b border-r border-slate-400 px-2 py-1 font-bold hover:bg-white"
                >
                  {h}
                  <span className="ml-1 text-[9px] text-sky-700">{sort?.c === c ? (sort.dir === 1 ? '▲' : '▼') : ''}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={head.length + 1} className="px-2 py-6 text-center text-slate-400">
                  該当するデータがありません（I-0001）
                </td>
              </tr>
            )}
            {shown.map((i, n) => (
              <tr key={i} onClick={onRow ? () => onRow(i) : undefined} className={`${onRow ? 'cursor-pointer hover:bg-sky-100' : ''} ${active === i ? 'bg-[#ffe9a8]' : n % 2 ? 'bg-[#f5f8fc]' : ''}`}>
                <td className="num border-b border-r border-slate-200 bg-slate-100 px-1 text-center text-[10px] text-slate-500">{p * PER + n + 1}</td>
                {rows[i].map((c, j) => (
                  <td key={j} className={`whitespace-nowrap border-b border-r border-slate-200 px-2 py-[3px] ${typeof c === 'number' ? 'num text-right' : ''}`}>
                    {c}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length > 0 && (
        <div className="flex items-center gap-1 border-t border-slate-400 bg-[#e8edf3] px-2 py-0.5 text-[11px] text-slate-600">
          <span>
            {rows.length.toLocaleString()} 件中 {p * PER + 1}〜{p * PER + shown.length} 件
          </span>
          {pages > 1 && (
            <span className="ml-auto flex items-center gap-1">
              <button className={nav} disabled={p === 0} onClick={() => setPage(0)}>|◀</button>
              <button className={nav} disabled={p === 0} onClick={() => setPage(p - 1)}>◀ 前</button>
              <span className="num px-1">{p + 1} / {pages}</span>
              <button className={nav} disabled={p >= pages - 1} onClick={() => setPage(p + 1)}>次 ▶</button>
              <button className={nav} disabled={p >= pages - 1} onClick={() => setPage(pages - 1)}>▶|</button>
            </span>
          )}
        </div>
      )}
    </div>
  )
}

/** 帳票の印刷イメージ（A4 横）。紙には出さない */
export function PrintPreview({ title, code, company, when, user, onClose }: { title: string; code: string; company: string; when: string; user: string; onClose: () => void }) {
  const [s] = useState(currentSheet)
  const PP = 32
  const pages = Math.max(1, Math.ceil((s?.rows.length ?? 0) / PP))
  const [p, setP] = useState(0)
  return (
    <div className="absolute inset-0 z-50 flex flex-col items-center gap-2 overflow-auto bg-slate-700/80 p-4" onClick={onClose}>
      <div className="flex gap-2 text-xs" onClick={(e) => e.stopPropagation()}>
        <button className="rounded bg-white px-3 py-1 disabled:opacity-40" disabled={p === 0} onClick={() => setP(p - 1)}>◀ 前のページ</button>
        <span className="rounded bg-slate-900 px-3 py-1 text-white">印刷イメージ {p + 1} / {pages}</span>
        <button className="rounded bg-white px-3 py-1 disabled:opacity-40" disabled={p >= pages - 1} onClick={() => setP(p + 1)}>次のページ ▶</button>
        <button className="rounded bg-white px-3 py-1" onClick={onClose}>閉じる</button>
      </div>
      <div className="min-h-[700px] w-[1000px] shrink-0 bg-white p-8 text-[10px] text-black shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="mb-3 flex items-end justify-between border-b-2 border-black pb-1">
          <span>{company}　WH01</span>
          <b className="text-lg tracking-[0.3em]">{title}</b>
          <span className="text-right">
            帳票 ID {code}-R<br />
            出力 {when}　{user}　{p + 1}/{pages} 頁
          </span>
        </div>
        <table className="w-full border-collapse">
          <thead>
            <tr>{s?.head.map((h, i) => <th key={i} className="border border-black bg-slate-100 px-1 py-0.5 text-left">{h}</th>)}</tr>
          </thead>
          <tbody>
            {s?.rows.slice(p * PP, (p + 1) * PP).map((r, i) => (
              <tr key={i}>{r.map((c, j) => <td key={j} className="border border-slate-400 px-1">{textOf(c)}</td>)}</tr>
            ))}
          </tbody>
        </table>
        {(!s || s.rows.length === 0) && <p className="p-6 text-center">印刷する表がありません</p>}
        <div className="mt-4 flex justify-end">{['担当', '確認', '承認'].map((x) => <div key={x} className="-ml-px h-14 w-14 border border-black text-center">{x}</div>)}</div>
      </div>
    </div>
  )
}
