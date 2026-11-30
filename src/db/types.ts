export type ID = string;

export type Lang = 'hi' | 'en' | 'ta' | 'kn' | 'mr';

export type Unit =
  | 'kg'
  | 'g'
  | 'l'
  | 'ml'
  | 'pcs'
  | 'packet'
  | 'bag'
  | 'dozen'
  | 'box';

export type IntentType =
  | 'ADD_CREDIT'
  | 'RECORD_PAYMENT'
  | 'RECORD_SALE'
  | 'RECORD_EXPENSE'
  | 'PERSONAL_WITHDRAWAL'
  | 'QUERY_BALANCE'
  | 'QUERY_PENDING'
  | 'SET_CUSTOMER_INFO'
  | 'HELPER_EVENT'
  | 'SEND_REMINDERS'
  | 'PROMISE_TO_PAY'
  | 'WRITE_OFF'
  | 'SET_CREDIT_LIMIT'
  | 'OPT_OUT_REMINDERS'
  | 'SET_STOCK'
  | 'SET_LOW_STOCK_LEVEL'
  | 'MARK_LOW_STOCK'
  | 'SET_EXPIRY'
  | 'LOG_MISSED_DEMAND'
  | 'CREATE_SUPPLIER_ORDER'
  | 'RECEIVE_DELIVERY'
  | 'SUPPLIER_PAYMENT'
  | 'UPDATE_PRICE'
  | 'RECORD_SCHEME'
  | 'QUERY_STOCK'
  | 'QUERY_PRICE_COMPARE'
  | 'CREATE_ORDER'
  | 'UPDATE_ORDER_STATUS'
  | 'REPEAT_ORDER'
  | 'QUERY_PROFIT'
  | 'QUERY_SALES'
  | 'QUERY_TOP_ITEMS'
  | 'QUERY_PEAK_HOURS'
  | 'QUERY_EXPENSES'
  | 'DAY_CLOSE'
  | 'DAY_BRIEFING'
  | 'EXPORT_REPORT'
  | 'SET_LICENSE_REMINDER'
  | 'UNDO'
  | 'CONFIRM_YES'
  | 'CONFIRM_NO'
  | 'CANCEL'
  | 'REPEAT'
  | 'HELP'
  | 'SWITCH_LANGUAGE'
  | 'UNKNOWN';

export interface Intent {
  type: IntentType;
  confidence: number;
  slots: Record<string, unknown>;
}

export interface ParseResult {
  transcript: string;
  language: Lang | 'mixed';
  confidence: number;
  intents: Intent[];
  needsClarification?: {
    slot: string;
    question_key: string;
    options?: string[];
  };
}

export interface ShopSettings {
  fastMode: boolean;
  highAmountThresholdPaise: number;
  overdueAfterDays: number;
  reminderQuietHours: { from: string; to: string };
  maxRemindersPerWeek: number;
  voiceRate: number;
  voiceSttEngine?: 'auto' | 'cloud' | 'browser' | 'sarvam' | 'wisprflow';
  targetMarginPct: number;
  nativeDigits?: boolean;
  cloudSyncConsent?: boolean;
  /** Festival dates the owner confirmed, by festivals.json id (YYYY-MM-DD). */
  festivalDates?: Record<string, string>;
}

export interface Shop {
  id: ID;
  name: string;
  ownerName: string;
  phone?: string;
  address?: string;
  gstin?: string;
  upiId?: string;
  slug: string;
  language: Lang;
  openingCashPaise: number;
  settings: ShopSettings;
  updatedAt: string;
}

export interface Profile {
  id: ID;
  name: string;
  role: 'owner' | 'helper';
  updatedAt: string;
}

export interface Customer {
  id: ID;
  name: string;
  aliases: string[];
  phone?: string;
  language: Lang;
  creditLimitPaise?: number;
  remindersOptOut: boolean;
  promiseToPay?: { date: string; amountPaise?: number };
  createdAt: string;
  archived: boolean;
  updatedAt: string;
}

export interface Item {
  id: ID;
  name: string;
  aliases: string[];
  category?: string;
  unit: Unit;
  trackStock: boolean;
  costPaise?: number;
  sellingPaise?: number;
  mrpPaise?: number;
  gstRatePct?: number;
  lowStockLevel?: number;
  preferredSupplierId?: ID;
  unitConversions?: Partial<Record<Unit, number>>;
  createdAt: string;
  updatedAt: string;
}

export type LedgerEntryType =
  | 'CREDIT_GIVEN'
  | 'PAYMENT_RECEIVED'
  | 'SALE'
  | 'EXPENSE'
  | 'PERSONAL_WITHDRAWAL'
  | 'SUPPLIER_PURCHASE'
  | 'SUPPLIER_PAYMENT'
  | 'WRITE_OFF'
  | 'HELPER_ADVANCE';

export type ExpenseCategory =
  | 'rent'
  | 'electricity'
  | 'salary'
  | 'transport'
  | 'other';

export interface LedgerLine {
  itemId: ID;
  qty: number;
  unit: Unit;
  linePaise: number;
}

export interface LedgerEntry {
  id: ID;
  groupId: ID;
  type: LedgerEntryType;
  amountPaise: number;
  mode?: 'cash' | 'upi' | 'credit';
  customerId?: ID;
  supplierId?: ID;
  helperId?: ID;
  category?: ExpenseCategory;
  lines?: LedgerLine[];
  upiVerified?: boolean;
  note?: string;
  at: string;
  enteredBy: ID;
  voiceLogId?: ID;
  reversalOf?: ID;
  reversedBy?: ID;
}

