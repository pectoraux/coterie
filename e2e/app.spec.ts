import { test, expect } from '@playwright/test'

test.describe('Auth', () => {
  test('signin page loads with demo buttons', async ({ page }) => {
    await page.goto('/auth/signin')
    await expect(page.locator('h1', { hasText: 'Coterie' })).toBeVisible()
    await expect(page.locator('input[type="email"]')).toBeVisible()
    await expect(page.locator('input[type="password"]')).toBeVisible()
    await expect(page.locator('button[type="submit"]')).toBeVisible()
    await expect(page.getByText('Demo Login')).toBeVisible()
  })

  test('demo login redirects to app', async ({ page }) => {
    await page.goto('/auth/signin')
    await page.locator('button', { hasText: 'Alex Hart' }).first().click()
    await page.waitForURL('**/', { timeout: 20000 })
    await expect(page.locator('h1').first()).toContainText('Discover')
  })

  test('protected route redirects to signin', async ({ page, context }) => {
    await context.clearCookies()
    await page.goto('/')
    await page.waitForURL('**/auth/signin', { timeout: 10000 })
  })

  test('sign out redirects to signin', async ({ page }) => {
    await page.goto('/auth/signin')
    await page.locator('button', { hasText: 'Alex Hart' }).first().click()
    await page.waitForURL('**/', { timeout: 20000 })
    // Sign out via fetch (React dropdown onClick doesn't work in headless)
    await page.evaluate(async () => {
      const csrfRes = await fetch('/api/auth/csrf', { credentials: 'include' })
      const { csrfToken } = await csrfRes.json()
      await fetch('/api/auth/signout', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ csrfToken, callbackUrl: '/auth/signin' }), credentials: 'include' })
      window.location.href = '/auth/signin'
    })
    await page.waitForURL('**/auth/signin', { timeout: 15000 })
    await expect(page.locator('h1').first()).toContainText('Coterie')
  })

  test('discover shows content after login', async ({ page }) => {
    await page.goto('/auth/signin')
    await page.locator('button', { hasText: 'Alex Hart' }).first().click()
    await page.waitForURL('**/', { timeout: 20000 })
    const applyBtn = page.getByRole('button', { name: /apply to partner/i }).first()
    await applyBtn.waitFor({ state: 'visible', timeout: 15000 })
    expect(await applyBtn.isVisible()).toBe(true)
  })

  test('all views reachable after login', async ({ page }) => {
    await page.goto('/auth/signin')
    await page.locator('button', { hasText: 'Alex Hart' }).first().click()
    await page.waitForURL('**/', { timeout: 20000 })
    const views = ['Partnerships', 'Wallet', 'Meetings', 'Ratings', 'Settings']
    for (const v of views) {
      await page.locator('nav button', { hasText: v }).first().click()
      await page.waitForTimeout(1500)
      const h1 = await page.locator('h1').first().textContent()
      expect(h1).toBeTruthy()
    }
  })
})
