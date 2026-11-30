import { ulid } from 'ulid';
import type { BolMunimDB } from '@/db/schema';
import { putWithOutbox, reverseLedgerGroup } from '@/db/outbox';
import type {
  Customer,
  ExpenseCategory,
  Helper,
  Intent,
  Item,
  Lang,
  LedgerEntry,
  ParseResult,
  Shop,
  Supplier,
  Unit,
  VoiceLog,
} from '@/db/types';
import { parseWithRules } from '@/nlu/ruleParser';
import { normalizeUtterance, transliterateDevanagari } from '@/nlu/normaliser';
import { detectUtteranceLang } from '@/nlu/langDetect';
import {
  resolveCustomer,
  resolveHelper,
  resolveItem,
  resolveSupplier,
  scoreNameMatch,
} from '@/nlu/resolver';
import {
  computeCustomerFifoAgeing,
  computeTrustScore,
  getCustomerBalancePaise,
  getSupplierPayablePaise,
  toBaseUnitQty,
} from '@/domain/ledger';
import {
  commitWriteOff,
  computeVasooliMetrics,
  generateReminderDrafts,
  getEligibleReminderCustomers,
  setCustomerCreditLimit,
  setCustomerPromiseToPay,
  setCustomerReminderOptOut,
} from '@/domain/vasooli';
import {
  createCustomerOrder,
  repeatCustomerOrder,
  resolveAndPriceOrderLines,
  transitionCustomerOrderStatus,
} from '@/domain/order';
import {
  addStockBatch,
  commitSupplierPayment,
  compareSupplierPrices,
  computeItemStockStatuses,
  createSupplierOrder,
  getDeadStockItems,
  getExpiringBatches,
  getWeeklyMissedDemandRanking,
  logMissedDemand,
  markItemOutOfStock,
  receiveSupplierDelivery,
  recordSupplierScheme,
  reorderAllLowStock,
  setItemLowStockLevel,
  setItemStockCount,
  updateItemPriceAndQuote,
} from '@/domain/stock';
import {
  addLicenseReminder,
  buildWeeklySummaryStats,
  commitDayClose,
  computeHisaabReport,
  getPeakHourRangeLabel,
  type HisaabPeriod,
} from '@/domain/hisaab';
import type { CustomerOrderStatus, LicenseReminder } from '@/db/types';
import {
  commitAddCredit,
  commitHelperEvent,
  commitPersonalWithdrawal,
  commitRecordExpense,
  commitRecordPayment,
  commitRecordSale,
  getHelperSummary,
  getPendingDebtors,
  markUpiVerified,
  type ResolvedLineInput,
} from '@/domain/khata';
import { formatPhoneGrouped } from '@/i18n/format';
import { numberToWords } from '@/i18n/numberToWords';
import { SUPPORTED_LANGS, loadLanguage, t } from '@/i18n';
import { buildDailyBriefing, renderBriefing } from '@/domain/briefing';

export type DialogueStateName =
  | 'IDLE'
  | 'LISTENING'
  | 'PROCESSING'
  | 'AWAITING_CONFIRM'
  | 'AWAITING_DISAMBIGUATION'
  | 'AWAITING_SLOT'
  | 'SPEAKING'
  | 'UNDO_WINDOW'
  | 'ERROR';

export type ConfirmKind =
  | 'standard'
  | 'high_amount'
  | 'credit_warning'
  | 'duplicate'
  | 'new_customer'
  | 'new_item'
  | 'payment_exceeds'
  | 'upi_verify';

export interface DisambiguateOption {
  id: string;
  label: string;
  entityType: 'customer' | 'item' | 'supplier' | 'helper';
}

export interface PendingAction {
  intent: Intent;
  parsed: ParseResult;
  confirmKind: ConfirmKind;
  readBackText: string;
  amountPaise?: number;
  amountWords?: string;
  entityName?: string;
  resolvedCustomer?: Customer;
  resolvedSupplier?: Supplier;
  resolvedHelper?: Helper;
  resolvedLines?: ResolvedLineInput[];
  newEntityName?: string;
  newEntityType?: 'customer' | 'item';
  missingSlot?: 'customer' | 'amount' | 'item' | 'dayclose_cash' | 'dayclose_upi';
  disambiguateOptions?: DisambiguateOption[];
  creditWarningText?: string;
  upiEntryId?: string;
  remainingIntents?: Intent[];
  source: VoiceLog['source'];
}

export interface DialogueSnapshot {
  state: DialogueStateName;
  pending: PendingAction | null;
  lastSavedGroupId: string | null;
  lastSavedSummary: string | null;
  lastSpokenText: string;
  lastParseResult: ParseResult | null;
  lastQueryResult: {
    title: string;
    body: string;
    navigateTo?: string;
    rows?: { id: string; label: string; value: string; badgeTier?: string }[];
  } | null;
  consecutiveErrors: number;
  showQuickEntry: boolean;
  stampAnimationKey: number;
  /** Language detected for the current spoken/text turn so replies match the user's language. */
  replyLang?: Lang;
  /**
   * Further intents from the same sentence ("Sharma ji ne 200 diye aur Verma ji
   * ke 100 udhaar"), handled one after another once the current one is done.
   */
  queuedIntents?: Intent[];
}

export function createInitialDialogueSnapshot(): DialogueSnapshot {
  return {
    state: 'IDLE',
    pending: null,
    lastSavedGroupId: null,
    lastSavedSummary: null,
    lastSpokenText: '',
    lastParseResult: null,
    lastQueryResult: null,
    consecutiveErrors: 0,
    showQuickEntry: false,
    stampAnimationKey: 0,
  };
}

export interface RecentSaveTracker {
  customerId?: string;
  amountPaise?: number;
  type?: string;
  atMs: number;
}

function getLangDisplayName(code: Lang): string {
  return SUPPORTED_LANGS.find((l) => l.code === code)?.nativeName ?? code;
}

function formatLineSummary(lines: ResolvedLineInput[]): string {
  return lines.map((l) => `${l.qty} ${l.unit} ${l.item.name}`).join(', ');
}

/**
 * Pure-ish orchestrator executing one turn against Dexie and returning updated DialogueSnapshot.
 * Can be run inside React UI OR directly in Vitest without any browser DOM!
 */
const DEFAULT_SETTINGS: Shop['settings'] = {
  fastMode: false,
  highAmountThresholdPaise: 1000000,
  overdueAfterDays: 7,
  reminderQuietHours: { from: '21:00', to: '08:00' },
  maxRemindersPerWeek: 1,
  voiceRate: 0.9,
  targetMarginPct: 15,
};

function matchDisambiguationChoice(
  transcript: string,
  options: DisambiguateOption[]
): DisambiguateOption | undefined {
  const norm = transliterateDevanagari(transcript).toLowerCase().trim();
  if (!norm) return undefined;

  if (/^(?:1|first|pahla|pehla|pehle|ek)\b/.test(norm)) return options[0];
  if (/^(?:2|second|dusra|doosra|do)\b/.test(norm) && options[1]) return options[1];
  if (/^(?:3|third|teesra|tisra|teen)\b/.test(norm) && options[2]) return options[2];

  const direct = options.find((opt) => {
    const label = opt.label.toLowerCase();
    const firstWord = label.split(/\s+/)[0];
    return label.includes(norm) || (firstWord.length >= 2 && norm.includes(firstWord));
  });
  if (direct) return direct;

  let bestOpt: DisambiguateOption | undefined;
  let bestScore = 0;
  for (const opt of options) {
    const score = scoreNameMatch(transcript, opt.label);
    if (score > bestScore) {
      bestScore = score;
      bestOpt = opt;
    }
  }
  return bestScore >= 0.72 ? bestOpt : undefined;
}

function resolveSelectedOrFuzzyCustomer(
  rawCustomer: string,
  customers: Customer[],
  selectedEntity?: DisambiguateOption
) {
  if (selectedEntity?.entityType === 'customer') {
    const exact = customers.find((c) => c.id === selectedEntity.id);
    if (exact) return { status: 'matched' as const, entity: exact, score: 1 };
  }
  return resolveCustomer(rawCustomer, customers);
}

