'use client';

import React, { useState } from 'react';
import { useParams } from 'next/navigation';
import { useLiveQuery } from 'dexie-react-hooks';
import { getDb } from '@/db/schema';
import type { CustomerOrderLine, Lang } from '@/db/types';
import { extractItemLines } from '@/nlu/ruleParser';
import { normalizeUtterance } from '@/nlu/normaliser';
import { resolveAndPriceOrderLines } from '@/domain/order';
import { createInboxStore } from '@/db/inboxStore';
import { WebSpeechSttProvider } from '@/voice/webSpeechStt';
import { formatPaise } from '@/i18n/format';
import { SUPPORTED_LANGS, loadLanguage, t } from '@/i18n';
import { MicIcon } from '@/ui/Icons';

export default function PublicOrderPage() {
  const params = useParams<{ slug: string }>();
  const slug = params.slug || 'sai-kirana';
  const db = getDb();

  const shops = useLiveQuery(() => db.shops.toArray(), [], []);
  const items = useLiveQuery(() => db.items.toArray(), [], []);
  const movements = useLiveQuery(() => db.stockMovements.toArray(), [], []);

  const shopName =
    shops.find((s) => s.slug === slug)?.name ??
    slug
      .split('-')
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(' ');

  const [lang, setLang] = useState<Lang>('hi');
  const [customerName, setCustomerName] = useState('');
  const [phone, setPhone] = useState('');
  const [honeypot, setHoneypot] = useState('');
  const [transcript, setTranscript] = useState('');
  const [lines, setLines] = useState<CustomerOrderLine[]>([]);
  const [totalPaise, setTotalPaise] = useState(0);
  const [listening, setListening] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submittedOrderId, setSubmittedOrderId] = useState<string | null>(null);

  const parseTranscriptIntoLines = (spoken: string) => {
    setTranscript(spoken);
    setSubmitError(null);
    const { normalized } = normalizeUtterance(spoken);
    const rawLines = extractItemLines(normalized);
    if (items.length > 0) {
      const priced = resolveAndPriceOrderLines(rawLines, items, movements);
      setLines(priced.lines);
      setTotalPaise(priced.totalPaise);
    } else {
      setLines(
        rawLines.map((l) => ({
          rawName: l.name,
          qty: l.qty,
          unit: l.unit,
          status: 'needs_price' as const,
        }))
      );
      setTotalPaise(0);
    }
  };

  const sttRef = React.useRef<{ stop: () => void } | null>(null);

  const handleMic = async () => {
    if (listening) {
      sttRef.current?.stop();
      setListening(false);
      return;
    }
    const { getServerSttCapabilities } = await import('@/voice/audioUpload');
    const caps = await getServerSttCapabilities();
    const browserStt = new WebSpeechSttProvider();
    let stt: {
      isSupported: () => boolean;
      start: (opts: { lang: Lang; onInterim?: (txt: string) => void }) => Promise<{ transcript: string }>;
      stop: () => void;
    } = browserStt;

    if (caps.sttFile) {
      const { CloudSttProvider } = await import('@/voice/cloudStt');
      const isWispr = caps.sttFileProvider === 'wisprflow';
      stt = new CloudSttProvider({
        providerName: caps.sttFileProvider ?? 'cloud-stt',
        require16kHzWav: isWispr,
        warmupOnStart: isWispr,
        getDictionaryContext: isWispr
          ? async () => items.map((i) => i.name).slice(0, 100)
          : undefined,
      });
    }

    if (!stt.isSupported()) {
      return;
    }
    sttRef.current = stt;
    setListening(true);
    try {
      const res = await stt.start({
        lang,
        onInterim: (txt) => setTranscript(txt),
      });
      if (res.transcript.trim()) {
        parseTranscriptIntoLines(res.transcript);
      }
    } catch {
      // ignore
    } finally {
      sttRef.current = null;
      setListening(false);
    }
  };

  const handleRemoveLine = (idx: number) => {
    const next = lines.filter((_, i) => i !== idx);
    setLines(next);
    setTotalPaise(next.reduce((acc, l) => acc + (l.pricePaise ?? 0), 0));
  };

  const handleSubmitOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (lines.length === 0 && !transcript.trim()) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const store = createInboxStore(false);
      const inboxId =
        typeof window !== 'undefined'
          ? new URLSearchParams(window.location.search).get('to') ?? undefined
          : undefined;
      const order = await store.submitPublicOrder({
        slug,
        inboxId,
        customerName: customerName.trim() || 'Customer',
        phone: phone.trim() || undefined,
        lang,
        transcript:
          transcript.trim() ||
          lines.map((l) => `${l.qty} ${l.unit} ${l.rawName}`).join(', '),
        lines,
        totalPaise,
        honeypot,
      });
      setSubmittedOrderId(order.id);
    } catch (err) {
      setSubmitError(
        err instanceof Error && err.message ? err.message : t(lang, 'public.send_failed')
      );
    } finally {
      setSubmitting(false);
    }
  };

  if (submittedOrderId) {
    return (
      <main className="min-h-screen bg-paper text-ink max-w-md mx-auto flex flex-col">
        <header className="bg-bahi-red text-paper px-4 py-4">
          <h1 className="text-[28px] font-bold">{shopName}</h1>
        </header>
        <div className="p-6 space-y-4 text-center">
          <div className="text-[28px] font-bold text-ok" data-testid="public-order-thankyou">
            {t(lang, 'public.thanks')}
          </div>
          <p className="text-base text-ink/80">
            {t(lang, 'public.thanks_sub')}
          </p>
          <button
            type="button"
            onClick={() => {
              setSubmittedOrderId(null);
              setLines([]);
              setTranscript('');
              setTotalPaise(0);
            }}
            className="w-full min-h-[56px] rounded-bahi bg-ink text-paper font-bold text-lg"
          >
            {t(lang, 'public.new_order')}
          </button>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-paper text-ink max-w-md mx-auto flex flex-col">
      <header className="bg-bahi-red text-paper px-4 py-4">
        <h1 className="text-[28px] font-bold">{shopName}</h1>
        <p className="text-sm opacity-90">{t(lang, 'qr.headline')}</p>
      </header>

      <form onSubmit={handleSubmitOrder} className="p-4 space-y-4 flex-1">
        {/* Language selector */}
        <div className="flex gap-1.5 overflow-x-auto pb-1">
          {SUPPORTED_LANGS.map((l) => (
            <button
              key={l.code}
              type="button"
              onClick={() => loadLanguage(l.code).then(() => setLang(l.code))}
              className={`min-h-[44px] px-3 rounded-bahi border font-bold text-sm shrink-0 ${
                lang === l.code
                  ? 'bg-ink text-paper border-ink'
                  : 'bg-white text-ink border-rule'
              }`}
            >
              {l.nativeName}
            </button>
          ))}
        </div>

        {/* Name & phone */}
        <div className="space-y-2.5">
          <input
            type="text"
            data-testid="public-customer-name"
            value={customerName}
            onChange={(e) => setCustomerName(e.target.value)}
            placeholder={t(lang, 'public.your_name')}
            className="w-full min-h-[52px] px-3 rounded-bahi border border-rule bg-white text-base"
          />
          <input
            type="tel"
            data-testid="public-customer-phone"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder={t(lang, 'public.phone_optional')}
            className="w-full min-h-[52px] px-3 rounded-bahi border border-rule bg-white text-base"
          />
          {/* Honeypot field hidden from real users */}
          <input
            type="text"
            tabIndex={-1}
            autoComplete="off"
            aria-hidden="true"
            value={honeypot}
            onChange={(e) => setHoneypot(e.target.value)}
            className="hidden"
          />
        </div>

        {/* Big Mic button */}
        <div className="flex flex-col items-center py-2">
          <button
            type="button"
            onClick={handleMic}
            className={`w-24 h-24 rounded-full bg-ink text-paper flex flex-col items-center justify-center border-4 border-paper ${
              listening ? 'ring-4 ring-marigold' : 'ring-2 ring-marigold/80'
            }`}
          >
            <MicIcon className="w-8 h-8" />
            <span className="text-xs font-bold mt-0.5">
              {listening ? t(lang, 'public.listening') : t(lang, 'public.speak')}
            </span>
          </button>
        </div>

        {/* Voice-simulated text / transcript box */}
        <div>
          <label className="block text-sm font-bold mb-1">
            {t(lang, 'public.say_or_type')}
          </label>
          <div className="flex gap-2">
            <input
              type="text"
              data-testid="public-order-transcript"
              value={transcript}
              onChange={(e) => parseTranscriptIntoLines(e.target.value)}
              placeholder="2 kilo chawal, 1 Surf Excel"
              className="flex-1 min-h-[52px] px-3 rounded-bahi border border-ink bg-white text-base"
            />
          </div>
        </div>

        {/* Parsed lines with remove buttons */}
        {lines.length > 0 && (
          <div
            data-testid="public-parsed-lines"
            className="rounded-bahi border border-rule bg-white divide-y divide-rule"
          >
            {lines.map((line, idx) => (
              <div
                key={`${line.rawName}-${idx}`}
                className="p-3 flex items-center justify-between gap-2"
              >
                <div>
                  <div className="font-bold">{line.rawName}</div>
                  <div className="text-sm text-ink/75">
                    {line.qty} {line.unit}
                    {line.pricePaise ? ` · ${formatPaise(line.pricePaise)}` : ''}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => handleRemoveLine(idx)}
                  className="min-h-[44px] px-3 rounded-bahi border border-bad text-bad text-sm font-bold"
                >
                  {t(lang, 'public.remove')}
                </button>
              </div>
            ))}
            {totalPaise > 0 && (
              <div className="p-3 flex items-center justify-between font-bold text-lg bg-paper">
                <span>{t(lang, 'public.estimated_total')}</span>
                <span className="tnum">{formatPaise(totalPaise)}</span>
              </div>
            )}
          </div>
        )}

        {submitError && (
          <p
            role="alert"
            data-testid="public-order-error"
            className="text-sm font-bold text-bad bg-red-50 border border-bad/40 rounded-bahi p-2.5"
          >
            {submitError}
          </p>
        )}

        <button
          type="submit"
          data-testid="public-order-submit"
          disabled={submitting || (lines.length === 0 && !transcript.trim())}
          className="w-full min-h-[64px] rounded-bahi bg-ok text-paper text-xl font-bold disabled:opacity-50"
        >
          {t(lang, 'public.send_order')}
        </button>
      </form>
    </main>
  );
}
