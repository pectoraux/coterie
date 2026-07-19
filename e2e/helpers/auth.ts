import { Page, expect } from '@playwright/test'

/**
 * The primary demo account (Alex Hart — VERIFIED_USER).
 */
export const PRIMARY_EMAIL = 'you@coterie.app'
export const ADMIN_EMAIL = 'admin@coterie.app'
export const DEMO_PASSWORD = 'demo1234'

/**
 * Login via the one-click demo button on /auth/signin.
 *
 * The signin screen renders a "Demo Login" card with one button per seeded
 * account; each button displays the account's email inside a `<span>`. We
 * locate the button by email and click it — the form auto-submits and the
 * browser follows the 302 to `/`.
 *
 * Falls back to a manual form fill (email + password) if the demo card
 * isn't rendered (e.g. DEMO_ENVIRONMENT=false).
 */
export async function login(page: Page, email: string = PRIMARY_EMAIL): Promise<void> {
  await page.goto('/auth/signin')

  // Wait for the password form to render.
  await page.waitForSelector('input[name="email"]', { state: 'visible', timeout: 15_000 })

  // The signin form waits for /api/auth/csrf on mount; ensure the hidden
  // csrfToken input is populated before we trigger a native form POST.
  await page.waitForFunction(
    () => {
      const input = document.querySelector('input[name="csrfToken"]') as HTMLInputElement | null
      return !!input && input.value.length > 0
    },
    { timeout: 10_000 },
  )

  const demoButton = page.locator(`button:has-text("${email}")`).first()
  const hasDemo = await demoButton.isVisible().catch(() => false)

  if (hasDemo) {
    await demoButton.click()
  } else {
    // Manual fallback — fill the form and submit.
    await page.fill('input[name="email"]', email)
    await page.fill('input[name="password"]', DEMO_PASSWORD)
    await page.click('button[type="submit"]')
  }

  // Wait for the app shell to render. The redirect target is `/` and the
  // DesktopHeader <h1> should read "Discover" once the discovery view mounts.
  await page.waitForURL('**/', { timeout: 20_000 })
  await expect(page.locator('h1').first()).toContainText('Discover', { timeout: 20_000 })
}

/**
 * Sign out via the Security page's "Sign out everywhere" action.
 *
 * Opens the AlertDialog, confirms, and waits for the redirect to
 * /auth/signin.
 */
export async function logout(page: Page): Promise<void> {
  // Navigate to the Security view via the sidebar.
  await navigateTo(page, 'Security')
  await expect(page.locator('h1').first()).toContainText('Account Security')

  // Click the "Sign out everywhere" trigger button (the one with the LogOut icon).
  const trigger = page.getByRole('button', { name: /sign out everywhere/i }).first()
  await trigger.click()

  // The AlertDialog opens with a second "Sign out everywhere" action button.
  const confirm = page.getByRole('button', { name: /^sign out everywhere$/i }).last()
  await confirm.click()

  // The use-signout helper does a hard window.location redirect to /auth/signin.
  await page.waitForURL('**/auth/signin', { timeout: 20_000 })
}

/**
 * Switch the active view by clicking the corresponding sidebar nav item.
 *
 * The sidebar buttons render with the label text (e.g. "Discover",
 * "Partnerships"). The Security nav label is "Security" (the page heading
 * is "Account Security"). Pass the NAV label.
 */
export async function navigateTo(
  page: Page,
  label:
    | 'Discover'
    | 'Partnerships'
    | 'Messages'
    | 'Meetings'
    | 'Verification'
    | 'Ratings'
    | 'Wallet'
    | 'Swaps'
    | 'Lotteries'
    | 'Settings'
    | 'Security'
    | 'Admin',
): Promise<void> {
  // Desktop sidebar buttons render the label as plain text. Use a precise
  // hasText query scoped to the desktop aside to avoid matching the mobile
  // bottom-nav duplicates.
  const nav = page.locator('aside nav button', { hasText: label }).first()
  await nav.waitFor({ state: 'visible', timeout: 10_000 })
  await nav.click()
}

/**
 * Clear all cookies (and localStorage) to simulate an unauthenticated
 * browser session.
 */
export async function clearSession(page: Page): Promise<void> {
  await page.context().clearCookies()
  await page.evaluate(() => {
    try {
      window.localStorage.clear()
      window.sessionStorage.clear()
    } catch {
      // ignore — some browsers throw if storage is unavailable
    }
  })
}
