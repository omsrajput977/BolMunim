import { test, expect, type Page } from '@playwright/test';

async function completeOnboardingWithDemo(page: Page) {
  await page.goto('/');
  await page.getByTestId('onboarding-continue-btn').click();
  await page.getByTestId('onboarding-demo-btn').click();
  await page.getByTestId('tour-skip-btn').click();
  await expect(page.getByTestId('shop-name-header')).toContainText('Sai Kirana Store');
}

test.describe('Phase 6 E2E: Offline Sync, Tamil Voice Switch & 360px Viewport Layout', () => {
  test('E2E 9: Offline quick entry updates sync badge, going online clears sync outbox', async ({
    context,
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await completeOnboardingWithDemo(page);
    // Backup is off by default: nothing leaves the phone.
    await expect(page.getByTestId('sync-status')).toContainText('सिर्फ़ इस फ़ोन पर');

    // Owner opts in to cloud backup in Settings; the snapshot uploads.
    await page.goto('/settings');
    const toggle = page.getByTestId('cloud-sync-toggle');
    await toggle.click();
    await expect(toggle).toBeChecked();
    await expect(page.getByTestId('sync-status')).toContainText('सिंक हो गया', { timeout: 15000 });
    await page.goto('/');

    // Go offline and add a Quick Entry
    await context.setOffline(true);
    await page.evaluate(() => window.dispatchEvent(new Event('offline')));

    await page.getByTestId('open-quick-entry-btn').click();
    await expect(page.getByTestId('quick-entry-modal')).toBeVisible();
    await page.getByTestId('quick-entry-modal').getByRole('button', { name: '1', exact: true }).click();
    await page.getByTestId('quick-entry-modal').getByRole('button', { name: '00', exact: true }).click();
    await page.getByTestId('quick-entry-udhaar').click();

    await expect(page.getByTestId('confirm-sheet')).toBeVisible();
    await page.getByTestId('confirm-haan').click();

    // Sync badge shows pending count while offline
    await expect(page.getByTestId('sync-status')).toContainText('सिंक बाकी');

    // Come back online -> sync clears outbox automatically
    await context.setOffline(false);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect(page.getByTestId('sync-status')).toContainText('सिंक हो गया', {
      timeout: 10000,
    });
    expect(errors).toEqual([]);
  });

  test('E2E 10: Voice switch to Tamil updates UI replies and Tamil reminder template, zero horizontal overflow across tabs', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });

    await completeOnboardingWithDemo(page);

    // Switch language to Tamil by voice
    await page.getByTestId('open-debug-input-btn').click();
    await page.getByTestId('debug-transcript-input').fill('Tamil mein bolo');
    await page.getByTestId('debug-transcript-submit').click();

    // Navigation & UI update to Tamil
    await expect(page.getByRole('navigation')).toContainText('கணக்கு');
    await expect(page.getByRole('navigation')).toContainText('வசூல்');

    // Check Tamil confirmation reply on a Tamil credit command
    await page.getByTestId('open-debug-input-btn').click();
    await page.getByTestId('debug-transcript-input').fill('Mrs. Iyer 100 ரூபாய் கடன் எழுது');
    await page.getByTestId('debug-transcript-submit').click();
    await expect(page.getByTestId('confirm-sheet')).toContainText('ரூபாய் கடன்');
    await page.getByTestId('confirm-haan').click();

    // Trigger reminder for Mrs. Iyer -> Tamil reminder template renders in Reminder Preview
    await page.getByTestId('open-debug-input-btn').click();
    await page.getByTestId('debug-transcript-input').fill('Mrs. Iyer நினைவூட்டு');
    await page.getByTestId('debug-transcript-submit').click();
    await expect(page.getByTestId('confirm-sheet')).toContainText('நினைவூட்ட');
    await page.getByTestId('confirm-haan').click();

    await expect(page).toHaveURL(/\/vasooli/);
    await expect(page.getByTestId('reminder-card-Mrs. Iyer')).toContainText('வணக்கம் Mrs. Iyer');

    // Verify Settings STT engine toggle works cleanly (whether .env has Sarvam set or not)
    const healthJson = (await (await page.request.get('/api/health')).json()) as {
      data?: { sttFile?: boolean; sttFileProvider?: string | null };
    };
    await page.goto('/settings');
    await page.getByTestId('stt-engine-cloud').click();
    if (healthJson.data?.sttFile) {
      await expect(page.getByTestId('cloud-stt-missing-note')).toBeHidden();
      if (healthJson.data.sttFileProvider) {
        await expect(page.getByTestId('settings-health-status')).toContainText(
          healthJson.data.sttFileProvider
        );
      }
    } else {
      await expect(page.getByTestId('cloud-stt-missing-note')).toBeVisible();
    }
    await page.getByTestId('stt-engine-auto').click();

    // Verify 360px viewport width has zero horizontal overflow across primary routes
    for (const route of ['/', '/vasooli', '/stock', '/order', '/hisaab', '/settings', '/help']) {
      await page.goto(route);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth
      );
      expect(overflow).toBe(false);
    }

    expect(errors).toEqual([]);
  });

  test('E2E 11: Auto engine routes live mic through CloudSttProvider (Sarvam) when enabled', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    await page.route('**/api/health', (route) =>
      route.fulfill({
        json: {
          ok: true,
          data: {
            llm: false,
            sttFile: true,
            supabase: false,
            llmProvider: null,
            sttFileProvider: 'sarvam',
            timestamp: '2026-11-30T00:00:00.000Z',
          },
        },
      })
    );
    await page.route('**/api/stt-file', (route) =>
      route.fulfill({
        json: {
          ok: true,
          data: {
            transcript: 'Sharma ji ke 350 udhaar likho.',
            confidence: 0.94,
            detectedLanguage: 'hi-IN',
          },
        },
      })
    );

    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'mediaDevices', {
        configurable: true,
        value: {
          getUserMedia: async () => ({
            getTracks: () => [{ stop: () => {} }],
          }),
        },
      });
      class FakeMediaRecorder {
        state = 'inactive';
        mimeType = 'audio/webm';
        ondataavailable: ((e: { data: Blob }) => void) | null = null;
        onstop: (() => void) | null = null;
        onerror: (() => void) | null = null;
        start() {
          this.state = 'recording';
        }
        stop() {
          if (this.state !== 'recording') return;
          this.state = 'inactive';
          this.ondataavailable?.({ data: new Blob(['fake-audio'], { type: 'audio/webm' }) });
          this.onstop?.();
        }
      }
      (window as unknown as { MediaRecorder: unknown }).MediaRecorder = FakeMediaRecorder;
    });

    await completeOnboardingWithDemo(page);
    await page.getByTestId('mic-button').click();
    await expect(page.getByTestId('mic-button')).toContainText(/बोलिए|Go ahead|सुन रहे|Listening/);
    // Second tap stops recording and triggers CloudSttProvider -> /api/stt-file
    await page.getByTestId('mic-button').click();

    await expect(page.getByTestId('confirm-sheet')).toBeVisible({ timeout: 5000 });
    await expect(page.getByTestId('confirm-sheet')).toContainText('Sharma ji');
    await expect(page.getByTestId('confirm-sheet')).toContainText('₹350');
    await page.getByTestId('confirm-haan').click();
    await expect(page.getByTestId('customer-row-Sharma ji')).toContainText('₹850');
    expect(errors).toEqual([]);
  });
});
