import { test, expect } from '@playwright/test'
import { login, navigateTo, PRIMARY_EMAIL, ADMIN_EMAIL } from './helpers/auth'

test.describe('Admin portal', () => {
  test('admin portal accessible as admin', async ({ page }) => {
    // Login as Kwame Admin (ADMIN role).
    await login(page, ADMIN_EMAIL)

    // The Admin nav item should be visible in the sidebar.
    const adminNav = page.locator('aside nav button', { hasText: 'Admin' })
    await expect(adminNav).toBeVisible({ timeout: 10_000 })

    // Click Admin → admin portal renders with the Overview tab.
    await navigateTo(page, 'Admin')
    await expect(page.locator('h1').first()).toContainText('Admin Portal', {
      timeout: 15_000,
    })

    // The Overview tab should be active and render KPI cards. Look for the
    // "Recent activity" section heading which only renders on the Overview tab.
    await expect(page.getByText('Recent activity')).toBeVisible({ timeout: 15_000 })

    // The tab list should include the expected admin tabs.
    await expect(page.getByRole('tab', { name: /overview/i })).toBeVisible()
    await expect(page.getByRole('tab', { name: /users/i })).toBeVisible()
    await expect(page.getByRole('tab', { name: /audit log/i })).toBeVisible()
  })

  test('admin portal blocked for regular users', async ({ page }) => {
    // Login as Alex Hart (VERIFIED_USER — not an admin role).
    await login(page, PRIMARY_EMAIL)

    // The Admin nav item should NOT be rendered in the sidebar.
    const adminNav = page.locator('aside nav button', { hasText: 'Admin' })
    await expect(adminNav).toHaveCount(0)
  })
})
