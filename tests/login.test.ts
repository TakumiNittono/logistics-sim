/** 保存：開いた時の ID に書く（ADR-0048）・会社ごとに分けて、ほかの会社を上書きしない（ADR-0049） */
import { gunzipSync, gzipSync } from 'node:zlib'
import { afterAll, beforeEach, expect, it, vi } from 'vitest'
import { serialize } from '../src/sim/save'
import { newCompany } from './bot'

const mem = new Map<string, string>()
const disk = new Map<string, string>()
const cloud = new Map<string, { data: string; summary: string; saved_at: string }>()
vi.stubGlobal('localStorage', { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k), key: (i: number) => [...mem.keys()][i] ?? null, get length() { return mem.size } })
// IndexedDB とクラウドの代わり
const later = (o: Record<string, unknown>, k: string) => (setTimeout(() => (o[k] as () => void)?.(), 0), o)
const objectStore = () => ({ put: (v: string, k: string) => (disk.set(k, v), { result: k }), get: (k: string) => ({ result: disk.get(k) }) })
vi.stubGlobal('indexedDB', { open: () => later({ result: { transaction: () => later({ objectStore }, 'oncomplete') } }, 'onsuccess') })
vi.stubGlobal('fetch', async (u: string, o: { body: string }) => {
  const b = JSON.parse(o.body)
  const k = `${b.p_id}:${b.p_slot}`
  let out: unknown = null
  if (u.endsWith('lsim_save')) cloud.set(k, { data: b.p_data, summary: b.p_summary, saved_at: new Date().toISOString() })
  if (u.endsWith('lsim_load')) out = cloud.get(k)?.data ?? null
  if (u.endsWith('lsim_list')) out = [...cloud].filter(([x]) => x.startsWith(`${b.p_id}:`)).map(([x, v]) => ({ slot: x.split(':')[1], ...v }))
  return { ok: true, json: async () => out }
})
afterAll(() => void vi.unstubAllGlobals())
beforeEach(() => (mem.clear(), disk.clear(), cloud.clear()))

const { companySaves, loadCompany, loadFrom, saveAsking, saveTo, SaveConflict, useGame } = await import('../src/game/store')
const login = (id: number) => mem.set('logistics-sim:login', JSON.stringify({ id, pw: 'x' }))
const play = (seed: number) => {
  const s = newCompany(seed)
  useGame.getState().quit()
  useGame.getState().loadGame(s)
  return s
}
const seedIn = (k: string) => JSON.parse(gunzipSync(Buffer.from(cloud.get(k)!.data, 'base64')).toString()).seed

it('遊んでいる途中で別のタブが ID を変えても、元の ID に保存し、元の ID から読む', async () => {
  login(2)
  const s = play(1)
  login(1)
  await saveTo('quick', s)
  expect([...cloud.keys()]).toEqual(['2:quick'])
  const back = (await loadFrom('quick', { login: { id: 2, pw: 'x' } }))!
  useGame.getState().loadGame(back)
  await saveTo('slot1', back)
  expect(cloud.has('1:slot1')).toBe(false)
  expect(cloud.has('2:slot1')).toBe(true)
})

it('別の会社は、自動でも手でも、勝手に上書きしない。端末には会社ごとに両方残る', async () => {
  login(1)
  const big = play(1)
  await saveTo('auto', big, { byHand: true })
  await saveTo('slot1', big)
  const small = play(2)
  vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 600_000)
  await saveTo('auto', small, { force: true })
  vi.restoreAllMocks()
  expect(seedIn('1:auto')).toBe(big.seed)
  await expect(saveTo('slot1', small)).rejects.toBeInstanceOf(SaveConflict)
  const confirm = vi.fn(() => false)
  vi.stubGlobal('window', { confirm })
  expect(await saveAsking('slot1', '保存1', small)).toBe(false)
  expect(seedIn('1:slot1')).toBe(big.seed)
  confirm.mockReturnValue(true)
  expect(await saveAsking('slot1', '保存1', small)).toBe(true)
  expect(seedIn('1:slot1')).toBe(small.seed)
  // 「この会社を自動保存にする」：確認のあと、本当に切り替わる
  confirm.mockClear()
  expect(await saveAsking('auto', 'クラウドの自動保存', small)).toBe(true)
  expect(confirm).toHaveBeenCalledOnce()
  expect(seedIn('1:auto')).toBe(small.seed)
  const seeds = await Promise.all(companySaves().filter((x) => x.key === 'auto').map(async (x) => (await loadCompany(x))!.seed))
  expect(seeds.sort()).toEqual([big.seed, small.seed].sort())
})

it('前の版の保存（会社の番号なし）も、中身を見て守る。同じ会社でも、進んだ日を古い日で上書きしない', async () => {
  login(1)
  const big = play(1)
  cloud.set('1:slot1', { data: gzipSync(serialize(big)).toString('base64'), summary: 'テスト物流・1日目', saved_at: '' })
  await expect(saveTo('slot1', play(2))).rejects.toBeInstanceOf(SaveConflict)
  const same = play(1)
  await saveTo('slot1', same)
  cloud.get('1:slot1')!.summary = cloud.get('1:slot1')!.summary.replace(/\d+日目/, '99日目')
  await expect(saveTo('slot1', same)).rejects.toBeInstanceOf(SaveConflict)
})

it('保存では、出荷済みの注文の道のりを省く（遊んでいる状態は変えない）', () => {
  const s = newCompany(1)
  const o = { id: 'o1', status: 'shipped', trail: [{ t: 1 }] } as unknown as (typeof s.orders)[number]
  s.orders.push(o)
  expect(JSON.parse(serialize(s)).orders[0].trail).toBeUndefined()
  expect(o.trail).toHaveLength(1)
})
