import { test, expect, type Page } from '@playwright/test';

type Segment = { at: number; alts: string[] };

/** Fake Chrome recogniser that emits final segments on a timeline. */
async function mockRecognizer(page: Page, segments: Segment[]) {
  // Keep Auto STT on Browser mic so MockSpeechRecognition runs even when .env configures Sarvam.
  await page.route('**/api/health', (route) =>
    route.fulfill({
      json: {
        ok: true,
        data: {
          llm: false,
          sttFile: false,
          tts: false,
          supabase: false,
          llmProvider: null,
          sttFileProvider: null,
          ttsProvider: null,
          timestamp: '2026-11-30T00:00:00.000Z',
        },
      },
    })
  );
  await page.addInitScript((segs: Segment[]) => {
    class MockSpeechRecognition {
      lang = 'hi-IN';
      continuous = false;
      interimResults = true;
      maxAlternatives = 3;
      onresult: ((ev: unknown) => void) | null = null;
      onerror: ((ev: unknown) => void) | null = null;
      onend: (() => void) | null = null;
      private timers: ReturnType<typeof setTimeout>[] = [];

      start() {
        const results: unknown[] = [];
        segs.forEach((seg) => {
          this.timers.push(
            setTimeout(() => {
              const r: Record<string, unknown> = { isFinal: true, length: seg.alts.length };
              seg.alts.forEach((txt, i) => {
                r[i] = { transcript: txt, confidence: 0.9 - i * 0.1 };
              });
              results.push(r);
              this.onresult?.({ results: [...results] });
              // Single-shot Chrome would end here, cutting the sentence.
              if (!this.continuous) this.stop();
            }, seg.at)
          );
        });
      }

      stop() {
        this.timers.forEach(clearTimeout);
        this.timers = [];
        setTimeout(() => this.onend?.(), 20);
      }

      abort() {
        this.timers.forEach(clearTimeout);
      }
    }
    (window as unknown as { SpeechRecognition: unknown }).SpeechRecognition = MockSpeechRecognition;
  }, segments);
}

async function onboardWithDemo(page: Page) {
  await page.goto('/');
  await page.getByTestId('onboarding-continue-btn').click();
  await page.getByTestId('onboarding-demo-btn').click();
  await page.getByTestId('tour-skip-btn').click();
  await expect(page.getByTestId('shop-name-header')).toContainText('Sai Kirana Store');
}

test.describe('Mic: natural pauses and best-guess pick', () => {
  test('a mid-sentence pause does not cut the command in half', async ({ page }) => {
    await mockRecognizer(page, [
      { at: 400, alts: ['शर्मा जी के'] },
      { at: 1600, alts: ['250 उधार लिखो'] },
    ]);
    await onboardWithDemo(page);
    await page.getByTestId('mic-button').click();
    const sheet = page.getByTestId('confirm-sheet');
    await expect(sheet).toBeVisible({ timeout: 8000 });
    await expect(sheet).toContainText('Sharma ji');
    await expect(sheet).toContainText('₹250');
  });

  test('uses the guess the parser understands when guess #1 is a near-miss', async ({ page }) => {
    await mockRecognizer(page, [
      { at: 400, alts: ['शर्मा जी 250 उधर लिखो', 'शर्मा जी ने 250 दिए'] },
    ]);
    await onboardWithDemo(page);
    await page.getByTestId('mic-button').click();
    const sheet = page.getByTestId('confirm-sheet');
    await expect(sheet).toBeVisible({ timeout: 8000 });
    await expect(sheet).toContainText('Sharma ji');
    await expect(sheet).toContainText('₹250');
  });

  test('Devanagari payment is recorded as a payment, not a sale', async ({ page }) => {
    await mockRecognizer(page, [{ at: 400, alts: ['शर्मा जी ने 200 दिए'] }]);
    await onboardWithDemo(page);
    const before = await page.getByTestId('today-sales-total').textContent();
    await page.getByTestId('mic-button').click();
    await expect(page.getByTestId('confirm-sheet')).toBeVisible({ timeout: 8000 });
    await page.getByTestId('confirm-haan').click();
    await expect(page.getByTestId('customer-row-Sharma ji')).toContainText('₹300');
    await expect(page.getByTestId('today-sales-total')).toHaveText(before ?? '');
  });
});