export async function processTranscriptTurn(
  db: BolMunimDB,
  prev: DialogueSnapshot,
  transcript: string,
  options: {
    source?: VoiceLog['source'];
    enteredBy?: string;
    nowDate?: Date;
    recentSave?: RecentSaveTracker | null;
    detectedLanguage?: string;
    overrideParser?: (transcript: string, lang: Lang) => Promise<ParseResult>;
  } = {}
): Promise<{
  snapshot: DialogueSnapshot;
  speakText: string;
  didSave: boolean;
  savedGroupId?: string;
  navigateTo?: string;
  recentSave?: RecentSaveTracker | null;
}> {
  const nowDate = options.nowDate ?? new Date();
  const nowIso = nowDate.toISOString();
  const source = options.source ?? 'mic';

  const shops = await db.shops.toArray();
  const shop: Shop | undefined = shops[0];
  const shopLang: Lang = shop?.language ?? 'hi';
  const fallbackLang: Lang = prev.state.startsWith('AWAITING_')
    ? (prev.replyLang ?? shopLang)
    : shopLang;
  const lang: Lang = detectUtteranceLang(
    transcript,
    fallbackLang,
    options.detectedLanguage
  );
  await loadLanguage(lang);
  const basePrev: DialogueSnapshot = { ...prev, replyLang: lang };
  const settings = shop?.settings ?? DEFAULT_SETTINGS;

  const profiles = await db.profiles.toArray();
  const enteredBy = options.enteredBy ?? profiles[0]?.id ?? 'owner';

  const [customers, items, suppliers, helpers, entries] = await Promise.all([
    db.customers.toArray(),
    db.items.toArray(),
    db.suppliers.toArray(),
    db.helpers.toArray(),
    db.ledgerEntries.toArray(),
  ]);

  let parsed = options.overrideParser
    ? await options.overrideParser(transcript, lang)
    : parseWithRules(transcript, lang, {
        customers: customers.map((c) => c.name),
        items: items.map((i) => i.name),
        suppliers: suppliers.map((s) => s.name),
        helpers: helpers.map((h) => h.name),
        today: nowDate,
      });

  // Fallback to /api/parse (LLM) when RuleParser confidence < 0.85 and online (Section 6.1.4)
  if (
    !options.overrideParser &&
    parsed.confidence < 0.85 &&
    typeof window !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    navigator.onLine
  ) {
    try {
      const res = await fetch('/api/parse', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          transcript,
          lang_hint: lang,
          today: nowDate.toISOString(),
          context: {
            customers: customers.slice(0, 50).map((c) => c.name),
            items: items.slice(0, 80).map((i) => i.name),
            suppliers: suppliers.slice(0, 30).map((s) => s.name),
          },
        }),
      });
      const json = (await res.json()) as { ok: boolean; data?: ParseResult };
      if (json.ok && json.data && json.data.confidence > parsed.confidence) {
        parsed = json.data;
      }
    } catch {
      // Keep RuleParser fallback cleanly
    }
  }

  const primary = parsed.intents[0];

  const logVoice = async (outcome: VoiceLog['outcome']) => {
    const log: VoiceLog = {
      id: ulid(),
      at: nowIso,
      transcript,
      lang,
      parsed,
      outcome,
      confidence: parsed.confidence,
      source,
    };
    await putWithOutbox(db, 'voiceLogs', log);
    return log.id;
  };

  // Handle UNDO inside UNDO_WINDOW or anytime owner says undo
  if (primary?.type === 'UNDO') {
    const amendAmt = primary.slots.amendmentAmountPaise as number | undefined;
    if (prev.lastSavedGroupId) {
      await reverseLedgerGroup(db, prev.lastSavedGroupId, enteredBy, 'Voice undo');
      await logVoice('saved');

      if (typeof amendAmt === 'number' && amendAmt > 0 && prev.pending?.intent) {
        const amendedIntent: Intent = {
          ...prev.pending.intent,
          slots: { ...prev.pending.intent.slots, amountPaise: amendAmt },
        };
        return prepareIntentForDialogue(db, basePrev, amendedIntent, parsed, {
          shop,
          lang,
          settings,
          customers,
          items,
          suppliers,
          helpers,
          entries: await db.ledgerEntries.toArray(),
          enteredBy,
          nowDate,
          source,
          recentSave: options.recentSave,
        });
      }

      const reply = t(lang, 'replies.undo_done');
      return {
        snapshot: {
          ...basePrev,
          state: 'IDLE',
          pending: null,
          lastSavedGroupId: null,
          lastSpokenText: reply,
          lastParseResult: parsed,
          consecutiveErrors: 0,
        },
        speakText: reply,
        didSave: false,
      };
    }
  }

  // Handle awaiting states first (confirm, disambiguate, slot)
  if (prev.state === 'AWAITING_CONFIRM' && prev.pending) {
    // Mid-confirmation amendment like "nahi, 300"
    if (
      primary?.type === 'CONFIRM_NO' &&
      typeof primary.slots.amendmentAmountPaise === 'number'
    ) {
      const amended: Intent = {
        ...prev.pending.intent,
        slots: {
          ...prev.pending.intent.slots,
          amountPaise: primary.slots.amendmentAmountPaise,
        },
      };
      return prepareIntentForDialogue(db, basePrev, amended, parsed, {
        shop,
        lang,
        settings,
        customers,
        items,
        suppliers,
        helpers,
        entries,
        enteredBy,
        nowDate,
        source,
        recentSave: options.recentSave,
      });
    }

    if (primary?.type === 'CONFIRM_YES') {
      return confirmPendingAction(db, basePrev, {
        enteredBy,
        lang,
        nowDate,
        source,
        parsed,
      });
    }

    if (primary?.type === 'CONFIRM_NO' || primary?.type === 'CANCEL') {
      if (prev.pending.confirmKind === 'upi_verify' && prev.pending.upiEntryId) {
        await markUpiVerified(db, prev.pending.upiEntryId, false);
      }
      await logVoice('cancelled');
      const reply = t(lang, 'replies.cancelled');
      const cancelled = {
        snapshot: {
          ...basePrev,
          state: 'IDLE' as const,
          pending: null,
          lastSpokenText: reply,
          // "nahi" skips only this entry; "cancel" drops the rest of the sentence too.
          queuedIntents: primary.type === 'CANCEL' ? [] : prev.queuedIntents,
          lastParseResult: prev.lastParseResult ?? parsed,
        },
        speakText: reply,
        didSave: false,
      };
      return drainQueuedIntents(db, cancelled, { enteredBy, nowDate, source, lang });
    }

    if (!primary || primary.type === 'UNKNOWN' || parsed.confidence < 0.85) {
      return {
        snapshot: { ...basePrev, lastParseResult: parsed },
        speakText: prev.pending.readBackText,
        didSave: false,
      };
    }
  }

  if (prev.state === 'AWAITING_DISAMBIGUATION' && prev.pending?.disambiguateOptions) {
    if (primary?.type === 'CANCEL' || primary?.type === 'CONFIRM_NO') {
      await logVoice('cancelled');
      const reply = t(lang, 'replies.cancelled');
      return {
        snapshot: {
          ...basePrev,
          state: 'IDLE',
          pending: null,
          queuedIntents: [],
          lastSpokenText: reply,
          lastParseResult: parsed,
        },
        speakText: reply,
        didSave: false,
      };
    }
    const matchedOption = matchDisambiguationChoice(
      transcript,
      prev.pending.disambiguateOptions
    );
    if (matchedOption) {
      return selectDisambiguationOption(db, basePrev, matchedOption, {
        enteredBy,
        nowDate,
        lang,
      });
    }
    if (!primary || primary.type === 'UNKNOWN' || parsed.confidence < 0.85) {
      return {
        snapshot: { ...basePrev, lastParseResult: parsed },
        speakText: prev.pending.readBackText,
        didSave: false,
      };
    }
  }

  if (prev.state === 'AWAITING_SLOT' && prev.pending) {
    if (
      primary?.type === 'CANCEL' ||
      (primary?.type === 'CONFIRM_NO' &&
        typeof primary.slots.amendmentAmountPaise !== 'number')
    ) {
      await logVoice('cancelled');
      const reply = t(lang, 'replies.cancelled');
      return {
        snapshot: {
          ...basePrev,
          state: 'IDLE',
          pending: null,
          queuedIntents: [],
          lastSpokenText: reply,
          lastParseResult: parsed,
        },
        speakText: reply,
        didSave: false,
      };
    }

    const slotFilled = { ...prev.pending.intent };
    const normSlot = normalizeUtterance(transcript).normalized;
    const numericMatch = normSlot.match(/\d+(?:\.\d+)?/);
    const spokenRupeesPaise = numericMatch
      ? Math.round(Number(numericMatch[0]) * 100)
      : undefined;
    const missing = prev.pending.missingSlot;

    if (missing === 'amount' || missing === 'dayclose_cash' || missing === 'dayclose_upi') {
      const slotKey =
        missing === 'amount'
          ? 'amountPaise'
          : missing === 'dayclose_cash'
            ? 'cashCountedPaise'
            : 'upiTotalPaise';
      const parsedAmt =
        missing === 'amount'
          ? ((primary?.slots.amendmentAmountPaise as number | undefined) ??
            (primary?.slots.amountPaise as number | undefined))
          : undefined;
      const derivedPaise = parsedAmt ?? spokenRupeesPaise;
      const valid =
        missing === 'amount'
          ? derivedPaise !== undefined && derivedPaise > 0
          : derivedPaise !== undefined;
      if (valid) {
        slotFilled.slots = { ...slotFilled.slots, [slotKey]: derivedPaise };
        return prepareIntentForDialogue(db, basePrev, slotFilled, parsed, {
          shop,
          lang,
          settings,
          customers,
          items,
          suppliers,
          helpers,
          entries,
          enteredBy,
          nowDate,
          source,
          recentSave: options.recentSave,
        });
      }
    } else if (missing === 'customer') {
      const rawCustomer = transcript
        .trim()
        .replace(/\s+(?:ke|ka|ki|ko|naam|khate|khata)(?:\s+mein)?\s*$/i, '')
        .trim();
      if (rawCustomer.length >= 2) {
        slotFilled.slots = { ...slotFilled.slots, customer: rawCustomer };
        return prepareIntentForDialogue(db, basePrev, slotFilled, parsed, {
          shop,
          lang,
          settings,
          customers,
          items,
          suppliers,
          helpers,
          entries,
          enteredBy,
          nowDate,
          source,
          recentSave: options.recentSave,
        });
      }
    }

    if (!primary || primary.type === 'UNKNOWN' || parsed.confidence < 0.85) {
      return {
        snapshot: { ...basePrev, lastParseResult: parsed },
        speakText: prev.pending.readBackText,
        didSave: false,
      };
    }
  }

  // Cancel anywhere
  if (primary?.type === 'CANCEL') {
    await logVoice('cancelled');
    const reply = t(lang, 'replies.cancelled');
    return {
      snapshot: {
        ...basePrev,
        state: 'IDLE',
        pending: null,
        queuedIntents: [],
        lastSpokenText: reply,
        lastParseResult: parsed,
      },
      speakText: reply,
      didSave: false,
    };
  }

  // Switch language by voice
  if (primary?.type === 'SWITCH_LANGUAGE') {
    const newLang = (primary.slots.language as Lang) ?? 'hi';
    await loadLanguage(newLang);
    if (shop) {
      await putWithOutbox(db, 'shops', {
        ...shop,
        language: newLang,
        updatedAt: nowIso,
      });
    }
    await logVoice('query');
    const reply = t(newLang, 'replies.language_switched', {
      lang: getLangDisplayName(newLang),
    });
    return {
      snapshot: {
        ...basePrev,
        replyLang: newLang,
        state: 'SPEAKING',
        pending: null,
        lastSpokenText: reply,
        lastParseResult: parsed,
        consecutiveErrors: 0,
      },
      speakText: reply,
      didSave: false,
    };
  }

  // Help / Repeat
  if (primary?.type === 'REPEAT') {
    const reply = prev.lastSpokenText || t(lang, 'replies.listening');
    return {
      snapshot: { ...basePrev, state: 'SPEAKING', lastParseResult: parsed },
      speakText: reply,
      didSave: false,
    };
  }
  if (primary?.type === 'HELP') {
    return {
      snapshot: { ...basePrev, state: 'IDLE', lastParseResult: parsed },
      speakText: t(lang, 'tagline'),
      didSave: false,
      navigateTo: '/help',
    };
  }

  // Low confidence / UNKNOWN -> ERROR (2nd failure triggers Quick Entry!)
  if (!primary || primary.type === 'UNKNOWN' || parsed.confidence < 0.6) {
    await logVoice('error');
    const nextErrors = prev.consecutiveErrors + 1;
    const reply = t(lang, 'replies.unclear');
    return {
      snapshot: {
        ...basePrev,
        state: 'ERROR',
        pending: null,
        lastSpokenText: reply,
        lastParseResult: parsed,
        consecutiveErrors: nextErrors,
        showQuickEntry: nextErrors >= 2 ? true : prev.showQuickEntry,
      },
      speakText: reply,
      didSave: false,
    };
  }

  // A fresh sentence replaces anything still queued from an earlier one.
  const firstResult = await prepareIntentForDialogue(
    db,
    { ...basePrev, queuedIntents: parsed.intents.slice(1) },
    primary,
    parsed,
    {
      shop,
      lang,
      settings,
      customers,
      items,
      suppliers,
      helpers,
      entries,
      enteredBy,
      nowDate,
      source,
      recentSave: options.recentSave,
      remainingIntents: parsed.intents.slice(1),
    }
  );
  return drainQueuedIntents(db, firstResult, {
    enteredBy,
    nowDate,
    source,
    lang,
    recentSave: options.recentSave,
  });
}

