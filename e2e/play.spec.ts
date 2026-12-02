/**
 * ブラウザで通しで遊ぶ：設立 → 設備 → 営業 → 契約 → 入荷・出荷 → 月末の請求 → 入金 → 保存と読み込み。
 * 時間はテスト用の __advance で進める（開発サーバーだけにある道具。遊びの中身は同じ sim）。
 */
import { expect, test, type Page } from '@playwright/test'

type G = { time: number; phase: string; invoices: { paidT: number | null }[]; customers: { status: string }[]; kpi: { ordersShipped: number }; months: unknown[]; company: { name: string } }
const menu = (page: Page, name: RegExp) => page.locator('[data-menu]').getByRole('button', { name })
const game = (page: Page) => page.evaluate(() => (window as unknown as { __game: () => G }).__game())
const advance = (page: Page, hours: number) => page.evaluate((h) => (window as unknown as { __advance: (h: number) => void }).__advance(h), hours)
async function ack(page: Page) {
  for (let i = 0; i < 12; i++) {
    const b = page.getByRole('button', { name: 'なるほど', exact: true })
    if (!(await b.count())) return
    await b.click()
  }
}

test('会社を設立して、最初の入金まで遊べる', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(String(e)))
  // クラウド（Supabase）には本当には送らない：テスト中は返事を作って返す
  await page.route('**/rest/v1/rpc/**', (r) => {
    const fn = r.request().url().split('/').pop()
    const body = fn === 'lsim_login' ? true : fn === 'lsim_list' ? [] : fn === 'lsim_load' ? null : new Date().toISOString()
    return r.fulfill({ contentType: 'application/json', body: JSON.stringify(body) })
  })
  await page.goto('/')
  await page.evaluate(() => localStorage.clear())
  await page.reload()
  await page.getByRole('button', { name: 'ID 1' }).click()
  await page.getByLabel('パスワード').fill('123')
  await page.getByRole('button', { name: 'ログイン' }).click()
  await page.getByRole('button', { name: '新しく会社をつくる' }).click()
  await page.getByRole('button', { name: 'この内容で設立する' }).click()
  await page.getByRole('button', { name: '❚❚' }).click()
  await ack(page)
  await expect(page.getByText(/ひよこ物流株式会社・1年目・時代「創業」・Stage 0/)).toBeVisible()

  await menu(page, /建設・設備/).click()
  await page.getByRole('button', { name: 'おすすめどおり置く' }).click()
  await ack(page)
  await expect(page.getByText('3,795,000円').first()).toBeVisible()

  await advance(page, 1.6) // 9:36
  await menu(page, /営業/).click()
  await page.getByRole('button', { name: '営業に出る' }).click()
  await advance(page, 4.5)
  await ack(page)
  await expect(page.getByText('ひだまり健康食品', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: '契約する' }).first().click()
  await ack(page)
  expect((await game(page)).customers.some((c) => c.status === 'active')).toBe(true)

  // 2 か月進める（月末の請求と、翌月末の入金）
  for (let d = 0; d < 62; d++) {
    await advance(page, 24)
    await ack(page)
    const g = await game(page)
    if (g.phase === 'shortage') {
      await page.getByRole('button', { name: /借りる$/ }).first().click() // 資金調達の手段から、いちばん上の使えるもの
    }
  }
  const g = await game(page)
  expect(g.kpi.ordersShipped + (g.months as { kpi: { ordersShipped: number } }[]).reduce((a, m) => a + m.kpi.ordersShipped, 0)).toBeGreaterThan(500)
  expect(g.invoices.some((i) => i.paidT !== null)).toBe(true)

  // 財務パネル：BS が一致している
  await menu(page, /財務/).click()
  await page.getByRole('button', { name: /BS/ }).click()
  await expect(page.getByText('✓ 一致しています')).toBeVisible()

  // WMS・業務：業務の流れと記録・在庫照会・機能・効果レポートが開ける
  await menu(page, /WMS・業務/).click()
  await expect(page.getByText('① 入荷予定')).toBeVisible()
  await page.getByRole('button', { name: '在庫照会' }).click()
  await page.getByRole('button', { name: 'WMS の機能（契約）' }).click()
  await expect(page.getByText('在庫・ロケーション管理')).toBeVisible()
  await page.getByRole('button', { name: '効果レポート' }).click()
  // 右上の次のアドバイス
  await expect(page.getByText('次のアドバイス')).toBeVisible()
  // 財務 → 借入・資金調達
  await menu(page, /財務/).click()
  await page.getByRole('button', { name: '借入・資金調達' }).click()
  await expect(page.getByText('社長からの借入')).toBeVisible()

  // 保存 → タイトルへ → 読み込み
  await menu(page, /システム/).click()
  await page.getByRole('button', { name: '保存・読み込み' }).click()
  await page.getByRole('button', { name: 'ここに保存' }).first().click()
  await expect(page.getByText('保存1に保存しました')).toBeVisible() // 保存は IndexedDB への書き込みが終わってから知らせる
  const before = (await game(page)).time
  await page.getByRole('button', { name: 'タイトルへ戻る' }).click()
  await page.getByRole('button', { name: /続きから：保存1/ }).click()
  await expect.poll(async () => (await game(page))?.time).toBe(before) // 読み込みは非同期

  // 上のバーの「保存」ボタン（クイック保存）でも保存でき、タイトルに出る
  await page.getByRole('button', { name: /💾 保存/ }).click()
  await expect(page.getByText(/保存しました（\d+日目）/)).toBeVisible()
  await menu(page, /システム/).click()
  await page.getByRole('button', { name: '保存・読み込み' }).click()
  await page.getByRole('button', { name: 'タイトルへ戻る' }).click()
  await expect(page.getByRole('button', { name: /続きから：クイック保存/ })).toBeVisible()
  expect(errors).toEqual([])
})
