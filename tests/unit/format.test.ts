import { describe, expect, it } from 'vitest';
import { formatWhatsAppUrl, normalizeWhatsAppDigits } from '@/i18n/format';

describe('WhatsApp URL and phone normalization', () => {
  it('strips country codes, leading zeros, hyphens, and spaces cleanly', () => {
    expect(normalizeWhatsAppDigits('+91 98765-43210')).toBe('919876543210');
    expect(normalizeWhatsAppDigits('09876543210')).toBe('919876543210');
    expect(normalizeWhatsAppDigits('(98765) 43210')).toBe('919876543210');
    expect(normalizeWhatsAppDigits('12345')).toBe('');
    expect(normalizeWhatsAppDigits(undefined)).toBe('');
  });

  it('builds a valid wa.me href with encoded text', () => {
    expect(formatWhatsAppUrl('+91 98765-43210', 'Namaste! ₹100 due')).toBe(
      'https://wa.me/919876543210?text=Namaste!%20%E2%82%B9100%20due'
    );
    expect(formatWhatsAppUrl(undefined, 'Hello')).toBe('https://wa.me/?text=Hello');
    expect(formatWhatsAppUrl('123', 'Hello')).toBe('https://wa.me/?text=Hello');
  });
});
