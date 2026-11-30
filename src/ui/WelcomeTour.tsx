'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { Lang } from '@/db/types';
import { t } from '@/i18n';
import { WebSpeechTtsProvider } from '@/voice/webSpeechTts';
import {
  BagOrderIcon,
  BellRupeeIcon,
  BookIcon,
  BoxIcon,
  ChartIcon,
  CheckCircleIcon,
  MicIcon,
} from './Icons';

/** Six slides x 5 s = the 30-second first-run walkthrough. */
const SLIDE_MS = 5000;
const SLIDES = ['s1', 's2', 's3', 's4', 's5', 's6'] as const;
type SlideKey = (typeof SLIDES)[number];

export function WelcomeTour({ lang, onDone }: { lang: Lang; onDone: () => void }) {
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [sound, setSound] = useState(true);
  const ttsRef = useRef<WebSpeechTtsProvider | null>(null);

  const slide = SLIDES[index];
  const isLast = index === SLIDES.length - 1;

  useEffect(() => {
    ttsRef.current = new WebSpeechTtsProvider();
    return () => ttsRef.current?.stop();
  }, []);

  // Narrate each slide in the shop's language (title + body).
  useEffect(() => {
    const tts = ttsRef.current;
    if (!tts) return;
    if (!sound) {
      tts.stop();
      return;
    }
    void tts.speak(`${t(lang, `tour.${slide}_title`)}. ${t(lang, `tour.${slide}_body`)}`, {
      lang,
      rate: 1.05,
    });
  }, [slide, sound, lang]);

  const finish = useCallback(() => {
    ttsRef.current?.stop();
    onDone();
  }, [onDone]);

  const next = useCallback(() => {
    if (isLast) finish();
    else setIndex((i) => i + 1);
  }, [isLast, finish]);

  const back = () => setIndex((i) => Math.max(0, i - 1));

  // Keyboard support for desktop judges.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') next();
      if (e.key === 'ArrowLeft') back();
      if (e.key === 'Escape') finish();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [next, finish]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t(lang, 'tour.label')}
      data-testid="welcome-tour"
      className="fixed inset-0 z-[60] bg-paper text-ink flex justify-center"
    >
      <div className="w-full max-w-md flex flex-col safe-top safe-bottom">
        {/* Story-style progress */}
        <div className="px-4 pt-3 flex gap-1.5" aria-hidden="true">
          {SLIDES.map((key, i) => (
            <div key={key} className="h-1 flex-1 rounded-full bg-rule overflow-hidden">
              {i < index && <div className="h-full w-full bg-bahi-red" />}
              {i === index && !isLast && (
                <div
                  key={`fill-${index}`}
                  className="h-full bg-bahi-red tour-progress"
                  style={{
                    animationDuration: `${SLIDE_MS}ms`,
                    animationPlayState: paused ? 'paused' : 'running',
                  }}
                  onAnimationEnd={next}
                />
              )}
              {i === index && isLast && <div className="h-full w-full bg-bahi-red" />}
            </div>
          ))}
        </div>

        <div className="px-4 pt-3 flex items-center justify-between">
          <span className="text-sm font-bold text-ink/70">
            {index + 1} / {SLIDES.length}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              data-testid="tour-sound-btn"
              onClick={() => setSound((s) => !s)}
              aria-label={t(lang, sound ? 'tour.sound_off' : 'tour.sound_on')}
              aria-pressed={sound}
              className="w-11 h-11 rounded-full border border-rule bg-white inline-flex items-center justify-center"
            >
              <SpeakerIcon muted={!sound} />
            </button>
            <button
              type="button"
              data-testid="tour-skip-btn"
              onClick={finish}
              className="min-h-[44px] px-4 rounded-full border border-rule bg-white font-bold text-base"
            >
              {t(lang, 'common.skip')}
            </button>
          </div>
        </div>

        {/* Hold anywhere on the stage to pause, like a story. */}
        <div
          className="flex-1 flex flex-col px-6 pt-4 select-none"
          onPointerDown={() => setPaused(true)}
          onPointerUp={() => setPaused(false)}
          onPointerLeave={() => setPaused(false)}
          onPointerCancel={() => setPaused(false)}
        >
          <div key={slide} className="flex-1 flex flex-col">
            <div className="flex-1 min-h-[240px] flex items-center justify-center">
              <Illustration slide={slide} lang={lang} />
            </div>
            <div className="tour-rise pb-2">
              <h2 className="text-[28px] font-bold leading-tight">{t(lang, `tour.${slide}_title`)}</h2>
              <p className="text-lg text-ink/80 mt-2 leading-snug">{t(lang, `tour.${slide}_body`)}</p>
            </div>
          </div>
          <p className="text-xs text-ink/50 text-center pt-2">{t(lang, 'tour.hold_hint')}</p>
        </div>

        <div className="px-4 pt-3 pb-4 grid grid-cols-[auto_1fr] gap-3">
          <button
            type="button"
            onClick={back}
            disabled={index === 0}
            className="min-h-[56px] px-5 rounded-2xl border-2 border-rule font-bold text-lg disabled:opacity-40"
          >
            {t(lang, 'common.back')}
          </button>
          <button
            type="button"
            data-testid={isLast ? 'tour-start-btn' : 'tour-next-btn'}
            onClick={next}
            className="min-h-[56px] rounded-2xl bg-bahi-red text-paper font-bold text-lg shadow-lg shadow-bahi-red/20 active:scale-[0.98] transition-transform"
          >
            {isLast ? t(lang, 'tour.start') : t(lang, 'tour.next')}
          </button>
        </div>
      </div>
    </div>
  );
}