type TurnResult = Awaited<ReturnType<typeof prepareIntentForDialogue>>;

/**
 * Runs queued intents from the same sentence once the current one no longer
 * waits for the owner. Each queued write still gets its own read-back and its
 * own risk checks (credit warning, duplicate, high amount), so one "haan" can
 * never save an entry the owner has not heard.
 */
async function drainQueuedIntents(
  db: BolMunimDB,
  result: TurnResult,
  opts: {
    enteredBy?: string;
    nowDate?: Date;
    source?: VoiceLog['source'];
    lang?: Lang;
    recentSave?: RecentSaveTracker | null;
  }
): Promise<TurnResult> {
  let res = result;
  for (let guard = 0; guard < 6; guard++) {
    const snap = res.snapshot;
    const queue = snap.queuedIntents ?? [];
    if (queue.length === 0 || snap.state.startsWith('AWAITING_')) return res;
    if (snap.state === 'ERROR') {
      return { ...res, snapshot: { ...snap, queuedIntents: [] } };
    }

    const [next, ...rest] = queue;
    const nowDate = opts.nowDate ?? new Date();
    const shop = (await db.shops.toArray())[0];
    const turnLang: Lang = opts.lang ?? snap.replyLang ?? shop?.language ?? 'hi';
    await loadLanguage(turnLang);
    const profiles = await db.profiles.toArray();
    const [customers, items, suppliers, helpers, entries] = await Promise.all([
      db.customers.toArray(),
      db.items.toArray(),
      db.suppliers.toArray(),
      db.helpers.toArray(),
      db.ledgerEntries.toArray(),
    ]);
    const parsed: ParseResult = snap.lastParseResult ?? {
      transcript: '',
      language: turnLang,
      confidence: next.confidence,
      intents: [next],
    };
    const nextRes = await prepareIntentForDialogue(
      db,
      { ...snap, replyLang: turnLang, queuedIntents: rest },
      next,
      parsed,
      {
        shop,
        lang: turnLang,
        settings: shop?.settings ?? DEFAULT_SETTINGS,
        customers,
        items,
        suppliers,
        helpers,
        entries,
        enteredBy: opts.enteredBy ?? profiles[0]?.id ?? 'owner',
        nowDate,
        source: opts.source ?? 'mic',
        recentSave: res.recentSave ?? opts.recentSave,
        remainingIntents: rest,
      }
    );
    res = {
      ...nextRes,
      speakText: [res.speakText, nextRes.speakText].filter(Boolean).join(' '),
      didSave: res.didSave || nextRes.didSave,
      savedGroupId: nextRes.savedGroupId ?? res.savedGroupId,
      navigateTo: nextRes.navigateTo ?? res.navigateTo,
      recentSave: nextRes.recentSave ?? res.recentSave,
    };
  }
  return res;
}

