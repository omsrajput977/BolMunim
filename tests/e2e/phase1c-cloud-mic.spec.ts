import path from 'node:path';
import { test, expect } from '@playwright/test';

// Real Chrome capture: the fake microphone plays a recorded Hindi sentence
// ("अंकित पांडे ने 300 का उधार लिया है"), so MediaRecorder, silence detection
// and the in-browser 16 kHz WAV conversion all run for real. Only Sarvam
// itself is stubbed, so this needs no API key.
const FIXTURE = path.resolve(__dirname, '../fixtures/ankit-hi.wav');

test.use({
  launchOptions: {
    args: [
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      `--use-file-for-fake-audio-capture=${FIXTURE}`,
    ],
  },
  permissions: ['microphone'],
});

test('cloud mic records real audio, uploads 16 kHz WAV and shows the parsed entry', async ({ page }) => {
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

  let uploadedSampleRate = 0;
  let uploadedLang = '';
  await page.route('**/api/stt-file', async (route) => {
    if (route.request().method() !== 'POST') return route.fulfill({ json: { ok: true, data: {} } });
    const body = route.request().postDataBuffer() ?? Buffer.alloc(0);
    const riff = body.indexOf('RIFF');
    if (riff >= 0 && body.toString('latin1', riff + 8, riff + 12) === 'WAVE') {
      uploadedSampleRate = body.readUInt32LE(riff + 24);
    }
    uploadedLang = /name="lang"\r\n\r\n(\w+)/.exec(body.toString('latin1'))?.[1] ?? '';
    // What Sarvam saaras:v4 (translit) returned for this recording.
    return route.fulfill({
      json: {
        ok: true,
        data: { transcript: 'Ankit Pandey ne teen sau ka udhaar liya hai.', confidence: 0.9 },
      },
    });
  });

  await page.goto('/');
  await page.getByTestId('onboarding-lang-hi').click();
  await page.getByTestId('onboarding-continue-btn').click();
  await page.getByTestId('onboarding-start-btn').click();
  await page.getByTestId('tour-skip-btn').click();

  await page.getByTestId('mic-button').click();
  const sheet = page.getByTestId('confirm-sheet');
  await expect(sheet).toBeVisible({ timeout: 20_000 });
  expect(uploadedSampleRate).toBe(16_000);
  expect(uploadedLang).toBe('hi');

  // New customer -> confirm amount -> saved in the khata.
  await expect(sheet).toContainText('Ankit Pandey');
  await page.getByTestId('confirm-haan').click();
  await expect(sheet).toContainText('₹300');
  await page.getByTestId('confirm-haan').click();
  await expect(page.getByTestId('customer-row-Ankit Pandey')).toContainText('₹300');
  expect(errors).toEqual([]);
});
