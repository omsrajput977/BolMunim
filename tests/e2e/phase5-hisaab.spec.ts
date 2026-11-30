import { test, expect, type Page } from '@playwright/test';

async function completeOnboardingWithDemo(page: Page) {
  await page.goto('/');
  await page.getByTestId('onboarding-continue-btn').click();
  await page.getByTestId('onboarding-demo-btn').click();
  await page.getByTestId('tour-skip-btn').click();
  await expect(page.getByTestId('shop-name-header')).toContainText('Sai Kirana Store');
}

test.describe('Phase 5 E2E: Bol-Hisaab Day Close & Reports', () => {
  test('E2E 8: Day close with a Rs. 150 cash mismatch and Financial Passport view', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });

    await completeOnboardingWithDemo(page);
    await page.goto('/hisaab');

    // Read expected cash & expected UPI from the UI
    const expectedCashText = await page.getByTestId('expected-cash-value').textContent();
    const expectedUpiText = await page.getByTestId('expected-upi-value').textContent();
    const expectedCashRupees = Number((expectedCashText ?? '').replace(/[^0-9]/g, ''));
    const expectedUpiRupees = Number((expectedUpiText ?? '').replace(/[^0-9]/g, ''));

    // Enter counted cash Rs. 150 short
    await page.getByTestId('dayclose-cash-input').fill(String(expectedCashRupees - 150));
    await page.getByTestId('dayclose-upi-input').fill(String(expectedUpiRupees));
    await page.getByTestId('dayclose-submit-btn').click();

    await expect(page.getByTestId('dayclose-result-banner')).toContainText('150');

    // Also open Financial Passport & GST Summary
    await page.getByTestId('open-passport-btn').click();
    await expect(page.getByTestId('hisaab-report-modal')).toContainText('Sai Kirana Store');
    await expect(page.getByTestId('hisaab-report-modal')).toContainText('voice-captured');

    expect(errors).toEqual([]);
  });
});
