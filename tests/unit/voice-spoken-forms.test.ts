import { describe, expect, it } from 'vitest';
import { parseWithRules } from '@/nlu/ruleParser';
import { detectUtteranceLang } from '@/nlu/langDetect';
import type { Customer, Lang } from '@/db/types';
import { resolveCustomer } from '@/nlu/resolver';
import { sarvamModeFor } from '@/voice/sarvamMode';
import { coerceLlmShape, guardLlmResult } from '@/nlu/llmClient';
import { BolMunimDB } from '@/db/schema';
import { generateSeedDataset, seedDatabase } from '@/data/seed';
import {
  confirmPendingAction,
  createInitialDialogueSnapshot,
  processTranscriptTurn,
} from '@/dialogue/stateMachine';
import { getCustomerBalancePaise, getStockOnHand } from '@/domain/ledger';

/**
 * What browsers actually hand us. Chrome's hi-IN / mr-IN recogniser returns
 * Devanagari (not the Hinglish the golden set uses) and en-IN returns plain
 * English, so every command must be understood in those spoken forms too, or
 * the owner says one thing and BolMunim does another.
 */
type Case = {
  say: string;
  lang?: Lang;
  intent: string;
  slots?: Record<string, unknown>;
};

const CASES: Case[] = [
  // Khata — Devanagari (Chrome hi-IN)
  { say: 'शर्मा जी के 350 उधार लिखो', intent: 'ADD_CREDIT', slots: { customer: 'Sharma ji', amountPaise: 35000 } },
  { say: 'रमेश के 200 उधार लिखो', intent: 'ADD_CREDIT', slots: { customer: 'Ramesh', amountPaise: 20000 } },
  { say: 'रमेश को 200 रुपए उधार दिए', intent: 'ADD_CREDIT', slots: { amountPaise: 20000 } },
  { say: 'शर्मा जी ने 200 दिए', intent: 'RECORD_PAYMENT', slots: { customer: 'Sharma ji', amountPaise: 20000 } },
  { say: 'वर्मा जी ने 150 यूपीआई से भेजे', intent: 'RECORD_PAYMENT', slots: { customer: 'Varma ji', amountPaise: 15000, mode: 'upi' } },
  { say: 'शर्मा जी ने ₹200 दिए', intent: 'RECORD_PAYMENT', slots: { amountPaise: 20000 } },
  { say: 'आज 12 पैकेट मैगी बिका 168 कैश', intent: 'RECORD_SALE', slots: { amountPaise: 16800 } },
  { say: 'बिजली बिल 1800 दिया', intent: 'RECORD_EXPENSE', slots: { amountPaise: 180000 } },
  { say: 'घर के लिए 500 निकाले', intent: 'PERSONAL_WITHDRAWAL', slots: { amountPaise: 50000 } },
  { say: 'शर्मा जी का कितना बाकी है', intent: 'QUERY_BALANCE' },
  { say: 'किसका कितना बाकी है', intent: 'QUERY_PENDING' },
  { say: 'राजू को 500 एडवांस दिया', intent: 'HELPER_EVENT', slots: { amountPaise: 50000 } },
  // Confirmations
  { say: 'हाँ', intent: 'CONFIRM_YES' },
  { say: 'हां', intent: 'CONFIRM_YES' },
  { say: 'हां जी', intent: 'CONFIRM_YES' },
  { say: 'ठीक है', intent: 'CONFIRM_YES' },
  { say: 'सही है', intent: 'CONFIRM_YES' },
  { say: 'नहीं', intent: 'CONFIRM_NO' },
  { say: 'नहीं 300', intent: 'CONFIRM_NO', slots: { amendmentAmountPaise: 30000 } },
  { say: 'कैंसिल करो', intent: 'CANCEL' },
  { say: 'पिछली एंट्री गलत है', intent: 'UNDO' },
  // Vasooli
  { say: '7 दिन से ज्यादा बाकी वालों को याद दिलाओ', intent: 'SEND_REMINDERS', slots: { minDays: 7 } },
  { say: 'सबको याद दिलाओ', intent: 'SEND_REMINDERS' },
  { say: 'वर्मा जी ने कहा शुक्रवार को देंगे', intent: 'PROMISE_TO_PAY' },
  { say: 'शर्मा जी की लिमिट 1000 रखो', intent: 'SET_CREDIT_LIMIT', slots: { amountPaise: 100000 } },
  { say: 'गुप्ता जी का 300 राइट ऑफ करो', intent: 'WRITE_OFF', slots: { amountPaise: 30000 } },
  { say: 'वर्मा जी को रिमाइंडर मत भेजो', intent: 'OPT_OUT_REMINDERS' },
  // Stock & orders
  { say: 'मैगी खत्म', intent: 'MARK_LOW_STOCK' },
  { say: 'मैगी खत्म हो गई', intent: 'MARK_LOW_STOCK' },
  { say: 'आटा कम है रमेश को 5 बोरी का ऑर्डर भेजो', intent: 'CREATE_SUPPLIER_ORDER' },
  { say: 'ऑर्डर आ गया 4 बोरी आटा', intent: 'RECEIVE_DELIVERY' },
  { say: 'गुप्ता जी का ऑर्डर 2 किलो चावल', intent: 'CREATE_ORDER' },
  { say: 'आटा का स्टॉक 12 किलो है', intent: 'SET_STOCK' },
  { say: 'दही की एक्सपायरी 28 तारीख', intent: 'SET_EXPIRY' },
  // Hisaab
  { say: 'आज का प्रॉफिट कितना', intent: 'QUERY_PROFIT' },
  { say: 'आज का मुनाफा कितना हुआ', intent: 'QUERY_PROFIT' },
  { say: 'आज का हिसाब शुरू', intent: 'DAY_BRIEFING' },
  { say: 'दिन का हिसाब बंद करो कैश 4200 यूपीआई 6100', intent: 'DAY_CLOSE', slots: { cashCountedPaise: 420000 } },
  { say: 'इस हफ्ते सबसे ज्यादा क्या बिका', intent: 'QUERY_TOP_ITEMS' },
  // Marathi (Chrome mr-IN, Devanagari)
  { say: 'पाटील यांचे 200 उधार लिहा', lang: 'mr', intent: 'ADD_CREDIT', slots: { customer: 'Patil', amountPaise: 20000 } },
  { say: 'पाटील यांनी 200 दिले', lang: 'mr', intent: 'RECORD_PAYMENT', slots: { customer: 'Patil', amountPaise: 20000 } },
  { say: 'हो', lang: 'mr', intent: 'CONFIRM_YES' },
  { say: 'नाही', lang: 'mr', intent: 'CONFIRM_NO' },
  // English (Chrome en-IN)
  { say: 'Ramesh, 200 rupees credit', lang: 'en', intent: 'ADD_CREDIT', slots: { customer: 'Ramesh', amountPaise: 20000 } },
  { say: 'Add 350 credit for Sharma ji', lang: 'en', intent: 'ADD_CREDIT', slots: { customer: 'Sharma ji', amountPaise: 35000 } },
  { say: 'Sharma ji paid 200', lang: 'en', intent: 'RECORD_PAYMENT', slots: { customer: 'Sharma ji', amountPaise: 20000 } },
  { say: 'Sunita paid 150 by UPI', lang: 'en', intent: 'RECORD_PAYMENT', slots: { customer: 'Sunita', amountPaise: 15000, mode: 'upi' } },
  { say: 'Received 500 from Gupta ji', lang: 'en', intent: 'RECORD_PAYMENT', slots: { customer: 'Gupta ji', amountPaise: 50000 } },
  { say: 'Verma ji paid 150 by UPI', lang: 'en', intent: 'RECORD_PAYMENT', slots: { customer: 'Verma ji', amountPaise: 15000, mode: 'upi' } },
  { say: 'How much does Sharma ji owe', lang: 'en', intent: 'QUERY_BALANCE' },
  { say: 'Who owes how much', lang: 'en', intent: 'QUERY_PENDING' },
  { say: 'Maggi is out of stock', lang: 'en', intent: 'MARK_LOW_STOCK' },
  { say: "What is today's profit", lang: 'en', intent: 'QUERY_PROFIT' },
  { say: 'Send reminders to everyone', lang: 'en', intent: 'SEND_REMINDERS' },
  { say: 'Electricity bill 1800 paid', lang: 'en', intent: 'RECORD_EXPENSE', slots: { amountPaise: 180000 } },
  // Real Sarvam saaras:v4 outputs (translit for hi/mr, translate for ta/kn)
  { say: 'Sharma ji ne do sau rupaye diye.', intent: 'RECORD_PAYMENT', slots: { customer: 'Sharma ji', amountPaise: 20000 } },
  { say: 'Ramesh ke teen sau pachaas rupaye udhaar likho.', intent: 'ADD_CREDIT', slots: { customer: 'Ramesh', amountPaise: 35000 } },
  { say: 'Kiska kitna baaki hai?', intent: 'QUERY_PENDING' },
  { say: 'Maggi khatm ho gayi.', intent: 'MARK_LOW_STOCK' },
  { say: 'Ankit Pandey ne teen sau ka udhaar liya hai.', intent: 'ADD_CREDIT', slots: { customer: 'Ankit Pandey', amountPaise: 30000 } },
  { say: 'अंकित पांडे ने 300 का उधार लिया है', intent: 'ADD_CREDIT', slots: { customer: 'Ankit Pande', amountPaise: 30000 } },
  { say: 'ankit pandey ne 300 ka udhar liya hai', intent: 'ADD_CREDIT', slots: { customer: 'Ankit Pandey', amountPaise: 30000 } },
  { say: 'Patil yaanni donashe rupaye dile.', lang: 'mr', intent: 'RECORD_PAYMENT', slots: { customer: 'Patil', amountPaise: 20000 } },
  { say: 'Patil yanche donashe rupaye udhaar liha.', lang: 'mr', intent: 'ADD_CREDIT', slots: { customer: 'Patil', amountPaise: 20000 } },
  { say: 'Write a debt of ₹200 to Murugan.', lang: 'ta', intent: 'ADD_CREDIT', slots: { customer: 'Murugan', amountPaise: 20000 } },
  { say: 'Write a loan of ₹200 to Manjunath.', lang: 'kn', intent: 'ADD_CREDIT', slots: { customer: 'Manjunath', amountPaise: 20000 } },
  { say: 'Sunita paid 150 rupees by UPI.', lang: 'en', intent: 'RECORD_PAYMENT', slots: { customer: 'Sunita', amountPaise: 15000, mode: 'upi' } },
  // How owners actually talk (real voice log: "Pande Ji Ne Mujhse ₹300 liye yaar")
  { say: 'Pande Ji Ne Mujhse ₹300 liye yaar', intent: 'ADD_CREDIT', slots: { customer: 'Pande ji', amountPaise: 30000 } },
  { say: 'पांडे जी ने मुझसे 300 रुपये लिए यार', intent: 'ADD_CREDIT', slots: { customer: 'Pande ji', amountPaise: 30000 } },
  { say: 'Sharma ji 500 ka saamaan le gaye', intent: 'ADD_CREDIT', slots: { customer: 'Sharma ji', amountPaise: 50000 } },
  { say: 'Gupta ji ne 200 ka maal uthaya', intent: 'ADD_CREDIT', slots: { customer: 'Gupta ji', amountPaise: 20000 } },
  { say: 'arre Verma ji ne 150 de diye', intent: 'RECORD_PAYMENT', slots: { customer: 'Verma ji', amountPaise: 15000 } },
  // "do" is also "two": "likh do" must never turn Rs 200 into Rs 2
  { say: 'yaar Ramesh ke 200 udhaar likh do', intent: 'ADD_CREDIT', slots: { customer: 'Ramesh', amountPaise: 20000 } },
  { say: 'Sharma ji ke 350 udhaar likh do', intent: 'ADD_CREDIT', slots: { customer: 'Sharma ji', amountPaise: 35000 } },
  { say: '7 din se zyada baaki walon ko yaad dila do', intent: 'SEND_REMINDERS', slots: { minDays: 7 } },
  { say: 'haan likh do', intent: 'CONFIRM_YES' },
  { say: 'haan yaar', intent: 'CONFIRM_YES' },
  { say: 'Raju ne 500 advance liya', intent: 'HELPER_EVENT', slots: { helper: 'Raju', amountPaise: 50000 } },
  { say: 'ghar ke liye 500 nikale', intent: 'PERSONAL_WITHDRAWAL', slots: { amountPaise: 50000 } },
  { say: 'bhai aaj ka profit kitna hua', intent: 'QUERY_PROFIT' },
  { say: 'Pande ji ko teen sau ka saamaan diya hai, paise baad mein denge', intent: 'ADD_CREDIT', slots: { customer: 'Pande ji', amountPaise: 30000 } },
  { say: 'Gupta ji aaj 2 kilo cheeni aur ek tel le gaye, 260 ka hua, baad mein denge', intent: 'ADD_CREDIT', slots: { customer: 'Gupta ji', amountPaise: 26000 } },
  { say: 'Ankit bhai ke khaate mein 300 jod do', intent: 'ADD_CREDIT', slots: { customer: 'Ankit', amountPaise: 30000 } },
  { say: 'Sharma ji ke khate mein 200 likh do', intent: 'ADD_CREDIT', slots: { customer: 'Sharma ji', amountPaise: 20000 } },
  { say: 'yes', lang: 'en', intent: 'CONFIRM_YES' },
  { say: 'no', lang: 'en', intent: 'CONFIRM_NO' },
  // Everyday Hinglish shopkeeper phrasings without explicit "udhaar" keyword
  {
    say: 'aaj ka total hisab kitna hua?',
    intent: 'QUERY_SALES',
    slots: { period: 'today', hisaabSummary: true },
  },
  {
    say: 'Aaj ka hisab batao.',
    intent: 'QUERY_SALES',
    slots: { period: 'today', hisaabSummary: true },
  },
  {
    say: 'कल का हिसाब कितना हुआ?',
    intent: 'QUERY_SALES',
    slots: { period: 'yesterday', hisaabSummary: true },
  },
  {
    say: 'Sharma ji ka hisaab kitna hai?',
    intent: 'QUERY_BALANCE',
    slots: { customer: 'Sharma ji' },
  },
  {
    say: 'sharmaji 400 rupee ka saman leke gayi',
    intent: 'ADD_CREDIT',
    slots: { customer: 'Sharma ji', amountPaise: 40000 },
  },
  {
    say: 'शर्मा जी 400 रुपये का सामान लेके गई',
    intent: 'ADD_CREDIT',
    slots: { customer: 'Sharma ji', amountPaise: 40000 },
  },
  {
    say: 'sharmaji 2 kilo cheeni, 200rupee ka lege gaye',
    intent: 'ADD_CREDIT',
    slots: {
      customer: 'Sharma ji',
      amountPaise: 20000,
      items: [{ name: 'Cheeni', qty: 2, unit: 'kg' }],
    },
  },
  {
    say: 'sharmaji 2 kilo cheeni 200 cash leke gaye',
    intent: 'RECORD_SALE',
    slots: {
      mode: 'cash',
      amountPaise: 20000,
      customer: 'Sharma ji',
    },
  },
  {
    say: 'pandeyji ka 300 rupee udhar likho',
    intent: 'ADD_CREDIT',
    slots: { customer: 'Pandey ji', amountPaise: 30000 },
  },
  {
    say: 'पाण्डेय जी का 300 रूपये उधार लिखो',
    intent: 'ADD_CREDIT',
    slots: { customer: 'Pandey ji', amountPaise: 30000 },
  },
  {
    say: 'pandeyji ka 300 add karo',
    intent: 'ADD_CREDIT',
    slots: { customer: 'Pandey ji', amountPaise: 30000 },
  },
  {
    say: 'pandeyji ke 300 rupaye add kar do',
    intent: 'ADD_CREDIT',
    slots: { customer: 'Pandey ji', amountPaise: 30000 },
  },
  {
    say: 'add 300 rupee for pandeyji',
    lang: 'en',
    intent: 'ADD_CREDIT',
    slots: { customer: 'Pandey ji', amountPaise: 30000 },
  },
  {
    say: 'add 300 rs in pandeyji account',
    lang: 'en',
    intent: 'ADD_CREDIT',
    slots: { customer: 'Pandey ji', amountPaise: 30000 },
  },
  {
    say: 'add pandeyji 300 rupee',
    intent: 'ADD_CREDIT',
    slots: { customer: 'Pandey ji', amountPaise: 30000 },
  },
  {
    say: 'pandeyji ke naam 300 likho',
    intent: 'ADD_CREDIT',
    slots: { customer: 'Pandey ji', amountPaise: 30000 },
  },
  {
    say: 'pandeyji ke khate me 300 add karo',
    intent: 'ADD_CREDIT',
    slots: { customer: 'Pandey ji', amountPaise: 30000 },
  },
  {
    say: '300 rupee udhar likho pandeyji ka',
    intent: 'ADD_CREDIT',
    slots: { customer: 'Pandey ji', amountPaise: 30000 },
  },
  {
    say: 'ek naya customer pandeyji ka 300 rupee udhar likho',
    intent: 'ADD_CREDIT',
    slots: { customer: 'Pandey ji', amountPaise: 30000 },
  },
];

