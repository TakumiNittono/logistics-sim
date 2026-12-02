// 画面確認：クラウドへの通信はすべて差し替える（本物のセーブに書かない）
import { chromium } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
const [save, out, name, ...panels] = process.argv.slice(2)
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
console.log('buttons:', (await page.locator('button').allInnerTexts()).slice(0, 12).join(' | '))
const cont = page.getByRole('button', { name: /続きから/ }).first()
await cont.click()
await page.waitForTimeout(2000)
for (let i = 0; i < 6; i++) { const b = page.getByRole('button', { name: /続けて遊ぶ|わかった|閉じる|OK/ }).first(); if (await b.count()) await b.click().catch(() => {}); else break; await page.waitForTimeout(300) }
await page.screenshot({ path: `${out}/${name}_main.png` })
for (const p of panels) {
  await page.getByRole('button', { name: new RegExp(p) }).first().click()
  await page.waitForTimeout(900)
  await page.screenshot({ path: `${out}/${name}_${p.replace(/[^\p{L}\p{N}]/gu, '')}.png` })
  await page.keyboard.press('Escape')
  await page.waitForTimeout(400)
}
console.log('errors:', errors.slice(0, 5).join('\n'))
await browser.close()
