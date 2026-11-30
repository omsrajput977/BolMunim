'use client';

import React from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { getDb } from '@/db/schema';
import { t } from '@/i18n';
import { useVoice } from '@/ui/VoiceContext';
import { startWelcomeTour } from '@/ui/tourState';

const DEMO_GROUPS = [
  {
    title: 'Bol-Khata',
    phrases: [
      'Aaj ka hisaab shuru',
      'Sharma ji ke 350 udhaar likho',
      'Sharma ji ne 200 diye aur Verma ji ke 100 udhaar likho',
      'Sharma ji ne 200 diye',
      'Verma ji ne 150 UPI se bheje',
      'aaj 12 packet Maggi bika 168 cash',
      'bijli bill 1800 diya',
      'ghar ke liye 500 nikale',
      'Sharma ji ka kitna baaki hai',
      'kiska kitna baaki hai',
      'Raju ko 500 advance diya',
    ],
  },
  {
    title: 'Bol-Vasooli',
    phrases: [
      '7 din se zyada baaki walon ko yaad dilao',
      'Verma ji ne kaha Friday ko denge',
      'Sharma ji ki limit 1000 rakho',
      'Gupta ji ka 300 write off karo',
    ],
  },
  {
    title: 'Bol-Stock & Bol-Order',
    phrases: [
      'Maggi khatam',
      'atta kam hai Ramesh ko 5 bag ka order bhejo',
      'order aa gaya 4 bag atta',
      'Gupta ji ka order 2 kilo chawal ek Surf Excel 1 litre tel delivery karni hai',
    ],
  },
  {
    title: 'Bol-Hisaab',
    phrases: [
      'aaj ka profit kitna',
      'is hafte sabse zyada kya bika',
      'din ka hisaab band karo cash 4200 UPI 6100',
    ],
  },
];

export default function HelpPage() {
  const db = getDb();
  const shops = useLiveQuery(() => db.shops.toArray(), [], []);
  const { submitTranscript } = useVoice();
  const lang = shops[0]?.language ?? 'hi';

  return (
    <div className="p-4 space-y-5">
      <div>
        <h2 className="text-[28px] font-bold">{t(lang, 'nav.help')}</h2>
        <p className="text-base text-ink/80 mt-1">{t(lang, 'tagline')}</p>
        <button
          type="button"
          data-testid="help-watch-tour-btn"
          onClick={() => void startWelcomeTour(db)}
          className="mt-3 w-full min-h-[52px] rounded-2xl bg-ink text-paper font-bold text-base inline-flex items-center justify-center gap-2 shadow-md"
        >
          <svg viewBox="0 0 24 24" className="w-5 h-5" fill="currentColor" aria-hidden="true">
            <path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z" />
          </svg>
          {t(lang, 'home.watch_tour')}
        </button>
      </div>

      {DEMO_GROUPS.map((group) => (
        <section key={group.title} className="space-y-2">
          <h3 className="text-[22px] font-bold text-bahi-red">{group.title}</h3>
          <div className="space-y-2">
            {group.phrases.map((phrase) => (
              <button
                key={phrase}
                type="button"
                onClick={() => submitTranscript(phrase, 'debug_input')}
                className="w-full min-h-[56px] px-3.5 py-2.5 rounded-bahi border border-rule bg-white text-left font-medium text-base hover:border-ink"
              >
                &ldquo;{phrase}&rdquo;
              </button>
            ))}
          </div>
        </section>
      ))}

      <section className="p-3.5 rounded-bahi border border-rule bg-white space-y-2 text-sm text-ink/85">
        <h3 className="font-bold text-base">{t(lang, 'help.limits_title')}</h3>
        <p>{t(lang, 'honest_limits.whatsapp')}</p>
        <p>{t(lang, 'honest_limits.upi')}</p>
        <p>{t(lang, 'honest_limits.tax_disclaimer')}</p>
      </section>
    </div>
  );
}
