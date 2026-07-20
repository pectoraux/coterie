import { test, expect } from '@playwright/test'
import { login, navigateTo, PRIMARY_EMAIL } from './helpers/auth'

/**
 * Each nav item maps to a DesktopHeader <h1> title in the corresponding view.
 * Verifying the heading asserts that the view actually mounted (not just that
 * the button was clicked).
 */
const VIEW_HEADINGS: Array<Parameters<typeof navigateTo>[1]> = [
  'Discover',
  'Partnerships',
  'Messages',
  'Meetings',
  'Verification',
  'Ratings',
  'Wallet',
  'Swaps',
  'Lotteries',
  'Settings',
  'Security',
]

test.describe('Navigation', () => {
  test('all views are reachable', async ({ page }) => {
    await login(page, PRIMARY_EMAIL)

    for (const label of VIEW_HEADINGS) {
      await navigateTo(page, label)
      // The DesktopHeader <h1> should reflect the active view. Headings:
      // Discover, Partnerships, Messages, Meetings, Verification, Ratings,
      // Wallet, Swaps, Lotteries, Settings, Account Security.
      const expectedHeading =
        label === 'Security' ? 'Account Security' : label
      await expect(page.locator('h1').first()).toContainText(expectedHeading, {
        timeout: 10_000,
      })
    }
  })
})
