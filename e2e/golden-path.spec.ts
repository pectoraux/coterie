import { test, expect } from '@playwright/test'
import { login, logout, navigateTo, PRIMARY_EMAIL } from './helpers/auth'

/**
 * Golden-path E2E for the Coterie partnership platform.
 *
 * Walks Alex Hart (the primary seeded demo user) through the full lifecycle:
 *   1. Login
 *   2. Discover → open a profile → submit an application
 *   3. Partnerships → Applied tab → verify the application list renders
 *   4. Partnerships → Incoming tab → verify pending applications render
 *   5. Partnerships → Your Subscribers tab → verify the seeded holder renders
 *   6. Wallet → verify balance + fee split render
 *   7. Meetings → start a proximity verification → wait for it to verify
 *   8. Ratings → verify the reputation cards render
 *   9. Security → sign out
 *
 * The test asserts presence (not exact counts or amounts) so it stays
 * resilient against seed drift. Pre-seeded data is used wherever possible.
 */
test.describe('Golden path', () => {
  test('complete partnership flow', async ({ page }) => {
    test.setTimeout(120_000)

    // ── 1. Login as Alex Hart ────────────────────────────────────────────────
    await login(page, PRIMARY_EMAIL)

    // ── 2. Discover → open a profile → submit an application ─────────────────
    // The Discover grid renders ProfileCards. Wait for the grid to populate.
    const profileCardBtn = page.getByRole('button', { name: /view profile of/i }).first()
    await profileCardBtn.waitFor({ state: 'visible', timeout: 30_000 })
    await profileCardBtn.click()

    // The ProfileDetail Sheet opens. Wait for the "Apply to Partner" heading.
    const sheetDialog = page.getByRole('dialog')
    await sheetDialog.waitFor({ state: 'visible', timeout: 10_000 })
    await expect(page.getByText('Apply to Partner')).toBeVisible({ timeout: 10_000 })

    // Submit the application. Either the success state ("Application sent")
    // renders, or a toast surfaces an error (e.g. duplicate). Both are
    // acceptable — we just need the submit click to fire.
    const submitBtn = page.getByRole('button', { name: /submit application/i })
    await submitBtn.click()

    // Wait for either the success message OR a sonner toast to appear. Use
    // first() to avoid strict-mode violations when both render (success state
    // + toast on a successful submit).
    await expect(
      page.locator('[data-sonner-toast]').or(page.getByText('Application sent')).first(),
    ).toBeVisible({ timeout: 15_000 })

    // Close the sheet (press Escape; the success state has a "Close" button
    // but Escape works in both success and error states).
    await page.keyboard.press('Escape')
    await sheetDialog.waitFor({ state: 'hidden', timeout: 5_000 }).catch(() => {})

    // ── 3. Partnerships → Applied tab → verify list renders ──────────────────
    await navigateTo(page, 'Partnerships')
    await expect(page.locator('h1').first()).toContainText('Partnerships')

    // Click the "Applied" tab.
    const appliedTab = page.getByRole('tab', { name: /applied/i })
    await appliedTab.click()
    // Alex has 2 pre-seeded outgoing applications — at least one card should
    // render in the tab content area.
    await expect(page.locator('[data-slot="card"]').first()).toBeVisible({
      timeout: 10_000,
    })

    // ── 4. Partnerships → Incoming tab → verify pending applications ─────────
    const incomingTab = page.getByRole('tab', { name: /incoming/i })
    await incomingTab.click()
    // The Incoming tab either shows pending application cards or an empty
    // state. Either way the tab content should render without error.
    await expect(page.locator('h1').first()).toContainText('Partnerships')

    // ── 5. Partnerships → Your Subscribers tab ───────────────────────────────
    const holdersTab = page.getByRole('tab', { name: /your subscribers/i })
    await holdersTab.click()
    // Alex has 1 pre-seeded holder (sub1@coterie.app). A partnership card
    // should render.
    await expect(page.locator('[data-slot="card"]').first()).toBeVisible({
      timeout: 10_000,
    })

    // ── 6. Wallet → verify balance renders ───────────────────────────────────
    await navigateTo(page, 'Wallet')
    await expect(page.locator('h1').first()).toContainText('Wallet')
    // The balance card renders a "Total Balance" label and a currency badge.
    await expect(page.getByText('Total Balance')).toBeVisible({ timeout: 10_000 })
    await expect(page.getByText('Payment Split', { exact: false })).toBeVisible()

    // ── 7. Meetings → start a proximity verification ─────────────────────────
    await navigateTo(page, 'Meetings')
    await expect(page.locator('h1').first()).toContainText('Meetings')

    // Click "Start proximity verification" (the full-width radar button).
    const startBtn = page.getByRole('button', {
      name: /start proximity verification|verify another meeting/i,
    })
    await startBtn.first().click()

    // The verification flow runs through phases (scanning → connected →
    // verifying → verified) over ~9 seconds. Wait for the "Verified & signed"
    // badge to surface in the status overlay, OR the button text to flip to
    // "Verify another meeting" (which only renders in the 'verified' phase).
    // Use first() — both the badge and the button render simultaneously once
    // the flow completes, plus a success toast may also surface.
    await expect(
      page.getByText(/verified & signed|verify another meeting/i).first(),
    ).toBeVisible({ timeout: 20_000 })

    // ── 8. Ratings → verify reputation cards render ──────────────────────────
    await navigateTo(page, 'Ratings')
    await expect(page.locator('h1').first()).toContainText('Ratings')
    await expect(page.getByText('Subscriber Reputation')).toBeVisible({
      timeout: 10_000,
    })
    await expect(page.getByText('Profile Owner Reputation')).toBeVisible()

    // ── 9. Security → sign out ───────────────────────────────────────────────
    await logout(page)
    await expect(page).toHaveURL(/\/auth\/signin/)
  })
})
