'use client';

import React, { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { getDb } from '@/db/schema';
import type { Lang } from '@/db/types';
import { getCustomerBalancePaise } from '@/domain/ledger';
import { formatPaise } from '@/i18n/format';
import { SUPPORTED_LANGS, t } from '@/i18n';
import { useVoice } from './VoiceContext';
import { TrustBadge } from './TrustBadge';
import { AlertIcon, CheckCircleIcon } from './Icons';

export function VoiceOverlays({ lang }: { lang: Lang }) {
  const {
    snapshot,
    liveTranscript,
    lastTranscript,
    voiceErrorDetail,
    isListening,
    debugOpen,
    setDebugOpen,
    pauseAwaitTimer,
    resumeAwaitTimer,
    startListening,
    submitTranscript,
    confirmCurrent,
    cancelCurrent,
    pickDisambiguation,
    triggerUndo,
    dismissQueryResult,
    openQuickEntry,
    closeQuickEntry,
  } = useVoice();

  const db = getDb();
  const pendingVoices = useLiveQuery(
    () => db.pendingVoices.where('status').equals('processed').toArray(),
    [],
    []
  );
  const [debugText, setDebugText] = useState('');
  const [showParsedDebug, setShowParsedDebug] = useState(false);
  const [editingAmount, setEditingAmount] = useState(false);
  const [amountDraft, setAmountDraft] = useState('');

  useEffect(() => {
    if (snapshot.state !== 'AWAITING_CONFIRM') {
      setEditingAmount(false);
      setAmountDraft('');
    }
  }, [snapshot.state]);

  const openDebugWithPrefill = (prefill?: string) => {
    setDebugText(prefill ?? '');
    setDebugOpen(true);
  };

  const isAwaiting = snapshot.state.startsWith('AWAITING_');
  const activeLang: Lang =
    isAwaiting ||
    snapshot.state === 'SPEAKING' ||
    snapshot.state === 'UNDO_WINDOW' ||
    snapshot.state === 'ERROR'
      ? (snapshot.replyLang ?? lang)
      : lang;
  const langLabel =
    SUPPORTED_LANGS.find((l) => l.code === activeLang)?.nativeName ?? 'हिन्दी';

  return (
    <>
      {/* Pending confirmation tray for queued offline audio (never auto-commits) */}
      {pendingVoices.length > 0 && (
        <div
          data-testid="pending-voice-tray"
          className="mx-4 mt-2 p-3 rounded-bahi border-2 border-marigold bg-amber-50/70 space-y-2"
        >
          <div className="font-bold text-sm text-warn">
            {t(lang, 'pending_tray.title', { count: pendingVoices.length })}
          </div>
          {pendingVoices.map((pv) => (
            <div
              key={pv.id}
              className="p-2 rounded-bahi bg-white border border-rule flex items-center justify-between gap-2 text-sm"
            >
              <span className="truncate">&ldquo;{pv.transcript}&rdquo;</span>
              <div className="flex gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={async () => {
                    await db.pendingVoices.delete(pv.id);
                    if (pv.transcript) await submitTranscript(pv.transcript, 'voice_note');
                  }}
                  className="min-h-[38px] px-2.5 rounded-bahi bg-ok text-paper font-bold text-xs"
                >
                  {t(lang, 'pending_tray.confirm')}
                </button>
                <button
                  type="button"
                  onClick={() => db.pendingVoices.delete(pv.id)}
                  className="min-h-[38px] px-2 rounded-bahi border border-rule text-xs font-bold"
                >
                  {t(lang, 'common.skip')}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
      {/* Listening live transcript & 8-bar waveform */}
      {isListening && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed ${isAwaiting ? 'top-4' : 'bottom-44'} left-1/2 -translate-x-1/2 w-[calc(100%-24px)] max-w-[424px] z-[55] bg-ink text-paper border-2 border-marigold rounded-bahi p-4`}
        >
          <div className="flex items-center justify-between gap-2 mb-2">
            <span className="text-sm font-bold text-marigold">
              {t(activeLang, 'mic.listening_in', { lang: langLabel })}
            </span>
            <div className="flex items-center gap-1 h-6" aria-hidden="true">
              {[0, 1, 2, 3, 4, 5, 6, 7].map((bar) => (
                <span
                  key={bar}
                  className="waveform-bar w-1 h-5 bg-marigold rounded-full"
                  style={{ animationDelay: `${bar * 80}ms` }}
                />
              ))}
            </div>
          </div>
          <p className="text-xl font-bold min-h-[28px]">
            {liveTranscript || t(activeLang, 'replies.listening')}
          </p>
        </div>
      )}

      {/* Undo Window banner */}
      {snapshot.state === 'UNDO_WINDOW' && snapshot.lastSavedSummary && (
        <div
          role="status"
          data-testid="undo-banner"
          className="fixed bottom-44 left-1/2 -translate-x-1/2 w-[calc(100%-24px)] max-w-[424px] z-40 bg-white border-2 border-ok rounded-bahi p-3.5 flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2 min-w-0">
            <span className="inline-flex items-center justify-center px-2.5 py-1 rounded-full border-2 border-bahi-red text-bahi-red text-xs font-bold shrink-0">
              {t(activeLang, 'undo.stamp')}
            </span>
            <span className="text-base font-bold truncate">
              {snapshot.lastSavedSummary}
            </span>
          </div>
          <button
            type="button"
            data-testid="undo-button"
            onClick={triggerUndo}
            className="min-h-[48px] px-4 rounded-bahi bg-bad text-paper font-bold text-base shrink-0"
          >
            {t(activeLang, 'undo.button')}
          </button>
        </div>
      )}

      {/* Confirm Bottom Sheet */}
      {snapshot.state === 'AWAITING_CONFIRM' && snapshot.pending && (
        <div
          role="dialog"
          aria-modal="true"
          data-testid="confirm-sheet"
          className="fixed inset-x-0 bottom-0 z-50 flex justify-center bg-ink/40 pt-12"
        >
          <div className="w-full max-w-md bg-paper border-t-4 border-bahi-red rounded-t-bahi p-4 space-y-3 pb-6">
            {snapshot.pending.confirmKind === 'credit_warning' && (
              <div className="flex items-start gap-2 p-3 rounded-bahi bg-red-50 border border-bad text-bad">
                <AlertIcon className="w-5 h-5 shrink-0 mt-0.5" />
                <span className="font-bold text-base">
                  {snapshot.pending.creditWarningText}
                </span>
              </div>
            )}

            {snapshot.pending.confirmKind === 'duplicate' && (
              <div className="flex items-start gap-2 p-3 rounded-bahi bg-amber-50 border border-warn text-warn">
                <AlertIcon className="w-5 h-5 shrink-0 mt-0.5" />
                <span className="font-bold text-base">
                  {snapshot.pending.readBackText}
                </span>
              </div>
            )}

            {snapshot.pending.entityName && (
              <div className="flex items-center gap-2">
                <div className="text-[22px] font-bold text-ink">
                  {snapshot.pending.entityName}
                </div>
                {snapshot.pending.newEntityName && (
                  <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-amber-100 text-warn border border-warn/40">
                    {t(activeLang, 'trust.new')}
                  </span>
                )}
              </div>
            )}

            {typeof snapshot.pending.amountPaise === 'number' &&
              snapshot.pending.amountPaise > 0 && (
                <div>
                  {editingAmount ? (
                    <form
                      onSubmit={async (e) => {
                        e.preventDefault();
                        const num = Number(amountDraft);
                        if (!Number.isFinite(num) || num <= 0) return;
                        setEditingAmount(false);
                        await submitTranscript(
                          `${activeLang === 'en' ? 'no' : 'nahi'} ${num}`,
                          'debug_input'
                        );
                      }}
                      className="flex items-center gap-2"
                    >
                      <span className="text-xl font-bold text-ink">₹</span>
                      <input
                        type="number"
                        step="any"
                        min="1"
                        data-testid="confirm-edit-amount-input"
                        autoFocus
                        value={amountDraft}
                        onChange={(e) => setAmountDraft(e.target.value)}
                        className="w-28 min-h-[48px] px-2.5 rounded-bahi border-2 border-ink bg-white text-xl font-bold tnum"
                      />
                      <button
                        type="submit"
                        data-testid="confirm-edit-amount-save"
                        className="min-h-[48px] px-3 rounded-bahi bg-ink text-paper text-sm font-bold"
                      >
                        {t(activeLang, 'common.save')}
                      </button>
                      <button
                        type="button"
                        data-testid="confirm-edit-amount-cancel"
                        onClick={() => {
                          setEditingAmount(false);
                          resumeAwaitTimer();
                        }}
                        className="min-h-[48px] px-3 rounded-bahi border border-rule text-sm font-bold"
                      >
                        {t(activeLang, 'common.cancel')}
                      </button>
                    </form>
                  ) : (
                    <div className="flex items-baseline justify-between gap-3">
                      <div className="text-[36px] font-bold tnum leading-tight text-ink">
                        {formatPaise(snapshot.pending.amountPaise)}
                      </div>
                      {snapshot.pending.confirmKind !== 'payment_exceeds' && (
                        <button
                          type="button"
                          data-testid="confirm-edit-amount-btn"
                          onClick={() => {
                            pauseAwaitTimer();
                            setAmountDraft(String(snapshot.pending!.amountPaise! / 100));
                            setEditingAmount(true);
                          }}
                          className="min-h-[40px] px-3 rounded-bahi border border-rule bg-white text-sm font-bold text-ink shrink-0"
                        >
                          {t(activeLang, 'confirm.edit_amount')}
                        </button>
                      )}
                    </div>
                  )}
                  {snapshot.pending.amountWords && (
                    <div className="text-base font-bold text-bahi-red mt-0.5">
                      {snapshot.pending.amountWords}
                    </div>
                  )}
                </div>
              )}

            <p className="text-lg font-medium text-ink border-y border-rule py-2.5">
              {snapshot.pending.readBackText}
            </p>

            {/* Action buttons (64px tall) */}
            {snapshot.pending.confirmKind === 'payment_exceeds' &&
            snapshot.pending.resolvedCustomer ? (
              <PaymentExceedsButtons
                customerId={snapshot.pending.resolvedCustomer.id}
                fullAmountPaise={snapshot.pending.amountPaise ?? 0}
                lang={activeLang}
                onConfirm={confirmCurrent}
                onCancel={cancelCurrent}
              />
            ) : (
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  data-testid="confirm-nahi"
                  onClick={cancelCurrent}
                  className="min-h-[64px] rounded-bahi border-2 border-bad bg-white text-bad text-xl font-bold"
                >
                  {snapshot.pending.confirmKind === 'upi_verify'
                    ? t(activeLang, 'confirm.no_pending')
                    : t(activeLang, 'confirm.nahi')}
                </button>
                <button
                  type="button"
                  data-testid="confirm-haan"
                  onClick={() => confirmCurrent()}
                  className="min-h-[64px] rounded-bahi bg-ok text-paper text-xl font-bold"
                >
                  {snapshot.pending.confirmKind === 'upi_verify'
                    ? t(activeLang, 'confirm.yes_received')
                    : t(activeLang, 'confirm.haan')}
                </button>
              </div>
            )}

            {/* Collapsible "Parsed as" debug panel (11.5) & inline voice/type reply */}
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setShowParsedDebug((v) => !v)}
                className="text-sm text-ink/70 underline py-1"
              >
                {t(activeLang, 'confirm.parsed_as')} ({snapshot.pending.parsed.confidence})
              </button>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => startListening(false, { langOverride: activeLang })}
                  className="text-sm text-ink underline py-1 font-bold"
                >
                  {isListening
                    ? t(activeLang, 'replies.listening')
                    : t(activeLang, 'confirm.speak_reply')}
                </button>
                <button
                  type="button"
                  data-testid="confirm-debug-reply"
                  onClick={() =>
                    openDebugWithPrefill(snapshot.pending?.parsed.transcript || lastTranscript)
                  }
                  className="text-sm text-bahi-red underline py-1 font-bold"
                >
                  {t(activeLang, 'debug.open_button')}
                </button>
              </div>
            </div>
            {showParsedDebug && (
              <pre className="mt-1 p-2.5 rounded-bahi bg-white border border-rule text-xs overflow-x-auto">
                {JSON.stringify(snapshot.pending.parsed, null, 2)}
              </pre>
            )}
          </div>
        </div>
      )}

      {/* Disambiguation Sheet */}
      {snapshot.state === 'AWAITING_DISAMBIGUATION' &&
        snapshot.pending?.disambiguateOptions && (
          <div
            role="dialog"
            aria-modal="true"
            data-testid="disambiguate-sheet"
            className="fixed inset-x-0 bottom-0 z-50 flex justify-center bg-ink/40 pt-16"
          >
            <div className="w-full max-w-md bg-paper border-t-4 border-marigold rounded-t-bahi p-4 space-y-3 pb-6">
              <p className="text-[22px] font-bold">{snapshot.pending.readBackText}</p>
              <div className="space-y-2.5">
                {snapshot.pending.disambiguateOptions.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => pickDisambiguation(opt)}
                    className="w-full min-h-[64px] px-4 rounded-bahi border-2 border-ink bg-white text-ink text-xl font-bold text-left"
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={cancelCurrent}
                className="w-full min-h-[56px] rounded-bahi border border-rule text-ink font-bold"
              >
                {t(activeLang, 'common.cancel')}
              </button>
            </div>
          </div>
        )}

      {/* Missing Slot Sheet */}
      {snapshot.state === 'AWAITING_SLOT' && snapshot.pending && (
        <SlotInputSheet
          question={snapshot.pending.readBackText}
          missingSlot={snapshot.pending.missingSlot}
          lang={activeLang}
          onStartTyping={pauseAwaitTimer}
          onSubmit={(val) => submitTranscript(val, 'debug_input')}
          onCancel={cancelCurrent}
        />
      )}

      {/* Spoken Query Result Card */}
      {snapshot.state === 'SPEAKING' && snapshot.lastQueryResult && (
        <div
          role="region"
          data-testid="query-result-card"
          className="fixed bottom-44 left-1/2 -translate-x-1/2 w-[calc(100%-24px)] max-w-[424px] z-40 bg-white border-2 border-ink rounded-bahi p-4 space-y-2"
        >
          <div className="flex items-start justify-between gap-2">
            <h3 className="text-lg font-bold">{snapshot.lastQueryResult.title}</h3>
            <button
              type="button"
              onClick={dismissQueryResult}
              className="min-w-[40px] min-h-[40px] rounded-bahi border border-rule text-sm font-bold px-2"
            >
              {t(activeLang, 'common.close')}
            </button>
          </div>
          <p className="text-base">{snapshot.lastQueryResult.body}</p>
          {snapshot.lastQueryResult.rows && (
            <div className="divide-y divide-rule max-h-48 overflow-y-auto">
              {snapshot.lastQueryResult.rows.slice(0, 5).map((r) => (
                <div
                  key={r.id}
                  className="py-1.5 flex items-center justify-between gap-2 text-base"
                >
                  <span className="truncate">{r.label}</span>
                  <div className="flex items-center gap-2 shrink-0">
                    {r.badgeTier && (
                      <TrustBadge
                        tier={r.badgeTier as 'green' | 'amber' | 'red' | 'new'}
                        lang={activeLang}
                      />
                    )}
                    <span className="font-bold tnum">{r.value}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Spoken status toast when ERROR */}
      {snapshot.state === 'ERROR' && snapshot.lastSpokenText && (
        <div
          role="alert"
          className="fixed bottom-44 left-1/2 -translate-x-1/2 w-[calc(100%-24px)] max-w-[424px] z-40 bg-red-50 border-2 border-bad text-bad rounded-bahi p-3.5 space-y-2"
        >
          <div className="font-bold">{snapshot.lastSpokenText}</div>
          {voiceErrorDetail && (
            <div className="text-sm text-ink font-medium">{voiceErrorDetail}</div>
          )}
          <div className="flex gap-2">
            <button
              type="button"
              data-testid="error-debug-edit"
              onClick={() => openDebugWithPrefill(lastTranscript)}
              className="min-h-[40px] px-3 rounded-bahi bg-ink text-paper text-sm font-bold"
            >
              {t(activeLang, 'debug.open_button')}
            </button>
            <button
              type="button"
              onClick={openQuickEntry}
              className="min-h-[40px] px-3 rounded-bahi border border-ink text-ink text-sm font-bold bg-white"
            >
              {t(activeLang, 'quick_entry.title')}
            </button>
          </div>
        </div>
      )}

      {/* Quick Entry Fallback (after 2 consecutive errors or offline) */}
      {snapshot.showQuickEntry && (
        <QuickEntryModal
          lang={lang}
          onClose={closeQuickEntry}
          onSubmitTranscript={(txt) => submitTranscript(txt, 'debug_input')}
        />
      )}

      {/* "Maine yeh bola" Debug / Voice-simulated input */}
      {debugOpen && (
        <div
          role="dialog"
          aria-modal="true"
          data-testid="debug-input-dialog"
          className="fixed inset-0 z-[60] bg-ink/50 flex items-end justify-center"
        >
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const val = debugText.trim();
              if (!val) return;
              setDebugText('');
              setDebugOpen(false);
              await submitTranscript(val, 'debug_input');
            }}
            className="w-full max-w-md bg-paper border-t-4 border-bahi-red rounded-t-bahi p-4 space-y-3 pb-6"
          >
            <div className="flex items-center justify-between">
              <label htmlFor="maine-yeh-bola" className="text-lg font-bold">
                {t(lang, 'debug.open_button')}
              </label>
              <button
                type="button"
                onClick={() => {
                  setDebugText('');
                  setDebugOpen(false);
                }}
                className="min-h-[44px] px-3 rounded-bahi border border-rule font-bold"
              >
                {t(lang, 'common.close')}
              </button>
            </div>
            <input
              id="maine-yeh-bola"
              data-testid="debug-transcript-input"
              type="text"
              autoFocus
              value={debugText}
              onChange={(e) => setDebugText(e.target.value)}
              placeholder="Sharma ji ke 350 udhaar likho"
              className="w-full min-h-[56px] px-3 rounded-bahi border-2 border-ink bg-white text-ink text-lg"
            />
            <button
              type="submit"
              data-testid="debug-transcript-submit"
              className="w-full min-h-[56px] rounded-bahi bg-ink text-paper text-lg font-bold"
            >
              {t(lang, 'common.send')}
            </button>
          </form>
        </div>
      )}
    </>
  );
}

function PaymentExceedsButtons({
  customerId,
  fullAmountPaise,
  lang,
  onConfirm,
  onCancel,
}: {
  customerId: string;
  fullAmountPaise: number;
  lang: Lang;
  onConfirm: (overrideAmountPaise?: number) => Promise<void>;
  onCancel: () => Promise<void>;
}) {
  const db = getDb();
  const entries = useLiveQuery(() => db.ledgerEntries.toArray(), [], []);
  const curBal = getCustomerBalancePaise(entries, customerId);

  return (
    <div className="space-y-2.5">
      <div className="grid grid-cols-2 gap-2.5">
        <button
          type="button"
          onClick={() => onConfirm(curBal)}
          className="min-h-[64px] px-2 rounded-bahi bg-ok text-paper font-bold text-base"
        >
          {t(lang, 'confirm.limit_to_balance')} ({formatPaise(curBal)})
        </button>
        <button
          type="button"
          onClick={() => onConfirm(fullAmountPaise)}
          className="min-h-[64px] px-2 rounded-bahi bg-ink text-paper font-bold text-base"
        >
          {t(lang, 'confirm.keep_actual')} ({formatPaise(fullAmountPaise)})
        </button>
      </div>
      <button
        type="button"
        onClick={onCancel}
        className="w-full min-h-[56px] rounded-bahi border border-bad text-bad font-bold"
      >
        {t(lang, 'confirm.nahi')}
      </button>
    </div>
  );
}

function SlotInputSheet({
  question,
  missingSlot,
  lang,
  onSubmit,
  onCancel,
  onStartTyping,
}: {
  question: string;
  missingSlot?: 'customer' | 'amount' | 'item' | 'dayclose_cash' | 'dayclose_upi';
  lang: Lang;
  onSubmit: (val: string) => Promise<void>;
  onCancel: () => Promise<void>;
  onStartTyping?: () => void;
}) {
  const [val, setVal] = useState('');
  const isNumeric =
    missingSlot === 'amount' ||
    missingSlot === 'dayclose_cash' ||
    missingSlot === 'dayclose_upi';
  return (
    <div
      role="dialog"
      aria-modal="true"
      data-testid="slot-sheet"
      className="fixed inset-x-0 bottom-0 z-50 flex justify-center bg-ink/40 pt-16"
    >
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (!val.trim()) return;
          await onSubmit(val.trim());
        }}
        className="w-full max-w-md bg-paper border-t-4 border-marigold rounded-t-bahi p-4 space-y-3 pb-6"
      >
        <p className="text-[22px] font-bold">{question}</p>
        <input
          type={isNumeric ? 'number' : 'text'}
          inputMode={isNumeric ? 'numeric' : 'text'}
          value={val}
          onChange={(e) => {
            onStartTyping?.();
            setVal(e.target.value);
          }}
          className="w-full min-h-[56px] px-3 rounded-bahi border-2 border-ink bg-white text-xl"
          autoFocus
        />
        <div className="grid grid-cols-2 gap-3">
          <button
            type="button"
            onClick={onCancel}
            className="min-h-[56px] rounded-bahi border border-rule font-bold"
          >
            {t(lang, 'common.cancel')}
          </button>
          <button
            type="submit"
            className="min-h-[56px] rounded-bahi bg-ink text-paper font-bold"
          >
            {t(lang, 'common.save')}
          </button>
        </div>
      </form>
    </div>
  );
}

function QuickEntryModal({
  lang,
  onClose,
  onSubmitTranscript,
}: {
  lang: Lang;
  onClose: () => void;
  onSubmitTranscript: (txt: string) => Promise<void>;
}) {
  const db = getDb();
  const customers = useLiveQuery(() => db.customers.toArray(), [], []);
  const [selectedCustomer, setSelectedCustomer] = useState<string>('');
  const [amountStr, setAmountStr] = useState('');

  const pickedName = selectedCustomer || customers[0]?.name || '';

  const appendDigit = (d: string) => {
    setAmountStr((prev) => (prev.length >= 6 ? prev : prev + d));
  };

  const handleAction = async (kind: 'udhaar' | 'mile') => {
    const amt = Number(amountStr);
    if (!pickedName || !amt || amt <= 0) return;
    onClose();
    const transcript =
      kind === 'udhaar'
        ? `${pickedName} ke ${amt} udhaar likho`
        : `${pickedName} ne ${amt} diye`;
    await onSubmitTranscript(transcript);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      data-testid="quick-entry-modal"
      className="fixed inset-0 z-50 bg-ink/50 flex items-end justify-center"
    >
      <div className="w-full max-w-md bg-paper border-t-4 border-bahi-red rounded-t-bahi p-4 space-y-3 pb-6">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-[22px] font-bold">{t(lang, 'quick_entry.title')}</h3>
            <p className="text-sm text-ink/75">{t(lang, 'quick_entry.subtitle')}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] px-3 rounded-bahi border border-rule font-bold"
          >
            {t(lang, 'common.close')}
          </button>
        </div>

        {/* Customer chips */}
        <div className="flex gap-2 overflow-x-auto pb-1">
          {customers.map((c) => {
            const active = pickedName === c.name;
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => setSelectedCustomer(c.name)}
                className={`min-h-[48px] px-3.5 rounded-bahi border font-bold shrink-0 ${
                  active
                    ? 'bg-ink text-paper border-ink'
                    : 'bg-white text-ink border-rule'
                }`}
              >
                {active && <CheckCircleIcon className="w-4 h-4 inline mr-1" />}
                {c.name}
              </button>
            );
          })}
        </div>

        {/* Amount readout */}
        <div className="min-h-[60px] px-4 py-2 rounded-bahi border-2 border-ink bg-white flex items-center justify-between">
          <span className="text-base text-ink/70">₹</span>
          <span
            data-testid="quick-entry-amount"
            className="text-[32px] font-bold tnum"
          >
            {amountStr || '0'}
          </span>
        </div>

        {/* Large number pad */}
        <div className="grid grid-cols-3 gap-2">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9', '00', '0'].map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => appendDigit(d)}
              className="min-h-[56px] rounded-bahi border border-rule bg-white text-2xl font-bold tnum"
            >
              {d}
            </button>
          ))}
          <button
            type="button"
            onClick={() => setAmountStr('')}
            className="min-h-[56px] rounded-bahi border border-rule bg-white text-base font-bold"
          >
            {t(lang, 'quick_entry.clear')}
          </button>
        </div>

        <div className="grid grid-cols-2 gap-3 pt-1">
          <button
            type="button"
            data-testid="quick-entry-udhaar"
            onClick={() => handleAction('udhaar')}
            className="min-h-[64px] rounded-bahi bg-bad text-paper text-xl font-bold"
          >
            {t(lang, 'quick_entry.udhaar')}
          </button>
          <button
            type="button"
            data-testid="quick-entry-mile"
            onClick={() => handleAction('mile')}
            className="min-h-[64px] rounded-bahi bg-ok text-paper text-xl font-bold"
          >
            {t(lang, 'quick_entry.mile')}
          </button>
        </div>
      </div>
    </div>
  );
}
