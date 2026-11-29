import { z } from 'zod';

export const LangSchema = z.enum(['hi', 'en', 'ta', 'kn', 'mr']);

export const IntentTypeSchema = z.enum([
  'ADD_CREDIT',
  'RECORD_PAYMENT',
  'RECORD_SALE',
  'RECORD_EXPENSE',
  'PERSONAL_WITHDRAWAL',
  'QUERY_BALANCE',
  'QUERY_PENDING',
  'SET_CUSTOMER_INFO',
  'HELPER_EVENT',
  'SEND_REMINDERS',
  'PROMISE_TO_PAY',
  'WRITE_OFF',
  'SET_CREDIT_LIMIT',
  'OPT_OUT_REMINDERS',
  'SET_STOCK',
  'SET_LOW_STOCK_LEVEL',
  'MARK_LOW_STOCK',
  'SET_EXPIRY',
  'LOG_MISSED_DEMAND',
  'CREATE_SUPPLIER_ORDER',
  'RECEIVE_DELIVERY',
  'SUPPLIER_PAYMENT',
  'UPDATE_PRICE',
  'RECORD_SCHEME',
  'QUERY_STOCK',
  'QUERY_PRICE_COMPARE',
  'CREATE_ORDER',
  'UPDATE_ORDER_STATUS',
  'REPEAT_ORDER',
  'QUERY_PROFIT',
  'QUERY_SALES',
  'QUERY_TOP_ITEMS',
  'QUERY_PEAK_HOURS',
  'QUERY_EXPENSES',
  'DAY_CLOSE',
  'DAY_BRIEFING',
  'EXPORT_REPORT',
  'SET_LICENSE_REMINDER',
  'UNDO',
  'CONFIRM_YES',
  'CONFIRM_NO',
  'CANCEL',
  'REPEAT',
  'HELP',
  'SWITCH_LANGUAGE',
  'UNKNOWN',
]);

export const IntentSchema = z.object({
  type: IntentTypeSchema,
  confidence: z.number().min(0).max(1),
  slots: z.record(z.unknown()),
});

export const ParseResultSchema = z.object({
  transcript: z.string(),
  language: z.union([LangSchema, z.literal('mixed')]),
  confidence: z.number().min(0).max(1),
  intents: z.array(IntentSchema),
  needsClarification: z
    .object({
      slot: z.string(),
      question_key: z.string(),
      options: z.array(z.string()).optional(),
    })
    .optional(),
});

/**
 * Normalizes LLM snake_case slot aliases (e.g. amount_paise -> amountPaise)
 */
export function normalizeParsedResultSlots<T extends z.infer<typeof ParseResultSchema>>(
  parsed: T
): T {
  const normalizedIntents = parsed.intents.map((intent) => {
    const slots = { ...intent.slots };
    if (typeof slots.amount_paise === 'number' && slots.amountPaise === undefined) {
      slots.amountPaise = Math.round(slots.amount_paise);
      delete slots.amount_paise;
    }
    if (typeof slots.amount === 'number' && slots.amountPaise === undefined) {
      // If an LLM returned rupee amount without _paise, convert carefully
      slots.amountPaise = Math.round(slots.amount * 100);
    }
    if (typeof slots.line_total === 'number') {
      slots.linePaise = Math.round(slots.line_total * 100);
    }
    if (Array.isArray(slots.items)) {
      slots.items = slots.items.map((item) => {
        if (!item || typeof item !== 'object') return item;
        const rec = { ...(item as Record<string, unknown>) };
        if (typeof rec.line_total === 'number' && rec.linePaise === undefined) {
          rec.linePaise = Math.round(rec.line_total * 100);
        }
        if (typeof rec.line_paise === 'number' && rec.linePaise === undefined) {
          rec.linePaise = Math.round(rec.line_paise);
        }
        return rec;
      });
    }
    if (Array.isArray(slots.lines)) {
      slots.lines = slots.lines.map((line) => {
        if (!line || typeof line !== 'object') return line;
        const rec = { ...(line as Record<string, unknown>) };
        if (typeof rec.line_total === 'number' && rec.linePaise === undefined) {
          rec.linePaise = Math.round(rec.line_total * 100);
        }
        if (typeof rec.line_paise === 'number' && rec.linePaise === undefined) {
          rec.linePaise = Math.round(rec.line_paise);
        }
        return rec;
      });
    }
    return { ...intent, slots };
  });
  return { ...parsed, intents: normalizedIntents };
}
