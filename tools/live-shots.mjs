// 止めて中を見る・WMS・見ている人の切り替えの画面確認（クラウド通信は差し替え）
import { chromium } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
const [save, out] = process.argv.slice(2)
const packed = gzipSync(readFileSync(save)).toString('base64')
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
await page.route('**/*.supabase.co/**', (route) => {
  const fn = route.request().url().split('/rpc/')[1]
  const body = fn === 'lsim_login' ? true : fn === 'lsim_list' ? [{ slot: 'slot1', summary: 'テスト', saved_at: new Date().toISOString(), size: packed.length }] : fn === 'lsim_load' ? packed : fn === 'lsim_save' ? new Date().toISOString() : null
  route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) })
})
await page.goto('http://127.0.0.1:5174/')
await page.getByRole('button', { name: 'ID 3' }).click()
const pw = page.locator('input[type=password]')
if (await pw.count()) await pw.fill('123')
await page.getByRole('button', { name: 'ログイン' }).click()
await page.waitForTimeout(1500)
await page.getByRole('button', { name: /続きから/ }).first().click()
await page.waitForTimeout(2000)
for (let i = 0; i < 6; i++) { const b = page.getByRole('button', { name: /続けて遊ぶ|わかった|なるほど|OK/ }).first(); if (await b.count()) await b.click().catch(() => {}); else break; await page.waitForTimeout(300) }
// 平日の 10:30 まで進める
const hour = () => page.evaluate(() => { const g = window.__game(); const d = new Date((g.time) * 1000); return [(g.time % 86400) / 3600, Math.floor(g.time / 86400) % 7] })
for (let i = 0; i < 200; i++) {
  const [h] = await hour()
  if (h >= 10.5 && h < 11.5) {
    const busy = await page.evaluate(() => window.__game().staff.filter((w) => w.state === 'busy').length)
    if (busy >= 1) break
  }
  await page.evaluate(() => window.__advance(0.5))
  await page.waitForTimeout(50)
}
await page.waitForTimeout(800)
const shot = async (n) => { await page.waitForTimeout(700); await page.screenshot({ path: `${out}/${n}.png` }) }
await shot('01_paused')
for (let i = 0; i < 3; i++) { await page.getByRole('button', { name: /次の記録まで/ }).click(); await page.waitForTimeout(300) }
await shot('02_step')
await page.getByRole('button', { name: /いまどこに何がある/ }).click()
await page.getByRole('button', { name: /ピッキング中/ }).first().click()
await shot('03_flow')
await page.keyboard.press('w')
await shot('04_wms_home')
for (const [label, n] of [['ピッキングリスト', '05_picklist'], ['送り状・出荷確定', '06_shipping'], ['ロケーション一覧', '07_locs'], ['ユーザー・権限', '08_users'], ['商品マスタ', '09_items']]) {
  await page.getByRole('button', { name: label }).first().click()
  await shot(n)
}
await page.getByRole('button', { name: 'ログアウト' }).click()
await page.waitForTimeout(300)
await page.getByRole('button', { name: /見ている人/ }).click()
await shot('10_switch')
await page.locator('div.absolute.right-0.top-11').getByRole('button', { name: /事務所・出荷担当/ }).first().click()
await page.getByRole('button', { name: '作業時間分析' }).first().click()
await shot('11_office_noaccess')
await page.getByRole('button', { name: 'ログアウト' }).click()
await page.getByRole('button', { name: /見ている人/ }).click()
const worker = await page.evaluate(() => (window.__game().staff.find((w) => w.state === 'busy' && w.kind !== 'founder') ?? window.__game().staff.find((w) => w.kind !== 'founder' && w.firedT === null))?.name)
await page.locator('div.absolute.right-0.top-11').getByRole('button', { name: new RegExp(`^.{0,3}${worker}`) }).first().click()
await shot('12_worker')
await page.getByRole('button', { name: /ログアウト/ }).click()
await page.getByRole('button', { name: /見ている人/ }).click()
const cust = await page.evaluate(() => window.__game().customers.find((c) => c.status === 'active')?.name)
await page.locator('div.absolute.right-0.top-11').getByRole('button', { name: cust }).first().click()
await shot('13_client')
await page.getByRole('button', { name: /ログアウト/ }).click()
await page.getByRole('button', { name: /見ている人/ }).click()
await page.locator('div.absolute.right-0.top-11').getByRole('button', { name: /運送会社/ }).first().click()
await shot('14_carrier')
console.log('errors:', errors.slice(0, 8).join('\n'))
await browser.close()
