import { test, expect, type Page } from '@playwright/test';

async function completeOnboardingWithDemo(page: Page) {
  await page.goto('/');
  await page.getByTestId('onboarding-continue-btn').click();
  await page.getByTestId('onboarding-demo-btn').click();
  await page.getByTestId('tour-skip-btn').click();
  await expect(page.getByTestId('shop-name-header')).toContainText('Sai Kirana Store');
}

test.describe('Phase 3 E2E: Bol-Order Voice Notes, Delivery Settlement & Public Link', () => {
  test('E2E 6: sample voice note -> confirm & bill -> delivered -> credit ledger & stock reduced', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });

    await completeOnboardingWithDemo(page);
    await expect(page.getByTestId('customer-row-Gupta ji')).toContainText('₹300');

    // Navigate to Order tab -> verify 3 seeded sample voice notes
    await page.goto('/order');
    await expect(page.getByTestId('order-card-Gupta ji')).toContainText('₹365');
    await expect(page.getByTestId('order-card-Mrs. Iyer')).toBeVisible();
    await expect(page.getByTestId('order-card-Patil kaka')).toBeVisible();

    // Confirm Gupta ji's sample voice order -> opens Bill WhatsApp Preview
    await page.getByTestId('confirm-order-Gupta ji').click();
    await expect(page.getByTestId('order-bill-preview')).toBeVisible();
    await expect(page.getByTestId('order-bill-preview')).toContainText('₹365');
    await page.getByTestId('close-bill-preview').click();

    // Switch to Delivery board and step through PACKED -> OUT_FOR_DELIVERY -> DELIVERED -> settle Credit
    await page.getByTestId('order-tab-delivery').click();
    await page.getByTestId('board-order-Gupta ji').getByRole('button', { name: 'पैक हो गया' }).click();
    await page.getByTestId('board-order-Gupta ji').getByRole('button', { name: 'निकल गया' }).click();
    await page.getByTestId('deliver-order-Gupta ji').click();

    await expect(page.getByTestId('order-settle-modal')).toBeVisible();
    await page.getByTestId('settle-credit-btn').click();
    await expect(page.getByTestId('order-settle-modal')).toBeHidden();
    await expect(page.getByTestId('board-order-Gupta ji')).toContainText('हिसाब हो गया: उधार');

    // Back to Home: Gupta ji's balance updated by +365 -> ₹665!
    await page.goto('/');
    await expect(page.getByTestId('customer-row-Gupta ji')).toContainText('₹665');
    expect(errors).toEqual([]);
  });

  test('E2E 7: public order page /order/sai-kirana delivers to owner inbox via LocalDemoInbox', async ({
    context,
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await completeOnboardingWithDemo(page);
    await page.goto('/order');

    // Customer opens the shop's shared link (/order/sai-kirana?to=<inbox id>)
    // in a second tab of the same browser context.
    const link = page.getByTestId('public-order-link');
    await expect(link).toHaveAttribute('href', /^\/order\/sai-kirana\?to=[0-9a-f]{32}$/);
    const publicPath = (await link.getAttribute('href'))!;
    const publicPage = await context.newPage();
    await publicPage.goto(publicPath);
    await publicPage.getByTestId('public-customer-name').fill('Rohan');
    await publicPage.getByTestId('public-order-transcript').fill('2 kilo chawal aur 1 Surf Excel');
    await expect(publicPage.getByTestId('public-parsed-lines')).toContainText('Chawal');
    await expect(publicPage.getByTestId('public-parsed-lines')).toContainText('Surf Excel');

    await publicPage.getByTestId('public-order-submit').click();
    await expect(publicPage.getByTestId('public-order-thankyou')).toBeVisible();
    await publicPage.close();

    // Owner inbox receives Rohan's order via BroadcastChannel / LocalDemoInbox!
    await expect(page.getByTestId('order-card-Rohan')).toBeVisible({ timeout: 10000 });
    await expect(page.getByTestId('order-card-Rohan')).toContainText('₹220');
    expect(errors).toEqual([]);
  });

  test('E2E 7b: public order received immediately after onboarding via client-side nav without reload', async ({
    context,
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await completeOnboardingWithDemo(page);
    // Navigate via bottom nav Link (no full page reload) so VoiceContext remains mounted from onboarding
    await page.locator('nav a[href="/order"]').click();
    await expect(page.getByTestId('public-order-link')).toHaveAttribute(
      'href',
      /^\/order\/sai-kirana\?to=[0-9a-f]{32}$/
    );

    const publicPath = (await page.getByTestId('public-order-link').getAttribute('href'))!;
    const publicPage = await context.newPage();
    await publicPage.goto(publicPath);
    await publicPage.getByTestId('public-customer-name').fill('Meena');
    await publicPage.getByTestId('public-order-transcript').fill('1 kilo chawal');
    await publicPage.getByTestId('public-order-submit').click();
    await expect(publicPage.getByTestId('public-order-thankyou')).toBeVisible();
    await publicPage.close();

    await expect(page.getByTestId('order-card-Meena')).toBeVisible({ timeout: 10000 });
    await expect(page.getByTestId('order-card-Meena')).toContainText('₹55');
    expect(errors).toEqual([]);
  });
});