describe('spoken forms from real browser recognisers', () => {
  for (const c of CASES) {
    it(`${c.lang ?? 'hi'}: "${c.say}" -> ${c.intent}`, () => {
      const res = parseWithRules(c.say, c.lang ?? 'hi');
      const first = res.intents[0];
      expect(first.type, `normalised wrongly for "${c.say}"`).toBe(c.intent);
      for (const [k, v] of Object.entries(c.slots ?? {})) {
        expect(first.slots[k], `slot ${k}`).toEqual(v);
      }
    });
  }
});

describe('transliterated names find existing customers without hijacking new names', () => {
  const shopCustomers = ['Sharma ji', 'Verma ji', 'Gupta ji', 'Patil kaka', 'Gowda anna', 'Sunita'].map(
    (name, i) => ({ id: `c${i}`, name, updatedAt: '2026-01-01T00:00:00Z' }) as unknown as Customer
  );
  const seededCustomers = generateSeedDataset(new Date('2026-11-29T06:00:00.000Z')).customers;

  for (const [heard, expected] of [
    ['Varma ji', 'Verma ji'],
    ['Sharma ji', 'Sharma ji'],
    ['Patil', 'Patil kaka'],
    ['Gauda anna', 'Gowda anna'],
    ['Sunita', 'Sunita'],
  ] as const) {
    it(`"${heard}" -> ${expected}`, () => {
      const res = resolveCustomer(heard, shopCustomers);
      expect(res.status).toBe('matched');
      if (res.status === 'matched') expect(res.entity.name).toBe(expected);
    });
  }

  for (const newName of [
    'Pandey ji',
    'Pande ji',
    'Ankit Pandey',
    'Tiwari ji',
    'Pathak ji',
    'Anil',
    'Geeta',
    'Rahul Sharma',
  ]) {
    it(`treats unseen customer "${newName}" as new against seeded customers`, () => {
      const res = resolveCustomer(newName, seededCustomers);
      expect(res.status).toBe('new');
    });
  }
});

