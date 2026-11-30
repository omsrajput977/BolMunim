import { test, expect } from '@playwright/test';

test.describe('First run: empty shop + 30-second tour', () => {
  test('a new shop starts empty, the tour plays in the chosen language and can be skipped', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.goto('/');
    await page.getByTestId('onboarding-lang-en').click();
    await page.getByTestId('onboarding-continue-btn').click();

    // Name fields start empty: no "Sai Kirana Store" pre-filled.
    await expect(page.getByTestId('onboarding-shop-input')).toHaveValue('');
    await page.getByTestId('onboarding-shop-input').fill('Laxmi General Store');
    await page.getByTestId('onboarding-owner-input').fill('Meena');
    await page.getByTestId('onboarding-start-btn').click();

    // Tour opens in English and advances with Next.
    const tour = page.getByTestId('welcome-tour');
    await expect(tour).toBeVisible();
    await expect(tour).toContainText('A munim that listens');
    await page.getByTestId('tour-next-btn').click();
    await expect(tour).toContainText('Speak, check, saved');
    await page.getByTestId('tour-skip-btn').click();
    await expect(tour).toBeHidden();

    // Empty shop: no demo customers, welcome card instead.
    await expect(page.getByTestId('shop-name-header')).toContainText('Laxmi General Store');
    await expect(page.getByTestId('home-empty-state')).toBeVisible();
    await expect(page.getByText('Patil kaka')).toHaveCount(0);
    await expect(page.getByTestId('today-sales-total')).toContainText('0');

    // Tour can be replayed, and stays dismissed after reload.
    await page.getByTestId('home-watch-tour-btn').click();
    await expect(tour).toBeVisible();
    await page.getByTestId('tour-skip-btn').click();
    await page.reload();
    await expect(page.getByTestId('home-empty-state')).toBeVisible();
    await expect(tour).toBeHidden();

    expect(errors).toEqual([]);
  });

  test('the tour auto-advances through all six slides in about 30 seconds', async ({ page }) => {
    await page.goto('/');
    await page.getByTestId('onboarding-lang-hi').click();
    await page.getByTestId('onboarding-continue-btn').click();
    await page.getByTestId('onboarding-start-btn').click();
    const tour = page.getByTestId('welcome-tour');
    await expect(tour).toContainText('सुनने वाला मुनीम');
    await expect(page.getByTestId('tour-start-btn')).toBeVisible({ timeout: 30_000 });
    await page.getByTestId('tour-start-btn').click();
    await expect(tour).toBeHidden();
    // Default name in the chosen language when the owner leaves it blank.
    await expect(page.getByTestId('shop-name-header')).toContainText('मेरी किराना दुकान');
  });
});