export type StockReason =
  | 'SALE'
  | 'ORDER'
  | 'PURCHASE'
  | 'COUNT_ADJUST'
  | 'SHRINKAGE'
  | 'RETURN'
  | 'OPENING';

export interface StockMovement {
  id: ID;
  itemId: ID;
  qtyDelta: number;
  reason: StockReason;
  refId?: ID;
  at: string;
}

export interface StockBatch {
  id: ID;
  itemId: ID;
  qty: number;
  expiryDate: string;
  receivedAt: string;
  updatedAt: string;
}

export interface MissedDemand {
  id: ID;
  rawName: string;
  itemId?: ID;
  customerId?: ID;
  at: string;
}

export interface Supplier {
  id: ID;
  name: string;
  aliases: string[];
  phone?: string;
  language: Lang;
  updatedAt: string;
}

export interface SupplierQuote {
  id: ID;
  supplierId: ID;
  itemId: ID;
  ratePaise: number;
  unit: Unit;
  quotedAt: string;
}

export interface Scheme {
  id: ID;
  supplierId: ID;
  itemId: ID;
  buyQty: number;
  freeQty: number;
  validTill?: string;
  updatedAt: string;
}

export interface SupplierOrderReceipt {
  at: string;
  lines: { itemId: ID; qty: number }[];
  mismatches: { itemId: ID; ordered: number; received: number }[];
}

export interface SupplierOrder {
  id: ID;
  supplierId: ID;
  lines: { itemId: ID; qty: number; unit: Unit }[];
  status: 'DRAFT' | 'SENT' | 'PARTIALLY_RECEIVED' | 'RECEIVED';
  createdAt: string;
  sentAt?: string;
  receipts: SupplierOrderReceipt[];
  updatedAt: string;
}

export interface CustomerOrderLine {
  itemId?: ID;
  rawName: string;
  qty: number;
  unit: Unit;
  pricePaise?: number;
  status: 'matched' | 'needs_price' | 'out_of_stock' | 'unknown_item';
}

export type CustomerOrderStatus =
  | 'NEW'
  | 'CONFIRMED'
  | 'PACKED'
  | 'OUT_FOR_DELIVERY'
  | 'DELIVERED'
  | 'PAID'
  | 'CANCELLED';

export interface CustomerOrder {
  id: ID;
  customerId?: ID;
  customerNameRaw: string;
  /** Phone typed on the public order page (used only to match the customer and for wa.me links). */
  customerPhone?: string;
  /** Language the customer ordered in on the public page. */
  customerLang?: Lang;
  source: 'owner_voice' | 'voice_note' | 'public_link' | 'sample';
  transcript: string;
  audioRef?: string;
  lines: CustomerOrderLine[];
  deliveryRequired: boolean;
  deliveryChargePaise: number;
  totalPaise: number;
  paymentMode: 'cash' | 'upi' | 'credit' | 'pending';
  status: CustomerOrderStatus;
  statusHistory: { status: CustomerOrderStatus; at: string; by: ID }[];
  assignedHelperId?: ID;
  createdAt: string;
  updatedAt: string;
}

export interface Reminder {
  id: ID;
  customerId: ID;
  amountPaise: number;
  asOf: string;
  tone: 1 | 2;
  language: Lang;
  text: string;
  status: 'DRAFT' | 'SENT_MARKED' | 'SKIPPED';
  createdAt: string;
  updatedAt: string;
}

export interface DayClose {
  id: ID;
  date: string;
  openingCashPaise: number;
  expectedCashPaise: number;
  countedCashPaise: number;
  expectedUpiPaise: number;
  reportedUpiPaise: number;
  diffCashPaise: number;
  diffUpiPaise: number;
  note?: string;
  closedAt: string;
}

export interface LicenseReminder {
  id: ID;
  type: 'FSSAI' | 'SHOP_ACT' | 'TRADE' | 'GST' | 'OTHER';
  dueDate: string;
  remindDaysBefore: number[];
  updatedAt: string;
}

export interface Helper {
  id: ID;
  name: string;
  monthlySalaryPaise?: number;
  active: boolean;
  updatedAt: string;
}

export interface HelperEvent {
  id: ID;
  helperId: ID;
  type: 'ADVANCE' | 'ABSENT' | 'PRESENT';
  amountPaise?: number;
  date: string;
}

export interface VoiceLog {
  id: ID;
  at: string;
  transcript: string;
  lang: Lang;
  parsed: ParseResult;
  outcome: 'saved' | 'cancelled' | 'error' | 'query';
  confidence: number;
  source: 'mic' | 'debug_input' | 'voice_note' | 'public_link';
}

export interface PendingVoice {
  id: ID;
  blob: Blob;
  lang: Lang;
  createdAt: string;
  status: 'queued' | 'processed' | 'failed';
  transcript?: string;
  parsedResult?: ParseResult;
}

export interface SyncOutbox {
  id: ID;
  table: string;
  op: 'put' | 'delete';
  payload: unknown;
  createdAt: string;
  attempts: number;
}

export interface AppMeta {
  key: string;
  value: unknown;
}