describe('Sarvam output mode per language', () => {
  it('Roman for Hindi/Marathi, English for Tamil/Kannada without an LLM', () => {
    expect(sarvamModeFor('hi', false)).toBe('translit');
    expect(sarvamModeFor('mr', false)).toBe('translit');
    expect(sarvamModeFor('ta', false)).toBe('translate');
    expect(sarvamModeFor('kn', false)).toBe('translate');
    expect(sarvamModeFor('en', false)).toBe('transcribe');
  });
  it('keeps native script for Tamil/Kannada when an LLM reads it', () => {
    expect(sarvamModeFor('ta', true)).toBe('codemix');
    expect(sarvamModeFor('kn', true)).toBe('codemix');
  });
});

describe('LLM answers are checked before use', () => {
  const req = { transcript: 'Gupta ji 2 kilo cheeni le gaye 260 baad mein denge', lang_hint: 'hi' };
  it('accepts the flat {intent, ...slots} shape', () => {
    const out = coerceLlmShape(
      { intents: [{ intent: 'PROMISE_TO_PAY', confidence: 0.9, customer: 'Verma ji', date: '2026-12-01' }] },
      req
    ) as { intents: { type: string; slots: Record<string, unknown> }[]; transcript: string; confidence: number };
    expect(out.intents[0].type).toBe('PROMISE_TO_PAY');
    expect(out.intents[0].slots.customer).toBe('Verma ji');
    expect(out.transcript).toBe(req.transcript);
    expect(out.confidence).toBeCloseTo(0.9);
  });
  it('drops invented items and a sale that duplicates the udhaar', () => {
    const guarded = guardLlmResult(
      {
        transcript: req.transcript,
        language: 'hi',
        confidence: 0.9,
        intents: [
          { type: 'RECORD_SALE', confidence: 0.9, slots: { amountPaise: 26000, items: [{ name: 'Cheeni', qty: 2, unit: 'kg' }] } },
          { type: 'ADD_CREDIT', confidence: 0.9, slots: { customer: 'Gupta ji', amountPaise: 26000, items: [{ name: 'Cheeni', qty: 2, unit: 'kg' }, { name: 'Surf Excel', qty: 1, unit: 'packet' }] } },
        ],
      } as never,
      req.transcript
    );
    expect(guarded.intents.map((i) => i.type)).toEqual(['ADD_CREDIT']);
    const items = (guarded.intents[0].slots as { items?: { name: string }[] }).items ?? [];
    expect(items.map((i) => i.name)).toEqual(['Cheeni']);
  });
});