async function prepareIntentForDialogue(
  db: BolMunimDB,
  prev: DialogueSnapshot,
  intent: Intent,
  parsed: ParseResult,
  ctx: {
    shop?: Shop;
    lang: Lang;
    settings: Shop['settings'];
    customers: Customer[];
    items: Item[];
    suppliers: Supplier[];
    helpers: Helper[];
    entries: LedgerEntry[];
    enteredBy: string;
    nowDate: Date;
    source: VoiceLog['source'];
    recentSave?: RecentSaveTracker | null;
    remainingIntents?: Intent[];
    selectedEntity?: DisambiguateOption;
  }
): Promise<{
  snapshot: DialogueSnapshot;
  speakText: string;
  didSave: boolean;
  savedGroupId?: string;
  navigateTo?: string;
  recentSave?: RecentSaveTracker | null;
}> {
  const { lang, settings, customers, items, suppliers, helpers, entries, nowDate, source } = ctx;
  const nowIso = nowDate.toISOString();

  // --- QUERY INTENTS (no confirmation required) ---
  if (intent.type === 'QUERY_BALANCE') {
    const rawCustomer = String(intent.slots.customer ?? '').trim();
    if (intent.slots.isSupplier && rawCustomer) {
      const sRes = resolveSupplier(rawCustomer, suppliers);
      if (sRes.status === 'matched') {
        const payable = getSupplierPayablePaise(entries, sRes.entity.id);
        const reply = t(lang, 'replies.supplier_payable_reply', {
          supplier: sRes.entity.name,
          amount: Math.round(payable / 100),
        });
        return {
          snapshot: {
            ...prev,
            state: 'SPEAKING',
            pending: null,
            lastSpokenText: reply,
            lastParseResult: parsed,
          },
          speakText: reply,
          didSave: false,
          navigateTo: '/stock',
        };
      }
    }
    if (!rawCustomer) {
      const reply = t(lang, 'replies.ask_customer');
      return {
        snapshot: {
          ...prev,
          state: 'AWAITING_SLOT',
          pending: {
            intent,
            parsed,
            confirmKind: 'standard',
            readBackText: reply,
            missingSlot: 'customer',
            source,
          },
          lastSpokenText: reply,
          lastParseResult: parsed,
        },
        speakText: reply,
        didSave: false,
      };
    }

    const res = resolveSelectedOrFuzzyCustomer(rawCustomer, customers, ctx.selectedEntity);
    if (res.status === 'ambiguous') {
      const opts = res.candidates.slice(0, 2);
      const reply = t(lang, 'replies.disambiguate', {
        a: opts[0].entity.name,
        b: opts[1].entity.name,
      });
      return {
        snapshot: {
          ...prev,
          state: 'AWAITING_DISAMBIGUATION',
          pending: {
            intent,
            parsed,
            confirmKind: 'standard',
            readBackText: reply,
            disambiguateOptions: opts.map((c) => ({
              id: c.entity.id,
              label: c.entity.name,
              entityType: 'customer',
            })),
            source,
          },
          lastSpokenText: reply,
          lastParseResult: parsed,
        },
        speakText: reply,
        didSave: false,
      };
    }

    if (res.status === 'matched') {
      const bal = getCustomerBalancePaise(entries, res.entity.id);
      const rupees = Math.round(bal / 100);
      const reply =
        bal > 0
          ? t(lang, 'replies.balance_query_reply', {
              name: res.entity.name,
              balance: rupees,
            })
          : t(lang, 'replies.balance_zero_reply', { name: res.entity.name });

      await putWithOutbox(db, 'voiceLogs', {
        id: ulid(),
        at: nowIso,
        transcript: parsed.transcript,
        lang,
        parsed,
        outcome: 'query',
        confidence: parsed.confidence,
        source,
      });

      return {
        snapshot: {
          ...prev,
          state: 'SPEAKING',
          pending: null,
          lastSpokenText: reply,
          lastParseResult: parsed,
          consecutiveErrors: 0,
          lastQueryResult: {
            title: res.entity.name,
            body: reply,
            navigateTo: `/customers/${res.entity.id}`,
          },
        },
        speakText: reply,
        didSave: false,
        navigateTo: `/customers/${res.entity.id}`,
      };
    }

    const zeroReply = t(lang, 'replies.balance_zero_reply', { name: res.rawName });
    return {
      snapshot: {
        ...prev,
        state: 'SPEAKING',
        pending: null,
        lastSpokenText: zeroReply,
        lastParseResult: parsed,
        consecutiveErrors: 0,
        lastQueryResult: {
          title: res.rawName,
          body: zeroReply,
        },
      },
      speakText: zeroReply,
      didSave: false,
    };
  }

  if (intent.type === 'DAY_BRIEFING') {
    const [movements, batches, licences] = await Promise.all([
      db.stockMovements.toArray(),
      db.stockBatches.toArray(),
      db.licenseReminders.toArray(),
    ]);
    const briefing = buildDailyBriefing({
      customers,
      entries,
      items,
      movements,
      batches,
      licences,
      nowDate,
      overdueAfterDays: settings.overdueAfterDays,
    });
    const reply = renderBriefing(lang, briefing);
    // The full briefing covers today's urgent alert, so do not repeat it.
    await db.appMeta.put({ key: 'dailyAlertDate', value: briefing.date });
    return {
      snapshot: {
        ...prev,
        state: 'SPEAKING',
        pending: null,
        lastSpokenText: reply,
        lastParseResult: parsed,
        consecutiveErrors: 0,
        lastQueryResult: { title: t(lang, 'briefing.title'), body: reply },
      },
      speakText: reply,
      didSave: false,
    };
  }

  if (intent.type === 'QUERY_PENDING') {
    if (intent.slots.vasooliSummary) {
      const metrics = computeVasooliMetrics(
        customers,
        entries,
        nowDate,
        settings.overdueAfterDays
      );
      const topNames = metrics.topOverdue
        .slice(0, 3)
        .map((d) => `${d.customer.name} ₹${Math.round(d.balancePaise / 100)}`)
        .join(', ');
      const reply = t(lang, 'replies.vasooli_summary_reply', {
        total: Math.round(metrics.totalReceivablePaise / 100),
        overdue: Math.round(metrics.overduePaise / 100),
        top: topNames || '-',
      });
      return {
        snapshot: {
          ...prev,
          state: 'SPEAKING',
          pending: null,
          lastSpokenText: reply,
          lastParseResult: parsed,
          consecutiveErrors: 0,
        },
        speakText: reply,
        didSave: false,
        navigateTo: '/vasooli',
      };
    }

    const debtors = getPendingDebtors(
      customers,
      entries,
      nowIso,
      settings.overdueAfterDays
    );
    const totalPaise = debtors.reduce((acc, d) => acc + d.balancePaise, 0);
    const topNames = debtors
      .slice(0, 3)
      .map((d) => `${d.customer.name} ₹${Math.round(d.balancePaise / 100)}`)
      .join(', ');
    const reply =
      debtors.length > 0
        ? t(lang, 'replies.pending_list_reply', {
            count: debtors.length,
            total: Math.round(totalPaise / 100),
            top: topNames,
          })
        : t(lang, 'replies.no_pending_reply');

    return {
      snapshot: {
        ...prev,
        state: 'SPEAKING',
        pending: null,
        lastSpokenText: reply,
        lastParseResult: parsed,
        consecutiveErrors: 0,
        lastQueryResult: {
          title: t(lang, 'tabs.vasooli'),
          body: reply,
          rows: debtors.map((d) => ({
            id: d.customer.id,
            label: `${d.customer.name} (${d.oldestUnpaidDays}d)`,
            value: `₹${Math.round(d.balancePaise / 100)}`,
            badgeTier: d.trust.tier,
          })),
        },
      },
      speakText: reply,
      didSave: false,
    };
  }

  // Helper query ("Raju ka hisaab")
  if (intent.type === 'HELPER_EVENT' && intent.slots.type === 'query') {
    const helperName = String(intent.slots.helper ?? '');
    const hRes = resolveHelper(helperName, helpers);
    if (hRes.status === 'matched') {
      const summary = await getHelperSummary(db, hRes.entity.id);
      const reply = t(lang, 'replies.helper_hisaab_reply', {
        name: hRes.entity.name,
        advance: Math.round(summary.advancesPaise / 100),
        absent: summary.absentDays,
        netSalary: Math.round(summary.netSalaryPaise / 100),
      });
      return {
        snapshot: {
          ...prev,
          state: 'SPEAKING',
          pending: null,
          lastSpokenText: reply,
          lastParseResult: parsed,
          consecutiveErrors: 0,
          lastQueryResult: { title: hRes.entity.name, body: reply },
        },
        speakText: reply,
        didSave: false,
      };
    }
  }

  // Stock queries (S3, S4, S5, S11, S12)
  if (intent.type === 'QUERY_STOCK') {
    const filter = String(intent.slots.filter ?? 'low');
    const movements = await db.stockMovements.toArray();
    let reply = '';
    if (filter === 'dead') {
      const dead = getDeadStockItems(items, movements, nowDate, 30);
      const names = dead.slice(0, 5).map((d) => `${d.item.name} (₹${Math.round(d.lockedValuePaise / 100)})`).join(', ');
      reply = names ? `Nahi bik raha: ${names}` : t(lang, 'replies.stock_all_ok_reply');
    } else if (filter === 'expiring') {
      const batches = await db.stockBatches.toArray();
      const exp = getExpiringBatches(batches, items, nowDate, 7);
      const names = exp.slice(0, 5).map((e) => `${e.item.name} (${e.daysLeft}d)`).join(', ');
      reply = names ? `Expiring soon: ${names}` : t(lang, 'replies.stock_all_ok_reply');
    } else if (filter === 'missed') {
      const missed = await db.missedDemands.toArray();
      const ranked = getWeeklyMissedDemandRanking(missed, nowDate);
      const names = ranked.slice(0, 5).map((m) => `${m.name} (${m.count}x)`).join(', ');
      reply = names ? `Maang: ${names}` : t(lang, 'replies.stock_all_ok_reply');
    } else {
      const statuses = computeItemStockStatuses(items, movements, nowDate).filter((s) => s.isLow);
      const names = statuses.slice(0, 5).map((s) => `${s.item.name} (${s.stock} ${s.item.unit})`).join(', ');
      reply = names ? t(lang, 'replies.stock_low_reply', { items: names }) : t(lang, 'replies.stock_all_ok_reply');
    }
    return {
      snapshot: {
        ...prev,
        state: 'SPEAKING',
        pending: null,
        lastSpokenText: reply,
        lastParseResult: parsed,
        lastQueryResult: { title: t(lang, 'tabs.stock'), body: reply },
      },
      speakText: reply,
      didSave: false,
      navigateTo: '/stock',
    };
  }

  if (intent.type === 'QUERY_PRICE_COMPARE') {
    const rawItem = String(intent.slots.item ?? '').trim();
    const iRes = resolveItem(rawItem, items);
    if (iRes.status === 'matched') {
      const quotes = await db.supplierQuotes.toArray();
      const compared = compareSupplierPrices(iRes.entity.id, quotes, suppliers);
      const best = compared[0];
      const reply = best
        ? t(lang, 'replies.price_compare_reply', {
            item: iRes.entity.name,
            supplier: best.supplier.name,
            rate: Math.round(best.ratePaise / 100),
          })
        : t(lang, 'replies.stock_all_ok_reply');
      return {
        snapshot: {
          ...prev,
          state: 'SPEAKING',
          pending: null,
          lastSpokenText: reply,
          lastParseResult: parsed,
          lastQueryResult: { title: iRes.entity.name, body: reply },
        },
        speakText: reply,
        didSave: false,
      };
    }
  }

  if (intent.type === 'EXPORT_REPORT' && intent.slots.type === 'statement') {
    const rawCustomer = String(intent.slots.customer ?? '').trim();
    const res = resolveCustomer(rawCustomer, customers);
    if (res.status === 'matched') {
      const reply = t(lang, 'common.whatsapp_preview');
      return {
        snapshot: {
          ...prev,
          state: 'SPEAKING',
          pending: null,
          lastSpokenText: reply,
          lastParseResult: parsed,
        },
        speakText: reply,
        didSave: false,
        navigateTo: `/customers/${res.entity.id}?statement=1`,
      };
    }
  }

  // Hisaab Queries (H1, H5, H11)
  if (intent.type === 'QUERY_PROFIT') {
    const period = (intent.slots.period as HisaabPeriod) ?? 'today';
    const rep = computeHisaabReport(entries, items, period, nowDate);
    const costNote =
      rep.grossProfit.unknownCostSalesPct > 0
        ? `${rep.grossProfit.unknownCostSalesPct}% sales missing cost.`
        : '';
    const reply = t(lang, 'replies.profit_reply', {
      period: t(lang, `periods.${period}`),
      profit: Math.round(rep.netProfitPaise / 100),
      costNote,
    });
    return {
      snapshot: {
        ...prev,
        state: 'SPEAKING',
        pending: null,
        lastSpokenText: reply,
        lastParseResult: parsed,
        lastQueryResult: { title: t(lang, 'tabs.hisaab'), body: reply },
      },
      speakText: reply,
      didSave: false,
      navigateTo: '/hisaab',
    };
  }

  if (intent.type === 'QUERY_SALES') {
    if (intent.slots.summary) {
      const weekly = buildWeeklySummaryStats(
        customers,
        items,
        entries,
        nowDate,
        settings.overdueAfterDays
      );
      const reply = t(lang, 'replies.weekly_summary_reply', {
        sales: Math.round(weekly.salesPaise / 100),
        profit: Math.round(weekly.profitPaise / 100),
        expense: weekly.biggestExpenseCategory,
        overdue: Math.round(weekly.overduePaise / 100),
      });
      return {
        snapshot: {
          ...prev,
          state: 'SPEAKING',
          pending: null,
          lastSpokenText: reply,
          lastParseResult: parsed,
          lastQueryResult: { title: t(lang, 'tabs.hisaab'), body: reply },
        },
        speakText: reply,
        didSave: false,
        navigateTo: '/hisaab',
      };
    }
    const period = (intent.slots.period as HisaabPeriod) ?? 'today';
    const rep = computeHisaabReport(entries, items, period, nowDate);
    const periodLabel = t(lang, `periods.${period}`);
    const reply = intent.slots.hisaabSummary
      ? t(lang, 'replies.hisaab_summary_reply', {
          period: periodLabel,
          sales: Math.round(rep.revenuePaise / 100),
          cashUpi: Math.round(rep.cashAndUpiSalesPaise / 100),
          credit: Math.round(rep.creditGivenPaise / 100),
          expenses: Math.round(rep.expensesPaise / 100),
          profit: Math.round(rep.netProfitPaise / 100),
        })
      : t(lang, 'replies.sales_reply', {
          period: periodLabel,
          sales: Math.round(rep.revenuePaise / 100),
        });
    return {
      snapshot: {
        ...prev,
        state: 'SPEAKING',
        pending: null,
        lastSpokenText: reply,
        lastParseResult: parsed,
        lastQueryResult: { title: t(lang, 'tabs.hisaab'), body: reply },
      },
      speakText: reply,
      didSave: false,
      navigateTo: '/hisaab',
    };
  }

  if (intent.type === 'QUERY_TOP_ITEMS') {
    const period = (intent.slots.period as HisaabPeriod) ?? 'week';
    const rep = computeHisaabReport(entries, items, period, nowDate);
    const topStr =
      rep.topItemsByQty
        .slice(0, 3)
        .map((it) => `${it.name} (${it.qty})`)
        .join(', ') || '-';
    const reply = t(lang, 'replies.top_items_reply', {
      period: t(lang, `periods.${period}`),
      items: topStr,
    });
    return {
      snapshot: {
        ...prev,
        state: 'SPEAKING',
        pending: null,
        lastSpokenText: reply,
        lastParseResult: parsed,
        lastQueryResult: { title: t(lang, 'tabs.hisaab'), body: reply },
      },
      speakText: reply,
      didSave: false,
      navigateTo: '/hisaab',
    };
  }

  if (intent.type === 'QUERY_PEAK_HOURS') {
    const rep = computeHisaabReport(entries, items, 'week', nowDate);
    const peakLabel = getPeakHourRangeLabel(rep.peakHours);
    const reply = `Sabse zyada bheed: ${peakLabel}`;
    return {
      snapshot: {
        ...prev,
        state: 'SPEAKING',
        pending: null,
        lastSpokenText: reply,
        lastParseResult: parsed,
        lastQueryResult: { title: 'Peak hours', body: reply },
      },
      speakText: reply,
      didSave: false,
      navigateTo: '/hisaab',
    };
  }

  if (intent.type === 'QUERY_EXPENSES') {
    const period = (intent.slots.period as HisaabPeriod) ?? 'month';
    const rep = computeHisaabReport(entries, items, period, nowDate);
    const reply = t(lang, 'replies.expenses_reply', {
      period: t(lang, `periods.${period}`),
      amount: Math.round(rep.expensesPaise / 100),
    });
    return {
      snapshot: {
        ...prev,
        state: 'SPEAKING',
        pending: null,
        lastSpokenText: reply,
        lastParseResult: parsed,
        lastQueryResult: { title: t(lang, 'tabs.hisaab'), body: reply },
      },
      speakText: reply,
      didSave: false,
      navigateTo: '/hisaab',
    };
  }

  if (intent.type === 'EXPORT_REPORT') {
    const reply = t(lang, 'tabs.hisaab');
    return {
      snapshot: {
        ...prev,
        state: 'SPEAKING',
        pending: null,
        lastSpokenText: reply,
        lastParseResult: parsed,
      },
      speakText: reply,
      didSave: false,
      navigateTo: '/hisaab',
    };
  }

  // Interactive Voice Day Close (H3)
  if (intent.type === 'DAY_CLOSE') {
    const cashPaise = intent.slots.cashCountedPaise as number | undefined;
    const upiPaise = intent.slots.upiTotalPaise as number | undefined;

    if (cashPaise === undefined) {
      const reply = t(lang, 'replies.dayclose_cash');
      return {
        snapshot: {
          ...prev,
          state: 'AWAITING_SLOT',
          pending: {
            intent,
            parsed,
            confirmKind: 'standard',
            readBackText: reply,
            missingSlot: 'dayclose_cash',
            source,
          },
          lastSpokenText: reply,
          lastParseResult: parsed,
        },
        speakText: reply,
        didSave: false,
      };
    }

    if (upiPaise === undefined) {
      const reply = t(lang, 'replies.dayclose_upi');
      return {
        snapshot: {
          ...prev,
          state: 'AWAITING_SLOT',
          pending: {
            intent,
            parsed,
            confirmKind: 'standard',
            readBackText: reply,
            missingSlot: 'dayclose_upi',
            source,
          },
          lastSpokenText: reply,
          lastParseResult: parsed,
        },
        speakText: reply,
        didSave: false,
      };
    }

    if (ctx.shop) {
      const saved = await commitDayClose(db, {
        shop: ctx.shop,
        countedCashPaise: cashPaise,
        reportedUpiPaise: upiPaise,
        nowDate,
      });
      const reply =
        saved.diffCashPaise < 0
          ? t(lang, 'replies.dayclose_diff_cash', {
              diff: Math.round(Math.abs(saved.diffCashPaise) / 100),
            })
          : t(lang, 'replies.dayclose_ok');
      return {
        snapshot: {
          ...prev,
          state: 'SPEAKING',
          pending: null,
          lastSpokenText: reply,
          lastParseResult: parsed,
          consecutiveErrors: 0,
          lastQueryResult: { title: 'Day Close', body: reply },
        },
        speakText: reply,
        didSave: true,
        navigateTo: '/hisaab',
      };
    }
  }

  if (intent.type === 'SEND_REMINDERS') {
    let specificCustomer: Customer | undefined;
    if (typeof intent.slots.customer === 'string' && intent.slots.customer.trim()) {
      const cRes = resolveCustomer(intent.slots.customer, customers);
      if (cRes.status === 'matched') specificCustomer = cRes.entity;
    }
    const minDays =
      typeof intent.slots.minDays === 'number' ? intent.slots.minDays : undefined;
    const reminders = await db.reminders.toArray();
    const eligible = getEligibleReminderCustomers({
      customers,
      entries,
      reminders,
      nowDate,
      overdueAfterDays: settings.overdueAfterDays,
      maxRemindersPerWeek: settings.maxRemindersPerWeek,
      minDays,
      specificCustomerId: specificCustomer?.id,
    });

    if (eligible.length === 0) {
      const reply = t(lang, 'replies.no_pending_reply');
      return {
        snapshot: {
          ...prev,
          state: 'SPEAKING',
          pending: null,
          lastSpokenText: reply,
          lastParseResult: parsed,
        },
        speakText: reply,
        didSave: false,
        navigateTo: '/vasooli',
      };
    }

    const readBack = t(lang, 'replies.reminders_confirm', { count: eligible.length });
    return {
      snapshot: {
        ...prev,
        state: 'AWAITING_CONFIRM',
        pending: {
          intent: {
            ...intent,
            slots: { ...intent.slots, eligibleCount: eligible.length, resolvedCustomerId: specificCustomer?.id },
          },
          parsed,
          confirmKind: 'standard',
          readBackText: readBack,
          entityName: specificCustomer?.name,
          resolvedCustomer: specificCustomer,
          source,
        },
        lastSpokenText: readBack,
        lastParseResult: parsed,
        consecutiveErrors: 0,
      },
      speakText: readBack,
      didSave: false,
    };
  }

  // --- WRITE INTENTS (slot checks, entity resolution, risk rules, confirm) ---
  let resolvedCustomer: Customer | undefined;
  let newCustomerName: string | undefined;
  let resolvedHelper: Helper | undefined;
  let resolvedLines: ResolvedLineInput[] | undefined;

  if (
    intent.type === 'ADD_CREDIT' ||
    intent.type === 'RECORD_PAYMENT' ||
    intent.type === 'SET_CUSTOMER_INFO' ||
    intent.type === 'PROMISE_TO_PAY' ||
    intent.type === 'WRITE_OFF' ||
    intent.type === 'SET_CREDIT_LIMIT' ||
    intent.type === 'OPT_OUT_REMINDERS' ||
    intent.type === 'CREATE_ORDER' ||
    intent.type === 'UPDATE_ORDER_STATUS' ||
    intent.type === 'REPEAT_ORDER'
  ) {
    const rawCustomer = String(intent.slots.customer ?? '').trim();
    if (!rawCustomer) {
      const reply = t(lang, 'replies.ask_customer');
      return {
        snapshot: {
          ...prev,
          state: 'AWAITING_SLOT',
          pending: {
            intent,
            parsed,
            confirmKind: 'standard',
            readBackText: reply,
            missingSlot: 'customer',
            source,
          },
          lastSpokenText: reply,
          lastParseResult: parsed,
        },
        speakText: reply,
        didSave: false,
      };
    }

    const res = resolveSelectedOrFuzzyCustomer(rawCustomer, customers, ctx.selectedEntity);
    if (res.status === 'ambiguous') {
      const opts = res.candidates.slice(0, 3);
      const reply = t(lang, 'replies.disambiguate', {
        a: opts[0].entity.name,
        b: opts[1].entity.name,
      });
      return {
        snapshot: {
          ...prev,
          state: 'AWAITING_DISAMBIGUATION',
          pending: {
            intent,
            parsed,
            confirmKind: 'standard',
            readBackText: reply,
            disambiguateOptions: opts.map((c) => ({
              id: c.entity.id,
              label: c.entity.name,
              entityType: 'customer',
            })),
            source,
          },
          lastSpokenText: reply,
          lastParseResult: parsed,
        },
        speakText: reply,
        didSave: false,
      };
    }

    if (res.status === 'new') {
      newCustomerName = res.rawName;
    } else {
      resolvedCustomer = res.entity;
    }
  }

  if (!resolvedCustomer && intent.type === 'RECORD_SALE' && typeof intent.slots.customer === 'string' && intent.slots.customer.trim()) {
    const saleCust = resolveCustomer(intent.slots.customer.trim(), customers);
    if (saleCust.status === 'matched') {
      resolvedCustomer = saleCust.entity;
    }
  }

  // Resolve items for SALE or itemized CREDIT
  const rawItems = (intent.slots.items as { name: string; qty: number; unit: Unit; linePaise?: number }[] | undefined) ?? [];
  if (rawItems.length > 0) {
    resolvedLines = [];
    for (const rawLine of rawItems) {
      const iRes = resolveItem(rawLine.name, items);
      if (iRes.status === 'matched') {
        resolvedLines.push({
          item: iRes.entity,
          qty: rawLine.qty,
          unit: rawLine.unit,
          linePaise: rawLine.linePaise,
        });
      }
    }
  }

  // Compute missing amount for sale, itemized credit, or order if item selling prices are known
  let amountPaise = intent.slots.amountPaise as number | undefined;
  if (intent.type === 'CREATE_ORDER') {
    const orderLines =
      (intent.slots.lines as { name: string; qty: number; unit: Unit }[] | undefined) ?? [];
    const movements = await db.stockMovements.toArray();
    const priced = resolveAndPriceOrderLines(orderLines, items, movements);
    amountPaise = priced.totalPaise;
  }
  if (
    (intent.type === 'RECORD_SALE' || intent.type === 'ADD_CREDIT') &&
    amountPaise === undefined &&
    resolvedLines &&
    resolvedLines.length > 0
  ) {
    const computed = resolvedLines.reduce((acc, l) => {
      if (!l.item.sellingPaise) return acc;
      const qtyRatio = toBaseUnitQty(l.qty, l.unit, l.item);
      return acc + Math.round(l.item.sellingPaise * qtyRatio);
    }, 0);
    if (computed > 0) amountPaise = computed;
  }

  // Missing or zero amount check (never guess money!)
  const needsAmount = [
    'ADD_CREDIT',
    'RECORD_PAYMENT',
    'RECORD_SALE',
    'RECORD_EXPENSE',
    'PERSONAL_WITHDRAWAL',
    'WRITE_OFF',
    'SET_CREDIT_LIMIT',
  ].includes(intent.type);

  if (
    needsAmount &&
    (typeof amountPaise !== 'number' || Number.isNaN(amountPaise) || amountPaise <= 0)
  ) {
    const reply = t(lang, 'replies.ask_amount');
    return {
      snapshot: {
        ...prev,
        state: 'AWAITING_SLOT',
        pending: {
          intent,
          parsed,
          confirmKind: 'standard',
          readBackText: reply,
          missingSlot: 'amount',
          entityName: resolvedCustomer?.name ?? newCustomerName,
          newEntityName: newCustomerName,
          newEntityType: newCustomerName ? 'customer' : undefined,
          resolvedCustomer,
          resolvedLines,
          source,
        },
        lastSpokenText: reply,
        lastParseResult: parsed,
      },
      speakText: reply,
      didSave: false,
    };
  }

  // Resolve helper if HELPER_EVENT
  if (intent.type === 'HELPER_EVENT') {
    const helperName = String(intent.slots.helper ?? '');
    const hRes = resolveHelper(helperName, helpers);
    if (hRes.status === 'matched') {
      resolvedHelper = hRes.entity;
    }
  }

  // Resolve supplier if supplier-related intent
  let resolvedSupplier: Supplier | undefined;
  if (
    [
      'CREATE_SUPPLIER_ORDER',
      'SUPPLIER_PAYMENT',
      'UPDATE_PRICE',
      'RECORD_SCHEME',
      'RECEIVE_DELIVERY',
    ].includes(intent.type)
  ) {
    const supRaw = String(intent.slots.supplier ?? '').trim();
    if (supRaw) {
      const sRes = resolveSupplier(supRaw, suppliers);
      if (sRes.status === 'matched') resolvedSupplier = sRes.entity;
    }
  }

  // Risk checks
  const rupees = typeof amountPaise === 'number' ? Math.round(amountPaise / 100) : 0;
  let confirmKind: ConfirmKind = 'standard';
  let readBackText = '';
  let creditWarningText: string | undefined;
  let amountWords: string | undefined;

  if (rupees >= 1000 && typeof amountPaise === 'number') {
    amountWords = numberToWords(rupees, lang);
  }

  // High amount risk rule (> highAmountThresholdPaise, default Rs. 10,000)
  if (
    typeof amountPaise === 'number' &&
    amountPaise > settings.highAmountThresholdPaise
  ) {
    confirmKind = 'high_amount';
    const words = numberToWords(rupees, lang);
    amountWords = words;
    readBackText = t(lang, 'replies.high_amount', { amount_words: words });
  }

  // Duplicate check (within 30 seconds for same customer & amount, checking both tracker and DB entries)
  const expectedEntryType =
    intent.type === 'ADD_CREDIT'
      ? 'CREDIT_GIVEN'
      : intent.type === 'RECORD_PAYMENT'
        ? 'PAYMENT_RECEIVED'
        : undefined;
  const recentDbDuplicate =
    resolvedCustomer && typeof amountPaise === 'number' && expectedEntryType
      ? entries.some(
          (e) =>
            !e.reversedBy &&
            !e.reversalOf &&
            e.customerId === resolvedCustomer.id &&
            e.type === expectedEntryType &&
            e.amountPaise === amountPaise &&
            Math.abs(nowDate.getTime() - new Date(e.at).getTime()) <= 30000
        )
      : false;

  if (
    confirmKind === 'standard' &&
    resolvedCustomer &&
    typeof amountPaise === 'number' &&
    (recentDbDuplicate ||
      (ctx.recentSave &&
        ctx.recentSave.customerId === resolvedCustomer.id &&
        ctx.recentSave.amountPaise === amountPaise &&
        nowDate.getTime() - ctx.recentSave.atMs <= 30000))
  ) {
    confirmKind = 'duplicate';
    readBackText = t(lang, 'replies.duplicate');
  }

  // Credit warning (V7)
  if (
    confirmKind === 'standard' &&
    intent.type === 'ADD_CREDIT' &&
    resolvedCustomer &&
    typeof amountPaise === 'number'
  ) {
    const ageing = computeCustomerFifoAgeing(
      entries,
      resolvedCustomer.id,
      nowIso,
      settings.overdueAfterDays
    );
    const trust = computeTrustScore(
      entries,
      resolvedCustomer.id,
      nowIso,
      settings.overdueAfterDays
    );
    const wouldExceedLimit =
      resolvedCustomer.creditLimitPaise !== undefined &&
      ageing.balancePaise + amountPaise > resolvedCustomer.creditLimitPaise;

    if (
      trust.tier === 'red' ||
      (ageing.balancePaise > 0 && ageing.oldestUnpaidDays >= settings.overdueAfterDays) ||
      wouldExceedLimit
    ) {
      confirmKind = 'credit_warning';
      creditWarningText = t(lang, 'replies.credit_warning', {
        name: resolvedCustomer.name,
        balance: Math.round(ageing.balancePaise / 100),
        days: ageing.oldestUnpaidDays,
      });
      readBackText = creditWarningText;
    }
  }

  // Payment exceeds balance check (6.5)
  if (
    confirmKind === 'standard' &&
    intent.type === 'RECORD_PAYMENT' &&
    resolvedCustomer &&
    typeof amountPaise === 'number'
  ) {
    const curBal = getCustomerBalancePaise(entries, resolvedCustomer.id);
    if (curBal > 0 && amountPaise > curBal) {
      confirmKind = 'payment_exceeds';
      readBackText = t(lang, 'replies.payment_exceeds_balance', {
        balance: Math.round(curBal / 100),
      });
    }
  }

  // Standard read-back templates
  const customerDisplayName =
    resolvedCustomer?.name ?? newCustomerName ?? String(intent.slots.customer ?? '').trim();
  if (!readBackText) {
    switch (intent.type) {
      case 'ADD_CREDIT':
        readBackText = t(lang, 'replies.confirm_credit', {
          name: customerDisplayName,
          amount: rupees,
        });
        break;
      case 'RECORD_PAYMENT': {
        const curBal = resolvedCustomer
          ? getCustomerBalancePaise(entries, resolvedCustomer.id)
          : 0;
        const nextBal = Math.max(0, Math.round((curBal - (amountPaise ?? 0)) / 100));
        readBackText = t(lang, 'replies.confirm_payment', {
          name: customerDisplayName,
          amount: rupees,
          balance: nextBal,
        });
        break;
      }
      case 'RECORD_SALE': {
        const itemsDesc =
          resolvedLines && resolvedLines.length > 0
            ? formatLineSummary(resolvedLines)
            : t(lang, 'tabs.khata');
        const modeLabel =
          intent.slots.mode === 'upi' ? t(lang, 'common.upi') : t(lang, 'common.cash');
        readBackText = t(lang, 'replies.confirm_sale', {
          items: itemsDesc,
          amount: rupees,
          mode: modeLabel,
        });
        break;
      }
      case 'RECORD_EXPENSE':
        readBackText = t(lang, 'replies.confirm_expense', {
          category: String(intent.slots.category ?? 'other'),
          amount: rupees,
        });
        break;
      case 'PERSONAL_WITHDRAWAL':
        readBackText = t(lang, 'replies.confirm_withdrawal', { amount: rupees });
        break;
      case 'SET_CUSTOMER_INFO':
        if (intent.slots.phone) {
          readBackText = t(lang, 'replies.confirm_customer_phone', {
            name: customerDisplayName,
            phone: formatPhoneGrouped(String(intent.slots.phone)),
          });
        } else {
          const targetLang = (intent.slots.language as Lang) ?? 'hi';
          readBackText = t(lang, 'replies.confirm_customer_lang', {
            name: customerDisplayName,
            lang: getLangDisplayName(targetLang),
          });
        }
        break;
      case 'HELPER_EVENT':
        if (intent.slots.type === 'advance') {
          readBackText = t(lang, 'replies.confirm_helper_advance', {
            name: resolvedHelper?.name ?? String(intent.slots.helper ?? ''),
            amount: rupees,
          });
        } else {
          readBackText = t(lang, 'replies.confirm_helper_absent', {
            name: resolvedHelper?.name ?? String(intent.slots.helper ?? ''),
          });
        }
        break;
      case 'PROMISE_TO_PAY':
        readBackText = t(lang, 'replies.confirm_promise', {
          name: customerDisplayName,
          date: String(intent.slots.date ?? ''),
        });
        break;
      case 'WRITE_OFF':
        readBackText = t(lang, 'replies.confirm_write_off', {
          name: customerDisplayName,
          amount: rupees,
        });
        break;
      case 'SET_CREDIT_LIMIT':
        readBackText = t(lang, 'replies.confirm_credit_limit', {
          name: customerDisplayName,
          amount: rupees,
        });
        break;
      case 'OPT_OUT_REMINDERS':
        readBackText = t(lang, 'replies.confirm_opt_out', {
          name: customerDisplayName,
        });
        break;
      case 'CREATE_ORDER': {
        const orderLines =
          (intent.slots.lines as { name: string; qty: number; unit: Unit }[] | undefined) ?? [];
        const itemsText = orderLines.map((l) => `${l.qty} ${l.unit} ${l.name}`).join(', ');
        readBackText = t(lang, 'replies.confirm_order', {
          name: customerDisplayName,
          items: itemsText || 'order',
          amount: rupees,
        });
        break;
      }
      case 'UPDATE_ORDER_STATUS':
        readBackText = t(lang, 'replies.confirm_order_status', {
          name: customerDisplayName,
          status: String(intent.slots.status ?? ''),
        });
        break;
      case 'REPEAT_ORDER':
        readBackText = t(lang, 'replies.confirm_order_status', {
          name: customerDisplayName,
          status: 'REPEAT',
        });
        break;
      case 'SET_STOCK':
        readBackText = t(lang, 'replies.confirm_stock_set', {
          item: String(intent.slots.item ?? ''),
          qty: Number(intent.slots.qty ?? 0),
          unit: String(intent.slots.unit ?? 'pcs'),
        });
        break;
      case 'SET_LOW_STOCK_LEVEL':
        readBackText = t(lang, 'replies.confirm_stock_set', {
          item: String(intent.slots.item ?? ''),
          qty: Number(intent.slots.qty ?? 0),
          unit: 'min',
        });
        break;
      case 'MARK_LOW_STOCK':
        readBackText = t(lang, 'replies.confirm_stock_low', {
          item: String(intent.slots.item ?? ''),
        });
        break;
      case 'SET_EXPIRY':
        readBackText = t(lang, 'replies.confirm_expiry', {
          item: String(intent.slots.item ?? ''),
          date: String(intent.slots.expiryDate ?? ''),
        });
        break;
      case 'LOG_MISSED_DEMAND':
        readBackText = t(lang, 'replies.confirm_missed_demand', {
          item: String(intent.slots.itemOrBrand ?? ''),
        });
        break;
      case 'CREATE_SUPPLIER_ORDER': {
        if (intent.slots.reorderAll) {
          readBackText = t(lang, 'replies.confirm_supplier_order', {
            supplier: 'All low-stock suppliers',
            items: 'Kam stock items',
          });
        } else {
          const orderLines =
            (intent.slots.lines as { name: string; qty: number; unit: Unit }[] | undefined) ?? [];
          const itemsDesc = orderLines.map((l) => `${l.qty} ${l.unit} ${l.name}`).join(', ');
          let base = t(lang, 'replies.confirm_supplier_order', {
            supplier: resolvedSupplier?.name ?? String(intent.slots.supplier ?? ''),
            items: itemsDesc,
          });
          if (resolvedSupplier && orderLines[0]) {
            const matchedItem = resolveItem(orderLines[0].name, items);
            if (matchedItem.status === 'matched') {
              const allSchemes = await db.schemes.toArray();
              const activeScheme = allSchemes.find(
                (sc) =>
                  sc.supplierId === resolvedSupplier!.id &&
                  sc.itemId === matchedItem.entity.id
              );
              if (activeScheme) {
                base +=
                  ' ' +
                  t(lang, 'replies.scheme_hint', {
                    supplier: resolvedSupplier.name,
                    buy: activeScheme.buyQty,
                    free: activeScheme.freeQty,
                  });
              }
            }
          }
          readBackText = base;
        }
        break;
      }
      case 'RECEIVE_DELIVERY': {
        const recLines =
          (intent.slots.lines as { name: string; qty: number; unit: Unit }[] | undefined) ?? [];
        const itemsDesc = recLines.map((l) => `${l.qty} ${l.unit} ${l.name}`).join(', ');
        // Check if an open supplier order exists with mismatch
        let mismatchHint = '';
        if (recLines[0]) {
          const matchedItem = resolveItem(recLines[0].name, items);
          if (matchedItem.status === 'matched') {
            const supOrders = await db.supplierOrders.toArray();
            const open = supOrders.find(
              (o) =>
                (o.status === 'SENT' || o.status === 'PARTIALLY_RECEIVED') &&
                o.lines.some((ol) => ol.itemId === matchedItem.entity.id)
            );
            const openLine = open?.lines.find((ol) => ol.itemId === matchedItem.entity.id);
            if (openLine && recLines[0].qty < openLine.qty) {
              mismatchHint = t(lang, 'replies.delivery_mismatch', {
                ordered: openLine.qty,
                received: recLines[0].qty,
                missing: openLine.qty - recLines[0].qty,
              });
            }
          }
        }
        readBackText =
          mismatchHint || t(lang, 'replies.confirm_delivery', { items: itemsDesc });
        break;
      }
      case 'SUPPLIER_PAYMENT':
        readBackText = t(lang, 'replies.confirm_supplier_payment', {
          name: resolvedSupplier?.name ?? String(intent.slots.supplier ?? ''),
          amount: rupees,
        });
        break;
      case 'UPDATE_PRICE':
        readBackText = t(lang, 'replies.confirm_price_update', {
          item: String(intent.slots.item ?? ''),
          amount: Math.round(Number(intent.slots.costPaise ?? 0) / 100),
        });
        break;
      case 'RECORD_SCHEME':
        readBackText = t(lang, 'replies.confirm_scheme', {
          supplier: resolvedSupplier?.name ?? String(intent.slots.supplier ?? ''),
          buy: Number(intent.slots.buyQty ?? 0),
          free: Number(intent.slots.freeQty ?? 0),
        });
        break;
      case 'SET_LICENSE_REMINDER':
        readBackText = t(lang, 'replies.confirm_license', {
          type: String(intent.slots.licenseType ?? 'FSSAI'),
          date: String(intent.slots.dueDate ?? ''),
        });
        break;
      default:
        readBackText = t(lang, 'replies.confirm_credit', {
          name: customerDisplayName,
          amount: rupees,
        });
    }
  }

  if (newCustomerName && readBackText) {
    readBackText = t(lang, 'replies.new_customer_action', { action: readBackText });
  }

  const pending: PendingAction = {
    intent: { ...intent, slots: { ...intent.slots, amountPaise } },
    parsed,
    confirmKind,
    readBackText,
    amountPaise,
    amountWords,
    entityName:
      resolvedCustomer?.name ??
      newCustomerName ??
      resolvedSupplier?.name ??
      resolvedHelper?.name,
    resolvedCustomer,
    resolvedSupplier,
    resolvedHelper,
    resolvedLines,
    newEntityName: newCustomerName,
    newEntityType: newCustomerName ? 'customer' : undefined,
    creditWarningText,
    remainingIntents: ctx.remainingIntents,
    source,
  };

  // Optional Fast mode (6.5): credit or payment <= Rs 500, exact match, conf >= 0.9, no warning/duplicate
  if (
    settings.fastMode &&
    confirmKind === 'standard' &&
    (intent.type === 'ADD_CREDIT' || intent.type === 'RECORD_PAYMENT') &&
    typeof amountPaise === 'number' &&
    amountPaise <= 50000 &&
    resolvedCustomer &&
    parsed.confidence >= 0.9
  ) {
    return confirmPendingAction(
      db,
      { ...prev, pending },
      {
        enteredBy: ctx.enteredBy,
        lang,
        nowDate,
        source,
        parsed,
      }
    );
  }

  return {
    snapshot: {
      ...prev,
      state: 'AWAITING_CONFIRM',
      pending,
      lastSpokenText: readBackText,
      lastParseResult: parsed,
      consecutiveErrors: 0,
    },
    speakText: readBackText,
    didSave: false,
  };
}

