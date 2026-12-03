/** WMS の一覧表：並べ替えと CSV */
import { createElement as h } from 'react'
import { expect, it } from 'vitest'
import { compareCells, csvOf, textOf } from '../src/ui/wms/Grid'

it('数字は数の順、文字は文字の順に並ぶ', () => {
  expect(['100', '9', '1,200'].sort(compareCells)).toEqual(['9', '100', '1,200'])
  expect(['A-10-01', 'A-2-01'].sort(compareCells)).toEqual(['A-2-01', 'A-10-01'])
})
it('CSV：部品の中の文字を取り出し、" を二重にし、式に見える文字は動かないようにする', () => {
  expect(textOf(h('b', null, 'A', h('i', null, 3)))).toBe('A3')
  expect(csvOf({ head: ['商品', '差'], rows: [['a"b', -3], ['=1+1', '−']] })).toBe('"商品","差"\r\n"a""b","-3"\r\n"\'=1+1","−"')
})