describe('everyday Hinglish voice context turns against khata ledger', () => {
  it('speaks today hisaab summary and posts customer credit + stock deduction', async () => {
    const db = new BolMunimDB(`test-voice-context-${Date.now()}`);
    const refDate = new Date('2026-11-29T06:00:00.000Z');
    await seedDatabase(db, refDate);

    const customers = await db.customers.toArray();
    const sharma = customers.find((c) => c.name === 'Sharma ji')!;
    const cheeni = (await db.items.toArray()).find((i) => i.name === 'Cheeni')!;
    const sharmaBefore = getCustomerBalancePaise(await db.ledgerEntries.toArray(), sharma.id);
    const cheeniBefore = getStockOnHand(await db.stockMovements.toArray(), cheeni.id);

    const summaryTurn = await processTranscriptTurn(
      db,
      createInitialDialogueSnapshot(),
      'aaj ka total hisab kitna hua?',
      { nowDate: refDate }
    );
    expect(summaryTurn.snapshot.state).toBe('SPEAKING');
    expect(summaryTurn.speakText).toContain('आज का पूरा हिसाब');
    expect(summaryTurn.navigateTo).toBe('/hisaab');

    const creditTurn = await processTranscriptTurn(
      db,
      createInitialDialogueSnapshot(),
      'sharmaji 2 kilo cheeni, 200rupee ka lege gaye',
      { nowDate: refDate }
    );
    expect(creditTurn.snapshot.state).toBe('AWAITING_CONFIRM');
    expect(creditTurn.snapshot.pending?.resolvedCustomer?.name).toBe('Sharma ji');
    expect(creditTurn.snapshot.pending?.amountPaise).toBe(20000);
    const saved = await confirmPendingAction(db, creditTurn.snapshot, { nowDate: refDate });
    expect(saved.didSave).toBe(true);
    expect(getCustomerBalancePaise(await db.ledgerEntries.toArray(), sharma.id)).toBe(
      sharmaBefore + 20000
    );
    expect(getStockOnHand(await db.stockMovements.toArray(), cheeni.id)).toBe(
      (cheeniBefore ?? 0) - 2
    );

    await db.delete();
  });

  it('adds credit for a new customer ("pandeyji ka 300 rupee udhar likho") in one confirm step and handles zero query', async () => {
    const db = new BolMunimDB(`test-new-customer-credit-${Date.now()}`);
    const refDate = new Date('2026-11-29T06:00:00.000Z');
    await seedDatabase(db, refDate);

    // Querying an unseen customer must respond cleanly instead of falling through to a write flow
    const zeroTurn = await processTranscriptTurn(
      db,
      createInitialDialogueSnapshot(),
      'tiwariji ka kitna baaki hai',
      { nowDate: refDate }
    );
    expect(zeroTurn.snapshot.state).toBe('SPEAKING');
    expect(zeroTurn.didSave).toBe(false);
    expect(zeroTurn.speakText).toContain('Tiwari ji');

    // New customer credit must go straight to confirmation showing name + Rs. 300, not mis-match Patil/Anita
    const turn = await processTranscriptTurn(
      db,
      createInitialDialogueSnapshot(),
      'pandeyji ka 300 rupee udhar likho',
      { nowDate: refDate }
    );
    expect(turn.snapshot.state).toBe('AWAITING_CONFIRM');
    expect(turn.snapshot.pending?.newEntityName).toBe('Pandey ji');
    expect(turn.snapshot.pending?.entityName).toBe('Pandey ji');
    expect(turn.snapshot.pending?.amountPaise).toBe(30000);
    expect(turn.speakText).toContain('नया ग्राहक');
    expect(turn.speakText).toContain('Pandey ji');
    expect(turn.speakText).toContain('300');

    // One confirmation creates Pandey ji AND commits Rs. 300 credit immediately
    const saved = await confirmPendingAction(db, turn.snapshot, { nowDate: refDate });
    expect(saved.didSave).toBe(true);
    expect(saved.snapshot.state).toBe('UNDO_WINDOW');
    const created = (await db.customers.toArray()).find((c) => c.name === 'Pandey ji');
    expect(created).toBeDefined();
    expect(getCustomerBalancePaise(await db.ledgerEntries.toArray(), created!.id)).toBe(30000);

    // Subsequent add-rupee utterance matches the newly created customer directly
    const followUp = await processTranscriptTurn(
      db,
      createInitialDialogueSnapshot(),
      'pandeyji ke 200 add karo',
      { nowDate: refDate }
    );
    expect(followUp.snapshot.state).toBe('AWAITING_CONFIRM');
    expect(followUp.snapshot.pending?.resolvedCustomer?.id).toBe(created!.id);
    expect(followUp.snapshot.pending?.newEntityName).toBeUndefined();
    const followSaved = await confirmPendingAction(db, followUp.snapshot, { nowDate: refDate });
    expect(followSaved.didSave).toBe(true);
    expect(getCustomerBalancePaise(await db.ledgerEntries.toArray(), created!.id)).toBe(50000);

    await db.delete();
  });
});