function Illustration({ slide, lang }: { slide: SlideKey; lang: Lang }) {
  switch (slide) {
    case 's1':
      return (
        <div className="relative w-56 h-56 flex items-center justify-center">
          <span className="absolute inset-0 rounded-full bg-marigold/15 tour-ring" />
          <span className="absolute inset-6 rounded-full bg-marigold/20 tour-ring [animation-delay:400ms]" />
          <span className="relative w-32 h-32 rounded-full bg-ink text-paper flex flex-col items-center justify-center shadow-2xl shadow-ink/30 ring-4 ring-marigold/80">
            <MicIcon className="w-12 h-12" />
            <span className="flex gap-1 mt-2 h-4 items-center" aria-hidden="true">
              {[0, 1, 2, 3, 4].map((i) => (
                <span
                  key={i}
                  className="waveform-bar w-1 h-4 rounded-full bg-marigold"
                  style={{ animationDelay: `${i * 110}ms` }}
                />
              ))}
            </span>
          </span>
        </div>
      );
    case 's2':
      return (
        <div className="w-full max-w-[320px] space-y-3">
          <div className="tour-pop flex justify-end">
            <div className="max-w-[85%] rounded-2xl rounded-br-sm bg-ink text-paper px-4 py-3 text-lg font-bold shadow-lg">
              <MicIcon className="w-4 h-4 inline -mt-1 mr-1.5 text-marigold" />
              &ldquo;{t(lang, 'tour.phrase')}&rdquo;
            </div>
          </div>
          <div className="tour-pop [animation-delay:900ms] rounded-2xl bg-white border border-rule p-4 shadow-md flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="font-bold text-lg truncate">{t(lang, 'tour.name1')}</div>
              <div className="text-sm text-ink/70">{t(lang, 'labels.entry.CREDIT_GIVEN')}</div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <span className="animate-stamp-land [animation-delay:1500ms] px-2 py-0.5 rounded-full border-2 border-bahi-red text-bahi-red text-xs font-bold">
                {t(lang, 'undo.stamp')}
              </span>
              <span className="text-xl font-bold tnum text-bad">₹200</span>
            </div>
          </div>
        </div>
      );
    case 's3': {
      const rows = [
        { name: t(lang, 'tour.name1'), amt: '₹800', dot: 'bg-bad' },
        { name: t(lang, 'tour.name2'), amt: '₹500', dot: 'bg-marigold' },
        { name: t(lang, 'tour.name3'), amt: '₹400', dot: 'bg-ok' },
      ];
      return (
        <div className="w-full max-w-[320px] rounded-2xl bg-white border border-rule shadow-md overflow-hidden">
          <div className="bg-bahi-red text-paper px-4 py-2.5 flex items-center gap-2 font-bold">
            <BookIcon className="w-5 h-5" /> {t(lang, 'tabs.khata')}
          </div>
          {rows.map((r, i) => (
            <div
              key={r.name}
              className="tour-slide-in flex items-center gap-3 px-4 py-3 border-t border-rule first:border-t-0"
              style={{ animationDelay: `${200 + i * 250}ms` }}
            >
              <span className="w-10 h-10 rounded-full bg-paper border border-rule flex items-center justify-center font-bold">
                {r.name.slice(0, 1)}
              </span>
              <span className="flex-1 min-w-0 font-bold truncate">{r.name}</span>
              <span className={`w-2.5 h-2.5 rounded-full ${r.dot}`} aria-hidden="true" />
              <span className="font-bold tnum text-bad">{r.amt}</span>
            </div>
          ))}
        </div>
      );
    }
    case 's4':
      return (
        <div className="w-full max-w-[320px] space-y-3">
          <div className="tour-pop mx-auto w-16 h-16 rounded-2xl bg-bahi-red text-paper flex items-center justify-center shadow-lg">
            <BellRupeeIcon className="w-8 h-8" />
          </div>
          <div className="tour-pop [animation-delay:600ms] rounded-2xl rounded-tl-sm bg-[#DCF8C6] text-[#111B21] px-4 py-3 shadow-md">
            <p className="text-base font-medium leading-snug">{t(lang, 'tour.reminder')}</p>
            <div className="flex justify-end items-center gap-1 text-xs text-[#53BDEB] mt-1">
              <CheckCircleIcon className="w-3.5 h-3.5" /> WhatsApp
            </div>
          </div>
        </div>
      );
    case 's5':
      return (
        <div className="w-full max-w-[320px] grid grid-cols-2 gap-3">
          <div className="tour-pop rounded-2xl bg-white border border-rule p-4 shadow-md">
            <BoxIcon className="w-7 h-7 text-warn" />
            <div className="mt-3 h-2 rounded-full bg-rule overflow-hidden">
              <div className="h-full bg-warn tour-drain" />
            </div>
            <p className="text-sm font-bold mt-2 leading-snug">{t(lang, 'tour.low_stock')}</p>
          </div>
          <div className="tour-pop [animation-delay:300ms] rounded-2xl bg-white border border-rule p-4 shadow-md">
            <BagOrderIcon className="w-7 h-7 text-bahi-red" />
            <QrGlyph />
          </div>
          <div className="tour-pop [animation-delay:600ms] col-span-2 rounded-2xl bg-amber-50 border border-warn/30 px-4 py-3 text-sm font-bold text-warn">
            {t(lang, 'tour.expiry')}
          </div>
        </div>
      );
    case 's6':
      return (
        <div className="w-full max-w-[320px] rounded-2xl bg-white border border-rule p-5 shadow-md">
          <div className="flex items-center gap-2 font-bold">
            <ChartIcon className="w-5 h-5 text-bahi-red" /> {t(lang, 'tabs.hisaab')}
          </div>
          <div className="mt-4 h-28 flex items-end gap-2.5" aria-hidden="true">
            {[45, 70, 55, 85, 65, 100].map((h, i) => (
              <div
                key={i}
                className="flex-1 rounded-t-md bg-ink tour-grow"
                style={{ height: `${h}%`, animationDelay: `${i * 120}ms`, opacity: i === 5 ? 1 : 0.75 }}
              />
            ))}
          </div>
          <div className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-paper border border-rule px-3 py-1 text-sm font-bold">
            <LockGlyph /> {t(lang, 'tour.private')}
          </div>
        </div>
      );
  }
}

function SpeakerIcon({ muted }: { muted: boolean }) {
  return (
    <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M11 5 6 9H3v6h3l5 4V5z" />
      {muted ? (
        <path d="m22 9-6 6M16 9l6 6" />
      ) : (
        <path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13" />
      )}
    </svg>
  );
}

function LockGlyph() {
  return (
    <svg viewBox="0 0 24 24" className="w-4 h-4 text-ok" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="4" y="11" width="16" height="10" rx="2" />
      <path d="M8 11V7a4 4 0 0 1 8 0v4" />
    </svg>
  );
}

function QrGlyph() {
  // Decorative QR-like grid; not a real code.
  const cells = [1, 1, 1, 0, 1, 1, 0, 1, 0, 1, 1, 1, 1, 0, 1, 0, 0, 1, 1, 0, 1, 1, 0, 1, 1];
  return (
    <div className="mt-3 grid grid-cols-5 gap-0.5 w-16" aria-hidden="true">
      {cells.map((c, i) => (
        <span key={i} className={`aspect-square rounded-[2px] ${c ? 'bg-ink' : 'bg-rule'}`} />
      ))}
    </div>
  );
}
