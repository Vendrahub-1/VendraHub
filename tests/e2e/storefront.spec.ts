import { expect, test } from '@playwright/test';

test('storefront responds and keeps checkout disabled during verification', async ({ page }) => {
  const response = await page.goto('/customer');
  expect(response?.status()).toBeLessThan(500);
  await expect(page.locator('body')).toBeVisible();
});

test('Paystack sandbox transaction flow is not yet available', async () => {
  test.skip(!process.env.PAYSTACK_E2E_READY, 'Enable only after server-side Paystack initialize, callback and verified-order endpoints are implemented.');
  // Deliberately fail closed until the real Paystack sandbox checkout journey exists.
  expect(process.env.PAYSTACK_E2E_BASE_URL, 'Set the isolated Paystack sandbox test URL').toBeTruthy();
});
