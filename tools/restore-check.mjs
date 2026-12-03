// 復元の手順を通しで確認：クラウドは手元の偽物（本物には一切つながない）
// node tools/restore-check.mjs <クラウドにある会社.json> <ファイルから戻す会社.json> <画像の置き場所>
import { chromium } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { gunzipSync, gzipSync } from 'node:zlib'
const [inCloud, file, out] = process.argv.slice(2)
const pack = (f) => gzipSync(readFileSync(f)).toString('base64')
const cloud = new Map([['auto', { data: pack(inCloud), summary: '入戸野物流株式会社・740日目', saved_at: new Date().toISOString() }]])
const what = (k) => { const c = cloud.get(k); if (!c) return 'なし'; const s = JSON.parse(gunzipSync(Buffer.from(c.data, 'base64'))); return `${Math.floor(s.time / 86400) + 1}日目・${s.staff.filter((w) => w.firedT === null).length}人 [${c.summary}]` }
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
page.on('pageerror', (e) => console.log('ERR', String(e)))
page.on('dialog', (d) => (console.log('確認:', d.message().replace(/\n/g, ' ')), d.accept()))
await page.route('**/*.supabase.co/**', (r) => {
  const fn = r.request().url().split('/rpc/')[1]; const b = r.request().postDataJSON()
  let x = true
  if (fn === 'lsim_list') x = [...cloud].map(([slot, v]) => ({ slot, summary: v.summary, saved_at: v.saved_at, size: 1 }))
  if (fn === 'lsim_load') x = cloud.get(b.p_slot)?.data ?? null
  if (fn === 'lsim_save') cloud.set(b.p_slot, { data: b.p_data, summary: b.p_summary, saved_at: new Date().toISOString() })
  return r.fulfill({ contentType: 'application/json', body: JSON.stringify(x) })
})
await page.goto('http://127.0.0.1:5174/')
await page.getByRole('button', { name: 'ID 1' }).click()
await page.locator('input[type=password]').fill('123')
await page.getByRole('button', { name: 'ログイン' }).click()
await page.waitForTimeout(1000)
await page.locator('input[type=file]').setInputFiles(file)
await page.waitForTimeout(6000)
await page.evaluate(() => window.dispatchEvent(new Event('blur')))
await page.waitForTimeout(3000)
console.log('離れた後  auto:', what('auto'))
await page.screenshot({ path: `${out}/restore1.png` })
await page.evaluate(() => window.dispatchEvent(new Event('focus')))
for (let i = 0; i < 8; i++) { const b = page.getByRole('button', { name: /なるほど|わかった|続けて遊ぶ/ }).first(); if (await b.count()) await b.click().catch(() => {}); else break }
await page.locator('[data-menu]').getByRole('button', { name: /システム/ }).click()
await page.getByRole('button', { name: '保存・読み込み' }).click()
await page.getByRole('button', { name: 'ここに保存' }).first().click()
await page.waitForTimeout(3000)
console.log('保存1の後  slot1:', what('slot1'), '/ auto:', what('auto'))
await page.getByRole('button', { name: 'この会社を自動保存にする' }).click()
await page.waitForTimeout(3000)
console.log('切替の後  auto:', what('auto'))
await page.screenshot({ path: `${out}/restore2.png` })
await page.getByRole('button', { name: 'タイトルへ戻る' }).click()
await page.waitForTimeout(800)
await page.getByText(/このパソコンの控え/).click()
await page.screenshot({ path: `${out}/restore3.png` })
await browser.close()
