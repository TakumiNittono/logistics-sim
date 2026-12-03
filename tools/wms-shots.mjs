// WMS 画面の確認：node tools/wms-shots.mjs <セーブ.json> <出力フォルダ>（クラウドは偽物）
import { chromium } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
const [save, out] = process.argv.slice(2)
const packed = gzipSync(readFileSync(save)).toString('base64')
const browser = await chromium.launch({ channel: 'chromium', args: ['--use-angle=metal', '--enable-gpu'] })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
page.setDefaultTimeout(8000)
page.on('pageerror', (e) => console.log('ERR', String(e)))
page.on('console', (m) => m.type() === 'error' && console.log('CONSOLE', m.text().slice(0, 300)))
await page.route('**/*.supabase.co/**', (r) => {
  const fn = r.request().url().split('/rpc/')[1]
  r.fulfill({ contentType: 'application/json', body: JSON.stringify(fn === 'lsim_list' ? [{ slot: 'slot1', summary: 'テスト・1日目', saved_at: new Date().toISOString(), size: 1 }] : fn === 'lsim_load' ? packed : true) })
})
await page.goto('http://127.0.0.1:5174/')
await page.getByRole('button', { name: 'ID 3' }).click()
await page.locator('input[type=password]').fill('123')
await page.getByRole('button', { name: 'ログイン' }).click()
await page.getByRole('button', { name: /続きから：保存1/ }).click()
await page.waitForTimeout(3000)
await page.evaluate(() => { const g = window.__game(); g.settings.officeAuto = true; g.settings.pauseOnOffice = false; g.settings.pauseOnCard = false; g.progress.cardQueue = []; window.__advance(25.5) })
await page.waitForTimeout(800)
for (let i = 0; i < 5; i++) { const b = page.locator('.modal-back button').last(); if (!(await b.count())) break; await b.click(); await page.waitForTimeout(300) }
await page.locator('[data-menu]').getByRole('button', { name: /WMS 画面/ }).click()
const nav = (n) => page.locator('nav').getByRole('button', { name: n }).click()
await nav('受注一覧・引当'); await page.waitForTimeout(500); await page.screenshot({ path: `${out}/w1.png` })
await nav('在庫照会'); await page.getByText('商品別（有効在庫）').click(); await page.getByRole('columnheader', { name: '有効在庫' }).click(); await page.waitForTimeout(500); await page.screenshot({ path: `${out}/w2.png` })
const dl = page.waitForEvent('download'); await page.keyboard.press('F8'); console.log('CSV:', (await dl).suggestedFilename())
await page.keyboard.press('F9'); await page.waitForTimeout(500); await page.screenshot({ path: `${out}/w3.png` })
await page.getByRole('button', { name: '閉じる', exact: true }).first().click()
await nav('入荷予定・検品実績'); await page.waitForTimeout(400); await page.screenshot({ path: `${out}/w4.png` })
await page.getByRole('button', { name: /印刷用バーコード/ }).click(); await page.waitForTimeout(300); await page.screenshot({ path: `${out}/w6.png` })
await nav('作業進捗'); await page.waitForTimeout(400); await page.screenshot({ path: `${out}/w5.png` })
await browser.close()
