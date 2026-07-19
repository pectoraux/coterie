import { test, expect } from '@playwright/test'
import { login, logout, clearSession, PRIMARY_EMAIL } from './helpers/auth'

test.describe('Authentication', () => {
  test('signin page loads', async ({ page }) => {
    await page.goto('/auth/signin')
    // The Coterie brand title and the password form should render.
    await expect(page.locator('h1', { hasText: 'Coterie' })).toBeVisible()
    await expect(page.locator('input[name="email"]')).toBeVisible()
    await expect(page.locator('input[name="password"]')).toBeVisible()
    await expect(page.getByRole('button', { name: /sign in/i })).toBeVisible()
    // Demo login card should render in the dev environment.
    await expect(page.getByText('Demo Login')).toBeVisible()
  })

  test('login as Alex Hart via demo button', async ({ page }) => {
    await login(page, PRIMARY_EMAIL)
    // Should land on the app shell with the Discover heading.
    await expect(page).toHaveURL(/\/$/)
    await expect(page.locator('h1').first()).toContainText('Discover')
  })

  test('login with wrong password shows error', async ({ page }) => {
    await page.goto('/auth/signin')
    await page.waitForSelector('input[name="email"]', { state: 'visible' })

    // Wait for the CSRF token to load so the native form POST works.
    await page.waitForFunction(
      () => {
        const input = document.querySelector('input[name="csrfToken"]') as HTMLInputElement | null
        return !!input && input.value.length > 0
      },
      { timeout: 10_000 },
    )

    await page.fill('input[name="email"]', PRIMARY_EMAIL)
    await page.fill('input[name="password"]', 'definitely-wrong-password')
    await page.click('button[type="submit"]')

    // After the native form POST, NextAuth redirects back to /auth/signin.
    // The error appears as text on the page. Wait for it.
    await page.waitForURL('**/auth/signin*', { timeout: 20_000 })
    // The error message renders after the page reloads + React hydrates.
    await expect(page.locator('body')).toContainText(/invalid email or password/i, { timeout: 15_000 })
  })

  test('logout', async ({ page }) => {
    await login(page, PRIMARY_EMAIL)
    await logout(page)
    await expect(page).toHaveURL(/\/auth\/signin/)
  })

  test('session survives refresh', async ({ page }) => {
    await login(page, PRIMARY_EMAIL)
    // Reload the page — the session cookie should persist.
    await page.reload()
    await expect(page).toHaveURL(/\/$/)
    await expect(page.locator('h1').first()).toContainText('Discover')
  })

  test('protected route redirects to signin', async ({ page }) => {
    // First log in so the browser has a session, then nuke it.
    await login(page, PRIMARY_EMAIL)
    await clearSession(page)

    // Visit the protected root — AuthGuard should redirect to /auth/signin.
    await page.goto('/')
    await expect(page).toHaveURL(/\/auth\/signin/, { timeout: 15_000 })
  })
})
