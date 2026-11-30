import { test, expect, type Page } from '@playwright/test';

async function completeOnboardingWithDemo(page: Page) {
  await page.goto('/');
  await page.getByTestId('onboarding-continue-btn').click();
  await page.getByTestId('onboarding-demo-btn').click();
  await page.getByTestId('tour-skip-btn').click();
  await expect(page.getByTestId('shop-name-header')).toContainText('Sai Kirana Store');
}

async function speakViaDebug(page: Page, transcript: string) {
  await page.getByTestId('open-debug-input-btn').click();
  await page.getByTestId('debug-transcript-input').fill(transcript);
  await page.getByTestId('debug-transcript-submit').click();
}

test.describe('Phase 1 E2E: Bol-Khata voice flows at 360px viewport', () => {
  test('E2E 1: Credit speak, read-back, yes, balance updates, stamp animation, undo works', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });
    page.on('response', (res) => {
      if (res.status() >= 400) errors.push(`HTTP ${res.status()} ${res.url()}`);
    });

    await completeOnboardingWithDemo(page);

    await expect(page.getByTestId('customer-row-Sharma ji')).toContainText('₹500');

    await speakViaDebug(page, 'Sharma ji ke 350 udhaar likho');
    await expect(page.getByTestId('confirm-sheet')).toBeVisible();
    await expect(page.getByTestId('confirm-sheet')).toContainText('Sharma ji');
    await expect(page.getByTestId('confirm-sheet')).toContainText('₹350');

    await page.getByTestId('confirm-haan').click();
    await expect(page.getByTestId('undo-banner')).toBeVisible();
    await expect(page.getByTestId('likh-liya-stamp')).toBeVisible();
    await expect(page.getByTestId('customer-row-Sharma ji')).toContainText('₹850');

    await page.getByTestId('undo-button').click();
    await expect(page.getByTestId('customer-row-Sharma ji')).toContainText('₹500');
    expect(errors).toEqual([]);
  });

  test('E2E 2: Payment with UPI and Paisa aa gaya follow-up', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await completeOnboardingWithDemo(page);
    await expect(page.getByTestId('customer-row-Verma ji')).toContainText('₹150');

    await speakViaDebug(page, 'Verma ji ne 150 UPI se bheje');
    await expect(page.getByTestId('confirm-sheet')).toContainText('Verma ji');
    await page.getByTestId('confirm-haan').click();

    // Expect UPI verification follow-up
    await expect(page.getByTestId('confirm-sheet')).toBeVisible();
    await expect(page.getByTestId('confirm-sheet')).toContainText('पैसा आ गया?');
    await page.getByTestId('confirm-haan').click();

    await expect(page.getByTestId('confirm-sheet')).toBeHidden();
    await expect(page.getByTestId('customer-row-Verma ji')).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test('E2E 3: Credit warning for Gupta ji and correction mid-confirmation', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await completeOnboardingWithDemo(page);
    await expect(page.getByTestId('customer-row-Gupta ji')).toContainText('₹300');

    await speakViaDebug(page, 'Gupta ji ke 200 udhaar');
    await expect(page.getByTestId('confirm-sheet')).toContainText('पहले से बाकी है');

    // Mid-confirmation correction: "nahi 300"
    await page.getByTestId('confirm-debug-reply').click();
    await page.getByTestId('debug-transcript-input').fill('nahi 300');
    await page.getByTestId('debug-transcript-submit').click();

    await expect(page.getByTestId('confirm-sheet')).toContainText('₹300');
    await page.getByTestId('confirm-haan').click();
    await expect(page.getByTestId('customer-row-Gupta ji')).toContainText('₹600');
    expect(errors).toEqual([]);
  });

  test('Mic button listens without premature timeout and parses spoken interim/final results', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    // Keep Auto STT on Browser mic so MockSpeechRecognition exercises the Web Speech timer even when .env has Sarvam configured
    await page.route('**/api/health', (route) =>
      route.fulfill({
        json: {
          ok: true,
          data: {
            llm: false,
            sttFile: false,
            supabase: false,
            llmProvider: null,
            sttFileProvider: null,
            timestamp: '2026-11-30T00:00:00.000Z',
          },
        },
      })
    );

    await page.addInitScript(() => {
      class MockSpeechRecognition {
        lang = 'hi-IN';
        continuous = false;
        interimResults = true;
        maxAlternatives = 3;
        onresult: ((ev: unknown) => void) | null = null;
        onerror: ((ev: unknown) => void) | null = null;
        onend: (() => void) | null = null;
        private timer: ReturnType<typeof setTimeout> | null = null;

        start() {
          // Simulate user waiting 1.6s before speaking (would have failed under old 1.2s pre-speech timer!)
          this.timer = setTimeout(() => {
            this.onresult?.({
              results: [
                {
                  isFinal: true,
                  length: 1,
                  0: { transcript: 'Sharma ji ke 250 udhaar likho', confidence: 0.95 },
                },
              ],
            });
            setTimeout(() => this.onend?.(), 100);
          }, 1600);
        }

        stop() {
          if (this.timer) clearTimeout(this.timer);
          this.onend?.();
        }

        abort() {
          if (this.timer) clearTimeout(this.timer);
        }
      }

      (window as unknown as { SpeechRecognition: unknown }).SpeechRecognition =
        MockSpeechRecognition;
    });

    await completeOnboardingWithDemo(page);
    await page.getByTestId('mic-button').click();

    await expect(page.getByTestId('confirm-sheet')).toBeVisible({ timeout: 5000 });
    await expect(page.getByTestId('confirm-sheet')).toContainText('Sharma ji');
    await expect(page.getByTestId('confirm-sheet')).toContainText('₹250');
    await page.getByTestId('confirm-haan').click();
    await expect(page.getByTestId('customer-row-Sharma ji')).toContainText('₹750');
    expect(errors).toEqual([]);
  });

  test('Pre-fills Type what I said and allows inline rupee edit without auto-cancelling', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await completeOnboardingWithDemo(page);
    await expect(page.getByTestId('customer-row-Sharma ji')).toContainText('₹500');

    await speakViaDebug(page, 'Sharma ji ke 350 udhaar likho');
    await expect(page.getByTestId('confirm-sheet')).toBeVisible();

    // Opening debug input from ConfirmSheet pre-fills the spoken transcript
    await page.getByTestId('confirm-debug-reply').click();
    await expect(page.getByTestId('debug-transcript-input')).toHaveValue(
      'Sharma ji ke 350 udhaar likho'
    );
    await page.getByTestId('debug-input-dialog').getByRole('button').first().click();
    await expect(page.getByTestId('confirm-sheet')).toBeVisible();

    // Inline amount edit on ConfirmSheet pauses timeout and recalculates read-back
    await page.getByTestId('confirm-edit-amount-btn').click();
    await expect(page.getByTestId('confirm-edit-amount-input')).toHaveValue('350');
    await page.getByTestId('confirm-edit-amount-input').fill('425');
    await page.getByTestId('confirm-edit-amount-save').click();

    await expect(page.getByTestId('confirm-sheet')).toContainText('₹425');
    await page.getByTestId('confirm-haan').click();
    await expect(page.getByTestId('customer-row-Sharma ji')).toContainText('₹925');
    expect(errors).toEqual([]);
  });
});
