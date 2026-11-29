/**
 * JSON Schema for the LLM parse result, sent as structured output so the model
 * can only answer in the shape the dialogue manager reads. Slot names are the
 * same camelCase keys RuleParser emits (see src/nlu/ruleParser.ts); money is
 * integer paise. Every object sets additionalProperties: false and the schema
 * avoids numeric/string-length constraints, which structured outputs ignore.
 * Values are still validated with Zod (ParseResultSchema) after the call.
 */
import { IntentTypeSchema } from './schema';

const UNITS = ['kg', 'g', 'l', 'ml', 'pcs', 'packet', 'bag', 'dozen', 'box'];
const LANGS = ['hi', 'en', 'ta', 'kn', 'mr'];

const itemLine = {
  type: 'object',
  additionalProperties: false,
  required: ['name', 'qty', 'unit'],
  properties: {
    name: { type: 'string', description: 'Item as spoken, or the matching context item name' },
    qty: { type: 'number' },
    unit: { type: 'string', enum: UNITS },
    linePaise: { type: 'integer', description: 'Price for this line in paise, only if spoken' },
  },
};

const slots = {
  type: 'object',
  additionalProperties: false,
  description: 'Fill only the slots the speaker actually said. Omit everything else.',
  properties: {
    customer: { type: 'string' },
    supplier: { type: 'string' },
    helper: { type: 'string' },
    item: { type: 'string' },
    itemOrBrand: { type: 'string' },
    amountPaise: { type: 'integer' },
    amendmentAmountPaise: { type: 'integer' },
    costPaise: { type: 'integer' },
    sellingPaise: { type: 'integer' },
    mrpPaise: { type: 'integer' },
    cashCountedPaise: { type: 'integer' },
    upiTotalPaise: { type: 'integer' },
    openingCashPaise: { type: 'integer' },
    mode: { type: 'string', enum: ['cash', 'upi'] },
    category: { type: 'string', enum: ['rent', 'electricity', 'salary', 'transport', 'other'] },
    items: { type: 'array', items: itemLine },
    lines: { type: 'array', items: itemLine },
    qty: { type: 'number' },
    unit: { type: 'string', enum: UNITS },
    buyQty: { type: 'number' },
    freeQty: { type: 'number' },
    note: { type: 'string' },
    phone: { type: 'string', description: 'Digits only' },
    language: { type: 'string', enum: LANGS },
    date: { type: 'string', format: 'date' },
    dueDate: { type: 'string', format: 'date' },
    expiryDate: { type: 'string', format: 'date' },
    validTill: { type: 'string', format: 'date' },
    minDays: { type: 'integer' },
    all: { type: 'boolean' },
    delivery: { type: 'boolean' },
    reorderAll: { type: 'boolean' },
    summary: { type: 'boolean' },
    vasooliSummary: { type: 'boolean' },
    period: { type: 'string', enum: ['today', 'yesterday', 'week', 'month'] },
    metric: { type: 'string', enum: ['qty', 'revenue', 'profit'] },
    filter: { type: 'string', enum: ['low', 'expiring', 'dead', 'missed'] },
    status: {
      type: 'string',
      enum: ['CONFIRMED', 'PACKED', 'OUT_FOR_DELIVERY', 'DELIVERED', 'PAID', 'CANCELLED'],
    },
    type: {
      type: 'string',
      description:
        'HELPER_EVENT: advance | absent | present | query. EXPORT_REPORT: gst_summary | passport | invoice | statement.',
      enum: ['advance', 'absent', 'present', 'query', 'gst_summary', 'passport', 'invoice', 'statement'],
    },
    licenseType: { type: 'string', enum: ['FSSAI', 'SHOP_ACT', 'TRADE', 'GST', 'OTHER'] },
  },
};

export const PARSE_RESULT_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['transcript', 'language', 'confidence', 'intents'],
  properties: {
    transcript: { type: 'string' },
    language: { type: 'string', enum: [...LANGS, 'mixed'] },
    confidence: { type: 'number', description: 'Overall confidence from 0 to 1' },
    intents: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['type', 'confidence', 'slots'],
        properties: {
          type: { type: 'string', enum: IntentTypeSchema.options },
          confidence: { type: 'number' },
          slots,
        },
      },
    },
    needsClarification: {
      type: 'object',
      additionalProperties: false,
      required: ['slot', 'question_key'],
      properties: {
        slot: { type: 'string', enum: ['amount', 'customer', 'item', 'supplier', 'date'] },
        question_key: {
          type: 'string',
          enum: ['ask_amount', 'ask_customer', 'ask_item', 'ask_supplier', 'ask_date'],
        },
      },
    },
  },
} as const;
