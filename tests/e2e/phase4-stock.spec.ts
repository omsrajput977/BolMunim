import { test, expect, type Page } from '@playwright/test';

async function completeOnboardingWithDemo(page: Page) {
  await page.goto('/');
  await page.getByTestId('onboarding-continue-btn').click();
  await page.getByTestId('onboarding-demo-btn').click();
  await page.getByTestId('tour-skip-btn').click();
  await expect(page.getByTestId('shop-name-header')).toContainText('Sai Kirana Store');
}

test.describe('Phase 4 E2E: Bol-Stock Low Stock, Supplier Order & Delivery Mismatch', () => {
  test('E2E 5: low stock to supplier order preview, then delivery mismatch', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });

    await page.addInitScript(() => {
      window.open = () => null;
    });

    await completeOnboardingWithDemo(page);

    // Go to Stock tab -> verify low stock Maggi and click Reorder All ("Order banao")
    await page.goto('/stock');
    await expect(page.getByTestId('stock-item-Maggi')).toContainText('6 packet');

    await page.getByTestId('reorder-all-btn').click();
    await expect(page.getByTestId('supplier-order-preview')).toBeVisible();
    await expect(page.getByTestId('supplier-order-preview')).toContainText('Maggi');
    await page.getByTestId('send-supplier-order-wa').click();

    // Receive Ramesh Traders open 5-bag Atta order with only 4 bags -> flags mismatch!
    await page.getByTestId('receive-order-Ramesh Traders').click();
    await expect(page.getByTestId('receive-delivery-modal')).toBeVisible();
    await page.getByTestId('receive-qty-Atta').fill('4');
    await page.getByTestId('confirm-receive-btn').click();

    await expect(page.getByTestId('delivery-mismatch-notice')).toContainText(
      '5 मँगाए, 4 आए (1 कम)'
    );
    await expect(page.getByTestId('supplier-order-Ramesh Traders')).toContainText(
      'कुछ माल आया'
    );
    expect(errors).toEqual([]);
  });
});
