/**
 * 本当に読めるバーコードを SVG で描く（docs/08 §5）。外の部品は使わない。
 *  - ean13：商品の JAN
 *  - itf14：ケース
 *  - code128：棚番・注文番号など（コードセット B）
 *  - gs1128：ロット・期限（Code128 の先頭に FNC1）
 */

const L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011']
const G = ['0100111', '0110011', '0011011', '0100001', '0011101', '0111001', '0000101', '0010001', '0001001', '0010111']
const R = ['1110010', '1100110', '1101100', '1000010', '1011100', '1001110', '1010000', '1000100', '1001000', '1110100']
const PARITY = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL']

/** EAN-13 を 0/1 の並び（1 モジュール＝1 文字）に */
export function ean13Bits(code: string): string {
  const d = code.split('').map(Number)
  let bits = '101'
  const par = PARITY[d[0]]
  for (let i = 1; i <= 6; i++) bits += par[i - 1] === 'L' ? L[d[i]] : G[d[i]]
  bits += '01010'
  for (let i = 7; i <= 12; i++) bits += R[d[i]]
  return bits + '101'
}

const ITF = ['nnwwn', 'wnnnw', 'nwnnw', 'wwnnn', 'nnwnw', 'wnwnn', 'nwwnn', 'nnnww', 'wnnwn', 'nwnwn']

/** ITF-14：太さの並び（棒・すき間を交互に。単位はモジュール。細 2・太 5） */
export function itfWidths(code: string): number[] {
  const n = 2
  const w = 5
  const out = [n, n, n, n]
  for (let i = 0; i < code.length; i += 2) {
    const a = ITF[Number(code[i])]
    const b = ITF[Number(code[i + 1])]
    for (let k = 0; k < 5; k++) out.push(a[k] === 'w' ? w : n, b[k] === 'w' ? w : n)
  }
  out.push(w, n, n)
  return out
}

// Code128 の 107 個の模様（棒・すき間の太さ）
const C128 = (
  '212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 ' +
  '221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 ' +
  '231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 ' +
  '314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 ' +
  '111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 ' +
  '114131 311141 411131 211412 211214 211232 2331112'
).split(' ')

/** Code128（セット B）。gs1 なら先頭に FNC1（GS1-128）。括弧は人が読むための飾りなので外す */
export function code128Widths(text: string, gs1 = false): number[] {
  const t = gs1 ? text.replace(/[()]/g, '') : text
  const vals = [104]
  if (gs1) vals.push(102)
  for (const ch of t) {
    const c = ch.charCodeAt(0)
    vals.push(c >= 32 && c < 128 ? c - 32 : 31) // 範囲外は ? にする
  }
  let sum = vals[0]
  for (let i = 1; i < vals.length; i++) sum += vals[i] * i
  vals.push(sum % 103, 106)
  return vals.flatMap((v) => C128[v].split('').map(Number))
}

type Kind = 'ean13' | 'itf14' | 'code128' | 'gs1128'

export function Barcode({ kind, value, height = 44, module = 1.6, caption = true, className }: { kind: Kind; value: string; height?: number; module?: number; caption?: boolean; className?: string }) {
  const bars: { x: number; w: number }[] = []
  let x = 10 // 左右の余白（クワイエットゾーン）
  if (kind === 'ean13') {
    for (const b of ean13Bits(value)) {
      if (b === '1') bars.push({ x, w: 1 })
      x++
    }
  } else {
    const widths = kind === 'itf14' ? itfWidths(value) : code128Widths(value, kind === 'gs1128')
    widths.forEach((w, i) => {
      if (i % 2 === 0) bars.push({ x, w })
      x += w
    })
  }
  x += 10
  const text = kind === 'ean13' ? `${value[0]} ${value.slice(1, 7)} ${value.slice(7)}` : value
  const H = height + (caption ? 14 : 0)
  const W = x * module
  return (
    <svg className={className} width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${kind} ${value}`}>
      <rect x={0} y={0} width={W} height={H} fill="#fff" />
      {bars.map((b, i) => (
        <rect key={i} x={b.x * module} y={2} width={b.w * module} height={height - 2} fill="#000" shapeRendering="crispEdges" />
      ))}
      {caption && (
        <text x={W / 2} y={H - 2} fontSize={11} textAnchor="middle" fontFamily="ui-monospace, Menlo, monospace" fill="#111">
          {text}
        </text>
      )}
    </svg>
  )
}