async function confirmPendingActionCore(
  db: BolMunimDB,
  prev: DialogueSnapshot,
  opts: {
    enteredBy?: string;
    lang?: Lang;
    nowDate?: Date;
    source?: VoiceLog['source'];
    parsed?: ParseResult;
    overrideAmountPaise?: number;
  } = {}
): Promise<{
  snapshot: DialogueSnapshot;
  speakText: string;
  didSave: boolean;
  savedGroupId?: string;
  navigateTo?: string;
  recentSave?: RecentSaveTracker | null;
}> {
  const pending = prev.pending;
  if (!pending) {
    return { snapshot: prev, speakText: '', didSave: false };
  }

  const nowDate = opts.nowDate ?? new Date();
  const nowIso = nowDate.toISOString();
  const shop = (await db.shops.toArray())[0];
  const lang = opts.lang ?? prev.replyLang ?? shop?.language ?? 'hi';
  await loadLanguage(lang);
  const profiles = await db.profiles.toArray();
  const enteredBy = opts.enteredBy ?? profiles[0]?.id ?? 'owner';
  const source = opts.source ?? pending.source;

  // Handle UPI verification answer
  if (pending.confirmKind === 'upi_verify' && pending.upiEntryId) {
    await markUpiVerified(db, pending.upiEntryId, true);
    const reply = t(lang, 'replies.saved');
    return {
      snapshot: {
        ...prev,
        replyLang: lang,
        state: 'IDLE',
        pending: null,
        lastSpokenText: reply,
      },
      speakText: reply,
      didSave: false,
    };
  }

  // Create a confirmed new customer in the same step before recording the entry.
  let customer = pending.resolvedCustomer;
  if (!customer && pending.newEntityName && pending.newEntityType === 'customer') {
    const existing = resolveCustomer(pending.newEntityName, await db.customers.toArray());
    if (existing.status === 'matched') {
      customer = existing.entity;
    } else {
      customer = {
        id: ulid(),
        name: pending.newEntityName,
        aliases: [],
        language: lang,
        remindersOptOut: false,
        createdAt: nowIso,
        archived: false,
        updatedAt: nowIso,
      };
      await putWithOutbox(db, 'customers', customer);
    }
  }

  const logId = ulid();
  await putWithOutbox(db, 'voiceLogs', {
    id: logId,
    at: nowIso,
    transcript: pending.parsed.transcript,
    lang,
    parsed: pending.parsed,
    outcome: 'saved',
    confidence: pending.parsed.confidence,
    source,
  });

  const effectiveAmount = opts.overrideAmountPaise ?? pending.amountPaise ?? 0;
  let result:
    | Awaited<ReturnType<typeof commitAddCredit>>
    | undefined;

  switch (pending.intent.type) {
    case 'ADD_CREDIT':
      if (!customer) break;
      result = await commitAddCredit(db, {
        customerId: customer.id,
        customerName: customer.name,
        amountPaise: effectiveAmount,
        lines: pending.resolvedLines,
        note: String(pending.intent.slots.note ?? pending.parsed.transcript),
        enteredBy,
        voiceLogId: logId,
        nowIso,
      });
      break;

    case 'RECORD_PAYMENT':
      if (!customer) break;
      result = await commitRecordPayment(db, {
        customerId: customer.id,
        customerName: customer.name,
        amountPaise: effectiveAmount,
        mode: (pending.intent.slots.mode as 'cash' | 'upi') ?? 'cash',
        note: pending.parsed.transcript,
        enteredBy,
        voiceLogId: logId,
        nowIso,
      });
      break;

    case 'RECORD_SALE':
      result = await commitRecordSale(db, {
        amountPaise: effectiveAmount,
        mode: (pending.intent.slots.mode as 'cash' | 'upi') ?? 'cash',
        customerId: customer?.id,
        lines: pending.resolvedLines,
        note: pending.parsed.transcript,
        enteredBy,
        voiceLogId: logId,
        nowIso,
      });
      break;

    case 'RECORD_EXPENSE':
      result = await commitRecordExpense(db, {
        category: (pending.intent.slots.category as ExpenseCategory) ?? 'other',
        amountPaise: effectiveAmount,
        mode: (pending.intent.slots.mode as 'cash' | 'upi') ?? 'cash',
        note: String(pending.intent.slots.note ?? pending.parsed.transcript),
        enteredBy,
        voiceLogId: logId,
        nowIso,
      });
      break;

    case 'PERSONAL_WITHDRAWAL':
      result = await commitPersonalWithdrawal(db, {
        amountPaise: effectiveAmount,
        note: String(pending.intent.slots.note ?? pending.parsed.transcript),
        enteredBy,
        voiceLogId: logId,
        nowIso,
      });
      break;

    case 'SET_CUSTOMER_INFO':
      if (customer) {
        const updated: Customer = {
          ...customer,
          phone:
            typeof pending.intent.slots.phone === 'string'
              ? pending.intent.slots.phone
              : customer.phone,
          language:
            typeof pending.intent.slots.language === 'string'
              ? (pending.intent.slots.language as Lang)
              : customer.language,
          updatedAt: nowIso,
        };
        await putWithOutbox(db, 'customers', updated);
      }
      break;

    case 'HELPER_EVENT':
      if (pending.resolvedHelper) {
        await commitHelperEvent(db, {
          helperId: pending.resolvedHelper.id,
          helperName: pending.resolvedHelper.name,
          type: pending.intent.slots.type === 'absent' ? 'ABSENT' : 'ADVANCE',
          amountPaise: effectiveAmount > 0 ? effectiveAmount : undefined,
          date: String(pending.intent.slots.date ?? nowIso.slice(0, 10)),
          enteredBy,
          voiceLogId: logId,
          nowIso,
        });
      }
      break;

    case 'SEND_REMINDERS': {
      const minDays =
        typeof pending.intent.slots.minDays === 'number'
          ? pending.intent.slots.minDays
          : undefined;
      const custId =
        typeof pending.intent.slots.resolvedCustomerId === 'string'
          ? pending.intent.slots.resolvedCustomerId
          : undefined;
      await generateReminderDrafts(db, {
        minDays,
        specificCustomerId: custId,
        nowDate,
      });
      const previewReply = t(lang, 'common.whatsapp_preview');
      return {
        snapshot: {
          ...prev,
          state: 'IDLE',
          pending: null,
          lastSpokenText: previewReply,
          consecutiveErrors: 0,
        },
        speakText: previewReply,
        didSave: false,
        navigateTo: '/vasooli',
      };
    }

    case 'PROMISE_TO_PAY':
      if (customer && typeof pending.intent.slots.date === 'string') {
        await setCustomerPromiseToPay(
          db,
          customer.id,
          pending.intent.slots.date,
          effectiveAmount > 0 ? effectiveAmount : undefined
        );
      }
      break;

    case 'WRITE_OFF':
      if (customer && effectiveAmount > 0) {
        const wGroupId = await commitWriteOff(db, {
          customerId: customer.id,
          amountPaise: effectiveAmount,
          note: pending.parsed.transcript,
          enteredBy,
          voiceLogId: logId,
          nowIso,
        });
        result = {
          groupId: wGroupId,
          entries: [],
          stockMovements: [],
          replyKey: 'replies.saved',
          replyParams: {},
        };
      }
      break;

    case 'SET_CREDIT_LIMIT':
      if (customer && effectiveAmount > 0) {
        await setCustomerCreditLimit(db, customer.id, effectiveAmount);
      }
      break;

    case 'OPT_OUT_REMINDERS':
      if (customer) {
        await setCustomerReminderOptOut(db, customer.id, true);
      }
      break;

    case 'CREATE_ORDER': {
      const rawLines =
        (pending.intent.slots.lines as { name: string; qty: number; unit: Unit }[] | undefined) ??
        [];
      await createCustomerOrder(db, {
        customerId: customer?.id,
        customerNameRaw:
          customer?.name ?? String(pending.intent.slots.customer ?? 'Customer'),
        source: 'owner_voice',
        transcript: pending.parsed.transcript,
        rawLines,
        deliveryRequired: Boolean(pending.intent.slots.delivery),
        enteredBy,
        nowIso,
      });
      const savedReply = t(lang, 'replies.saved');
      return {
        snapshot: {
          ...prev,
          state: 'IDLE',
          pending: null,
          lastSpokenText: savedReply,
          consecutiveErrors: 0,
        },
        speakText: savedReply,
        didSave: true,
        navigateTo: '/order',
      };
    }

    case 'UPDATE_ORDER_STATUS':
      if (customer) {
        const custOrders = await db.customerOrders
          .where('customerId')
          .equals(customer.id)
          .toArray();
        const latest = custOrders.sort(
          (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
        )[0];
        if (latest) {
          await transitionCustomerOrderStatus(
            db,
            latest.id,
            (pending.intent.slots.status as CustomerOrderStatus) ?? 'CONFIRMED',
            enteredBy,
            nowIso
          );
        }
      }
      break;

    case 'REPEAT_ORDER':
      if (customer) {
        await repeatCustomerOrder(db, customer, enteredBy, nowIso);
      }
      break;

    case 'SET_STOCK': {
      const allItems = await db.items.toArray();
      const iRes = resolveItem(String(pending.intent.slots.item ?? ''), allItems);
      if (iRes.status === 'matched') {
        const res = await setItemStockCount(db, {
          item: iRes.entity,
          qty: Number(pending.intent.slots.qty ?? 0),
          unit: pending.intent.slots.unit as Unit | undefined,
          nowIso,
        });
        if (res.shortage > 0 && res.expected !== null) {
          const factor = iRes.entity.unitConversions?.bag && pending.intent.slots.unit === 'bag'
            ? iRes.entity.unitConversions.bag
            : 1;
          const shortReply = t(lang, 'replies.stock_short', {
            expected: Math.round(res.expected / factor),
            actual: Math.round(res.actualBase / factor),
          });
          return {
            snapshot: { ...prev, state: 'SPEAKING', pending: null, lastSpokenText: shortReply },
            speakText: shortReply,
            didSave: true,
          };
        }
      }
      break;
    }

    case 'SET_LOW_STOCK_LEVEL': {
      const allItems = await db.items.toArray();
      const iRes = resolveItem(String(pending.intent.slots.item ?? ''), allItems);
      if (iRes.status === 'matched') {
        await setItemLowStockLevel(db, iRes.entity, Number(pending.intent.slots.qty ?? 5));
      }
      break;
    }

    case 'MARK_LOW_STOCK': {
      const allItems = await db.items.toArray();
      const iRes = resolveItem(String(pending.intent.slots.item ?? ''), allItems);
      if (iRes.status === 'matched') {
        await markItemOutOfStock(db, iRes.entity, nowIso);
      }
      break;
    }

    case 'SET_EXPIRY': {
      const allItems = await db.items.toArray();
      const iRes = resolveItem(String(pending.intent.slots.item ?? ''), allItems);
      if (iRes.status === 'matched' && typeof pending.intent.slots.expiryDate === 'string') {
        await addStockBatch(db, {
          itemId: iRes.entity.id,
          expiryDate: pending.intent.slots.expiryDate,
          nowIso,
        });
      }
      break;
    }

    case 'LOG_MISSED_DEMAND':
      await logMissedDemand(
        db,
        String(pending.intent.slots.itemOrBrand ?? pending.parsed.transcript),
        undefined,
        undefined,
        nowIso
      );
      break;

    case 'CREATE_SUPPLIER_ORDER':
      if (pending.intent.slots.reorderAll) {
        await reorderAllLowStock(db, nowDate);
      } else if (pending.resolvedSupplier) {
        const allItems = await db.items.toArray();
        const rawLines =
          (pending.intent.slots.lines as { name: string; qty: number; unit: Unit }[] | undefined) ?? [];
        const resolved = rawLines
          .map((l) => {
            const m = resolveItem(l.name, allItems);
            return m.status === 'matched' ? { itemId: m.entity.id, qty: l.qty, unit: l.unit } : null;
          })
          .filter((x): x is { itemId: string; qty: number; unit: Unit } => x !== null);
        if (resolved.length > 0) {
          await createSupplierOrder(db, {
            supplierId: pending.resolvedSupplier.id,
            lines: resolved,
            nowIso,
          });
        }
      }
      return {
        snapshot: { ...prev, state: 'IDLE', pending: null, lastSpokenText: t(lang, 'replies.saved') },
        speakText: t(lang, 'replies.saved'),
        didSave: true,
        navigateTo: '/stock',
      };

    case 'RECEIVE_DELIVERY': {
      const allItems = await db.items.toArray();
      const rawLines =
        (pending.intent.slots.lines as { name: string; qty: number; unit: Unit }[] | undefined) ?? [];
      const resolved = rawLines
        .map((l) => {
          const m = resolveItem(l.name, allItems);
          return m.status === 'matched' ? { item: m.entity, qty: l.qty, unit: l.unit } : null;
        })
        .filter((x): x is { item: Item; qty: number; unit: Unit } => x !== null);
      if (resolved.length > 0) {
        await receiveSupplierDelivery(db, {
          supplierId: pending.resolvedSupplier?.id,
          lines: resolved,
          amountPaise: pending.intent.slots.amountPaise as number | undefined,
          mode: (pending.intent.slots.mode as 'cash' | 'upi') ?? 'credit',
          enteredBy,
          nowIso,
        });
      }
      break;
    }

    case 'SUPPLIER_PAYMENT':
      if (pending.resolvedSupplier) {
        const supRes = await commitSupplierPayment(db, {
          supplierId: pending.resolvedSupplier.id,
          supplierName: pending.resolvedSupplier.name,
          amountPaise: effectiveAmount,
          mode: (pending.intent.slots.mode as 'cash' | 'upi') ?? 'cash',
          enteredBy,
          voiceLogId: logId,
          nowIso,
        });
        result = {
          groupId: supRes.groupId,
          entries: [],
          stockMovements: [],
          replyKey: 'replies.saved',
          replyParams: {},
        };
      }
      break;

    case 'UPDATE_PRICE': {
      const allItems = await db.items.toArray();
      const iRes = resolveItem(String(pending.intent.slots.item ?? ''), allItems);
      if (iRes.status === 'matched') {
        const priceRes = await updateItemPriceAndQuote(db, {
          item: iRes.entity,
          costPaise: pending.intent.slots.costPaise as number | undefined,
          supplierId: pending.resolvedSupplier?.id,
          nowIso,
        });
        if (priceRes.lowMarginWarning && priceRes.marginPct !== null) {
          const warnReply = t(lang, 'replies.margin_low_hint', { margin: priceRes.marginPct });
          return {
            snapshot: { ...prev, state: 'SPEAKING', pending: null, lastSpokenText: warnReply },
            speakText: warnReply,
            didSave: true,
          };
        }
      }
      break;
    }

    case 'RECORD_SCHEME': {
      const allItems = await db.items.toArray();
      const iRes = resolveItem(String(pending.intent.slots.item ?? ''), allItems);
      if (pending.resolvedSupplier && iRes.status === 'matched') {
        await recordSupplierScheme(db, {
          supplierId: pending.resolvedSupplier.id,
          itemId: iRes.entity.id,
          buyQty: Number(pending.intent.slots.buyQty ?? 1),
          freeQty: Number(pending.intent.slots.freeQty ?? 1),
        });
      }
      break;
    }

    case 'SET_LICENSE_REMINDER': {
      const lType =
        (pending.intent.slots.licenseType as LicenseReminder['type']) ?? 'FSSAI';
      const dueDate = String(
        pending.intent.slots.dueDate ?? nowIso.slice(0, 10)
      );
      await addLicenseReminder(db, lType, dueDate);
      break;
    }
  }

  const reply = result
    ? t(lang, result.replyKey, result.replyParams)
    : t(lang, 'replies.saved');

  // If UPI payment or sale -> ask "Paisa aa gaya?" right after saving (K2 / H4)
  if (result?.askUpiVerify && result.upiEntryId) {
    const verifyPrompt = t(lang, 'replies.paise_aaya');
    return {
      snapshot: {
        ...prev,
        state: 'AWAITING_CONFIRM',
        pending: {
          ...pending,
          confirmKind: 'upi_verify',
          readBackText: verifyPrompt,
          upiEntryId: result.upiEntryId,
        },
        lastSavedGroupId: result.groupId,
        lastSavedSummary: reply,
        lastSpokenText: `${reply} ${verifyPrompt}`,
        consecutiveErrors: 0,
        stampAnimationKey: prev.stampAnimationKey + 1,
      },
      speakText: `${reply} ${verifyPrompt}`,
      didSave: true,
      savedGroupId: result.groupId,
      recentSave: {
        customerId: customer?.id,
        amountPaise: effectiveAmount,
        type: pending.intent.type,
        atMs: nowDate.getTime(),
      },
    };
  }

  return {
    snapshot: {
      ...prev,
      replyLang: lang,
      state: result ? 'UNDO_WINDOW' : 'IDLE',
      pending: null,
      lastSavedGroupId: result?.groupId ?? prev.lastSavedGroupId,
      lastSavedSummary: reply,
      lastSpokenText: reply,
      consecutiveErrors: 0,
      showQuickEntry: false,
      stampAnimationKey: result ? prev.stampAnimationKey + 1 : prev.stampAnimationKey,
    },
    speakText: reply,
    didSave: Boolean(result),
    savedGroupId: result?.groupId,
    recentSave: result
      ? {
          customerId: customer?.id,
          amountPaise: effectiveAmount,
          type: pending.intent.type,
          atMs: nowDate.getTime(),
        }
      : undefined,
  };
}

export async function confirmPendingAction(
  db: BolMunimDB,
  prev: DialogueSnapshot,
  opts: Parameters<typeof confirmPendingActionCore>[2] = {}
): Promise<TurnResult> {
  const res = await confirmPendingActionCore(db, prev, opts);
  return drainQueuedIntents(db, res, {
    enteredBy: opts.enteredBy,
    nowDate: opts.nowDate,
    source: opts.source,
    lang: res.snapshot.replyLang ?? opts.lang,
  });
}

export async function selectDisambiguationOption(
  db: BolMunimDB,
  prev: DialogueSnapshot,
  option: DisambiguateOption,
  opts: { enteredBy?: string; nowDate?: Date; lang?: Lang } = {}
) {
  if (!prev.pending) {
    return { snapshot: prev, speakText: '', didSave: false };
  }
  const nowDate = opts.nowDate ?? new Date();
  const shop = (await db.shops.toArray())[0];
  const lang: Lang = opts.lang ?? prev.replyLang ?? shop?.language ?? 'hi';
  await loadLanguage(lang);
  const [customers, items, suppliers, helpers, entries] = await Promise.all([
    db.customers.toArray(),
    db.items.toArray(),
    db.suppliers.toArray(),
    db.helpers.toArray(),
    db.ledgerEntries.toArray(),
  ]);

  const updatedIntent: Intent = {
    ...prev.pending.intent,
    slots: {
      ...prev.pending.intent.slots,
      customer: option.entityType === 'customer' ? option.label : prev.pending.intent.slots.customer,
    },
  };

  return prepareIntentForDialogue(db, prev, updatedIntent, prev.pending.parsed, {
    shop,
    lang,
    settings: shop?.settings ?? {
      fastMode: false,
      highAmountThresholdPaise: 1000000,
      overdueAfterDays: 7,
      reminderQuietHours: { from: '21:00', to: '08:00' },
      maxRemindersPerWeek: 1,
      voiceRate: 0.9,
      targetMarginPct: 15,
    },
    customers,
    items,
    suppliers,
    helpers,
    entries,
    enteredBy: opts.enteredBy ?? 'owner',
    nowDate,
    source: prev.pending.source,
    selectedEntity: option,
  });
}