describe('utterance language matching, pronoun credit clauses, and hands-free Q&A turns', () => {
  it('detects Hindi, Hinglish, English, Marathi, Devanagari, and STT-translated Tamil/Kannada', () => {
    expect(detectUtteranceLang('शर्मा जी के 300 उधार लिखो', 'en')).toBe('hi');
    expect(detectUtteranceLang('om bhai ne 4kilo cheeni liya hai, 500 rupee dal do', 'en')).toBe('hi');
    expect(detectUtteranceLang('Add 250 credit for Sharma', 'hi')).toBe('en');
    expect(detectUtteranceLang('शर्मांचे 300 रुपये उधार लिहा', 'hi')).toBe('mr');
    expect(detectUtteranceLang('Sharmache 300 udhar liha', 'en')).toBe('mr');
    expect(detectUtteranceLang('Add 300 credit for Sharma', 'hi', 'ta-IN')).toBe('ta');
    expect(detectUtteranceLang('Add 300 credit for Sharma', 'hi', 'kn-IN')).toBe('kn');
    expect(detectUtteranceLang('500', 'hi')).toBe('hi');
    expect(detectUtteranceLang('500', 'en')).toBe('en');
  });

  it('parses pronoun credit clauses with items into a single ADD_CREDIT for Om without creating Unke', async () => {
    const commaParsed = parseWithRules('om bhai ne 4kilo cheeni liya hai, 500 rupee dal do unke khate mein');
    expect(commaParsed.intents).toHaveLength(1);
    expect(commaParsed.intents[0].type).toBe('ADD_CREDIT');
    expect(commaParsed.intents[0].slots.customer).toBe('Om');
    expect(commaParsed.intents[0].slots.amountPaise).toBe(50000);
    expect(commaParsed.intents[0].slots.items).toEqual([{ name: 'Cheeni', qty: 4, unit: 'kg' }]);

    const periodParsed = parseWithRules('Om bhai ne 4 kilo cheeni liya. 500 rupee dal do unke khate mein');
    expect(periodParsed.intents).toHaveLength(1);
    expect(periodParsed.intents[0].type).toBe('ADD_CREDIT');
    expect(periodParsed.intents[0].slots.customer).toBe('Om');
    expect(periodParsed.intents[0].slots.amountPaise).toBe(50000);
    expect(periodParsed.intents[0].slots.items).toEqual([{ name: 'Cheeni', qty: 4, unit: 'kg' }]);

    const db = new BolMunimDB(`om-pronoun-test-${Date.now()}-${Math.random()}`);
    const refDate = new Date('2026-04-17T10:30:00+05:30');
    await seedDatabase(db, refDate);
    const cheeni = (await db.items.toArray()).find((i) => i.name === 'Cheeni')!;
    const cheeniBefore = getStockOnHand(await db.stockMovements.toArray(), cheeni.id);

    const first = await processTranscriptTurn(
      db,
      createInitialDialogueSnapshot(),
      'om bhai ne 4kilo cheeni liya hai, 500 rupee dal do unke khate mein',
      { nowDate: refDate }
    );
    expect(first.snapshot.state).toBe('AWAITING_CONFIRM');
    expect(first.snapshot.replyLang).toBe('hi');
    expect(first.snapshot.pending?.newEntityName).toBe('Om');
    expect(first.snapshot.pending?.amountPaise).toBe(50000);
    expect(first.snapshot.pending?.intent.slots.items).toEqual([{ name: 'Cheeni', qty: 4, unit: 'kg' }]);

    const confirmed = await processTranscriptTurn(db, first.snapshot, 'haan dal do', { nowDate: refDate });
    expect(confirmed.didSave).toBe(true);
    expect(confirmed.snapshot.state).toBe('UNDO_WINDOW');
    expect(confirmed.snapshot.replyLang).toBe('hi');

    const customers = await db.customers.toArray();
    expect(customers.find((c) => c.name === 'Om')).toBeDefined();
    expect(customers.find((c) => /unke/i.test(c.name))).toBeUndefined();

    const om = customers.find((c) => c.name === 'Om')!;
    const omEntries = (await db.ledgerEntries.toArray()).filter((e) => e.customerId === om.id);
    expect(omEntries).toHaveLength(1);
    expect(getCustomerBalancePaise(omEntries, om.id)).toBe(50000);
    expect(getStockOnHand(await db.stockMovements.toArray(), cheeni.id)).toBe((cheeniBefore ?? 0) - 4);

    await db.delete();
  });

  it('matches reply language to the utterance regardless of shop.language and supports voice-only slot & disambiguation Q&A', async () => {
    const db = new BolMunimDB(`lang-qna-test-${Date.now()}-${Math.random()}`);
    const refDate = new Date('2026-04-17T11:00:00+05:30');
    await seedDatabase(db, refDate);

    // 1. Even when shop.language === 'en', Hindi utterances receive Hindi responses and save via spoken confirmation.
    const shop = (await db.shops.toArray())[0];
    await db.shops.update(shop.id, { language: 'en' });

    const hiAsk = await processTranscriptTurn(
      db,
      createInitialDialogueSnapshot(),
      'पांडेजी का 300 उधार लिखो',
      { nowDate: refDate }
    );
    expect(hiAsk.snapshot.state).toBe('AWAITING_CONFIRM');
    expect(hiAsk.snapshot.replyLang).toBe('hi');
    expect(hiAsk.speakText).toContain('नया ग्राहक');

    const hiConfirm = await processTranscriptTurn(db, hiAsk.snapshot, 'haan dal do', { nowDate: refDate });
    expect(hiConfirm.didSave).toBe(true);
    expect(hiConfirm.snapshot.replyLang).toBe('hi');

    // 2. When shop.language === 'hi', English utterances receive English responses and confirm via spoken English.
    await db.shops.update(shop.id, { language: 'hi' });
    const sharma = (await db.customers.toArray()).find((c) => c.name === 'Sharma ji')!;
    const beforeSharma = getCustomerBalancePaise(await db.ledgerEntries.toArray(), sharma.id);

    const enAsk = await processTranscriptTurn(
      db,
      createInitialDialogueSnapshot(),
      'Add 250 credit for Sharma',
      { nowDate: refDate }
    );
    expect(enAsk.snapshot.state).toBe('AWAITING_CONFIRM');
    expect(enAsk.snapshot.replyLang).toBe('en');
    expect(enAsk.speakText).not.toContain('लिखूं');

    const enConfirm = await processTranscriptTurn(db, enAsk.snapshot, 'yes add', { nowDate: refDate });
    expect(enConfirm.didSave).toBe(true);
    expect(enConfirm.snapshot.replyLang).toBe('en');
    expect(getCustomerBalancePaise(await db.ledgerEntries.toArray(), sharma.id)).toBe(beforeSharma + 25000);

    // 3. Spoken Hindi word amount ("पाँच सौ") fills missing amount slot and stays in Hindi.
    const missingAmt = await processTranscriptTurn(
      db,
      createInitialDialogueSnapshot(),
      'शर्मा जी का उधार लिखो',
      { nowDate: refDate }
    );
    expect(missingAmt.snapshot.state).toBe('AWAITING_SLOT');
    expect(missingAmt.snapshot.pending?.missingSlot).toBe('amount');
    expect(missingAmt.snapshot.replyLang).toBe('hi');

    const filledAmt = await processTranscriptTurn(db, missingAmt.snapshot, 'पाँच सौ', { nowDate: refDate });
    expect(filledAmt.snapshot.state).toBe('AWAITING_CONFIRM');
    expect(filledAmt.snapshot.replyLang).toBe('hi');
    expect(filledAmt.snapshot.pending?.amountPaise).toBe(50000);

    // 4. Ambiguous match preserves pending state on unclear replies and resolves on Devanagari "शर्मा जी".
    await db.customers.add({
      ...sharma,
      id: 'cust-sharda-test',
      name: 'Sharda ji',
      aliases: ['Sharda'],
    });

    const ambig = await processTranscriptTurn(
      db,
      createInitialDialogueSnapshot(),
      'Sarda ke 250 udhar likho',
      { nowDate: refDate }
    );
    expect(ambig.snapshot.state).toBe('AWAITING_DISAMBIGUATION');
    expect(ambig.snapshot.pending).toBeTruthy();

    const unclear = await processTranscriptTurn(
      db,
      ambig.snapshot,
      'kuch bhi samajh nahi aaya',
      { nowDate: refDate }
    );
    expect(unclear.snapshot.state).toBe('AWAITING_DISAMBIGUATION');
    expect(unclear.snapshot.pending).toEqual(ambig.snapshot.pending);

    const picked = await processTranscriptTurn(db, unclear.snapshot, 'शर्मा जी', { nowDate: refDate });
    expect(picked.snapshot.state).toBe('AWAITING_CONFIRM');
    expect(picked.snapshot.pending?.resolvedCustomer?.id).toBe(sharma.id);

    // 5. Native Tamil credit and reminder utterances resolve cleanly offline and reply in Tamil.
    const taCredit = await processTranscriptTurn(
      db,
      createInitialDialogueSnapshot(),
      'Mrs. Iyer 100 ரூபாய் கடன் எழுது',
      { nowDate: refDate }
    );
    expect(taCredit.snapshot.state).toBe('AWAITING_CONFIRM');
    expect(taCredit.snapshot.replyLang).toBe('ta');
    expect(taCredit.speakText).toContain('ரூபாய் கடன்');
    const taCreditSaved = await confirmPendingAction(db, taCredit.snapshot, { nowDate: refDate });
    expect(taCreditSaved.didSave).toBe(true);

    const taReminder = await processTranscriptTurn(
      db,
      createInitialDialogueSnapshot(),
      'Mrs. Iyer நினைவூட்டு',
      { nowDate: refDate }
    );
    expect(taReminder.snapshot.state).toBe('AWAITING_CONFIRM');
    expect(taReminder.snapshot.replyLang).toBe('ta');
    expect(taReminder.speakText).toContain('நினைவூட்ட');

    await db.delete();
  });
});
