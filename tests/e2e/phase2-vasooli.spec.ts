import { test, expect, type Page } from '@playwright/test';

async function completeOnboardingWithDemo(page: Page) {
  await page.goto('/');
  await page.getByTestId('onboarding-continue-btn').click();
  await page.getByTestId('onboarding-demo-btn').click();
  await page.getByTestId('tour-skip-btn').click();
  await expect(page.getByTestId('shop-name-header')).toContainText('Sai Kirana Store');
}

test.describe('Phase 2 E2E: Bol-Vasooli Reminders & Weekly Cap', () => {
  test('E2E 4: voice-triggered reminders preview in Hindi & Marathi, Send opens wa.me, weekly cap respected', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });

    // Capture window.open calls to verify wa.me URL
    await page.addInitScript(() => {
      (window as unknown as { __openedUrls: string[] }).__openedUrls = [];
      window.open = ((url?: string | URL) => {
        (window as unknown as { __openedUrls: string[] }).__openedUrls.push(
          String(url ?? '')
        );
        return null;
      }) as typeof window.open;
    });

    await completeOnboardingWithDemo(page);

    // Speak "7 din se zyada baaki walon ko yaad dilao"
    await page.getByTestId('open-debug-input-btn').click();
    await page.getByTestId('debug-transcript-input').fill(
      '7 din se zyada baaki walon ko yaad dilao'
    );
    await page.getByTestId('debug-transcript-submit').click();

    await expect(page.getByTestId('confirm-sheet')).toContainText('4');
    await page.getByTestId('confirm-haan').click();

    // Should navigate to /vasooli with Reminder Preview open
    await expect(page).toHaveURL(/\/vasooli/);
    await expect(page.getByTestId('reminder-preview-section')).toBeVisible();

    // Hindi reminder for Sharma ji & Marathi reminder for Patil kaka
    await expect(page.getByTestId('reminder-card-Sharma ji')).toContainText('नमस्ते');
    await expect(page.getByTestId('reminder-card-Patil kaka')).toContainText('नमस्कार');

    // Click Send on Sharma ji -> opens wa.me with exact phone & encoded message
    await page.getByTestId('reminder-send-Sharma ji').click();
    const readOpened = () =>
      page.evaluate(() => (window as unknown as { __openedUrls: string[] }).__openedUrls);
    await expect.poll(async () => (await readOpened()).length).toBe(1);
    const openedUrls = await readOpened();
    expect(openedUrls[0]).toContain('https://wa.me/919000000101?text=');
    expect(decodeURIComponent(openedUrls[0])).toContain('500');

    // Re-running 7+ day reminders respects weekly cap (Sharma ji does NOT reappear)
    await page.getByTestId('generate-7day-reminders-btn').click();
    await expect(page.getByTestId('reminder-card-Sharma ji')).toHaveCount(0);
    await expect(page.getByTestId('reminder-card-Patil kaka')).toBeVisible();

    expect(errors).toEqual([]);
  });
});
