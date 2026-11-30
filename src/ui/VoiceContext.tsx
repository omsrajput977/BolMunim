'use client';

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import { useRouter } from 'next/navigation';
import { useLiveQuery } from 'dexie-react-hooks';
import { ulid } from 'ulid';
import { getDb } from '@/db/schema';
import type { Lang, VoiceLog } from '@/db/types';
import {
  confirmPendingAction,
  createInitialDialogueSnapshot,
  processTranscriptTurn,
  selectDisambiguationOption,
  type DialogueSnapshot,
  type DisambiguateOption,
  type RecentSaveTracker,
} from '@/dialogue/stateMachine';
import { reverseLedgerGroup } from '@/db/outbox';
import { SttError, WebSpeechSttProvider } from '@/voice/webSpeechStt';
import { playSuccessChime } from '@/voice/webSpeechTts';
import { CloudTtsProvider } from '@/voice/cloudTts';
import type { SttProvider, SttResult } from '@/voice/types';
import { clearLocalInboxQueue, createInboxStore } from '@/db/inboxStore';
import { getOrCreateInboxKey, runSyncCycle } from '@/db/sync';
import { importPublicOrder } from '@/domain/order';
import { consumeDailyUrgentAlert } from '@/domain/briefing';
import { parseWithRules } from '@/nlu/ruleParser';
import { t } from '@/i18n';

interface VoiceContextValue {
  snapshot: DialogueSnapshot;
  liveTranscript: string;
  lastTranscript: string;
  voiceErrorDetail: string | null;
  isListening: boolean;
  isOffline: boolean;
  debugOpen: boolean;
  setDebugOpen: (open: boolean) => void;
  pauseAwaitTimer: () => void;
  resumeAwaitTimer: () => void;
  startListening: (
    keepListening?: boolean,
    opts?: { isFollowUp?: boolean; langOverride?: Lang }
  ) => Promise<void>;
  stopListening: () => void;
  submitTranscript: (
    transcript: string,
    source?: VoiceLog['source'],
    opts?: { detectedLanguage?: string }
  ) => Promise<void>;
  confirmCurrent: (overrideAmountPaise?: number) => Promise<void>;
  cancelCurrent: () => Promise<void>;
  pickDisambiguation: (opt: DisambiguateOption) => Promise<void>;
  triggerUndo: () => Promise<void>;
  dismissQueryResult: () => void;
  openQuickEntry: () => void;
  closeQuickEntry: () => void;
  speakText: (text: string, overrideLang?: Lang) => Promise<void>;
}

const VoiceContext = createContext<VoiceContextValue | null>(null);

export function useVoice(): VoiceContextValue {
  const ctx = useContext(VoiceContext);
  if (!ctx) {
    throw new Error('useVoice must be used inside VoiceProvider');
  }
  return ctx;
}

export function VoiceProvider({ children }: { children: React.ReactNode }) {
  const db = getDb();
  const router = useRouter();
  const shops = useLiveQuery(() => db.shops.toArray(), [], []);
  const activeSlug = shops[0]?.slug ?? '';
  const [snapshot, setSnapshot] = useState<DialogueSnapshot>(
    createInitialDialogueSnapshot
  );
  const snapshotRef = useRef<DialogueSnapshot>(snapshot);
  snapshotRef.current = snapshot;

  const [liveTranscript, setLiveTranscript] = useState('');
  const [lastTranscript, setLastTranscript] = useState('');
  const [voiceErrorDetail, setVoiceErrorDetail] = useState<string | null>(null);
  const [isListening, setIsListening] = useState(false);
  const [isOffline, setIsOffline] = useState(false);
  const [debugOpen, setDebugOpenState] = useState(false);

  const sttRef = useRef<SttProvider | null>(null);
  const ttsRef = useRef<CloudTtsProvider | null>(null);
  const healthSttRef = useRef<{ sttFile: boolean; sttFileProvider: string | null }>({
    sttFile: false,
    sttFileProvider: null,
  });
  const healthPromiseRef = useRef<Promise<void> | null>(null);
  const healthResolvedRef = useRef(false);
  const recentSaveRef = useRef<RecentSaveTracker | null>(null);
  const awaitTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const undoTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const editingPausedRef = useRef(false);
  const turnSeqRef = useRef(0);
  const listenSeqRef = useRef(0);
  const voiceSessionActiveRef = useRef(false);
  const followUpNoSpeechCountRef = useRef(0);
  const startListeningRef = useRef<
    (
      keepListening?: boolean,
      opts?: { isFollowUp?: boolean; langOverride?: Lang }
    ) => Promise<void>
  >(async () => {});

  const processQueuedOfflineVoices = useCallback(async () => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;
    const queued = await db.pendingVoices.where('status').equals('queued').toArray();
    if (queued.length === 0) return;
    const { loadShopDictionaryContext, transcribeAudioBlob } = await import(
      '@/voice/audioUpload'
    );
    // Wispr Flow and Sarvam reject browser WebM/Opus; send 16 kHz mono WAV.
    const needWav = needsWavUpload(healthSttRef.current.sttFileProvider);
    const dictionaryContext = await loadShopDictionaryContext(db);
    for (const pv of queued) {
      try {
        const result = await transcribeAudioBlob({
          audio: pv.blob,
          lang: pv.lang,
          dictionaryContext,
          require16kHzWav: needWav,
        });
        if (result.transcript) {
          const parsedResult = parseWithRules(result.transcript, pv.lang);
          await db.pendingVoices.put({
            ...pv,
            status: 'processed',
            transcript: result.transcript,
            parsedResult,
          });
        } else {
          await db.pendingVoices.put({ ...pv, status: 'failed' });
        }
      } catch {
        // Keep queued for next reconnect
      }
    }
  }, [db]);

  useEffect(() => {
    sttRef.current = new WebSpeechSttProvider();
    ttsRef.current = new CloudTtsProvider();
    healthPromiseRef.current = fetch('/api/health')
      .then((r) => r.json())
      .then((json) => {
        if (json?.ok && json.data) {
          healthSttRef.current = {
            sttFile: Boolean(json.data.sttFile),
            sttFileProvider: json.data.sttFileProvider ?? null,
          };
          ttsRef.current?.setCloudEnabled(Boolean(json.data.tts));
        }
      })
      .catch(() => undefined)
      .finally(() => {
        healthResolvedRef.current = true;
      });

    const handleOnline = () => {
      setIsOffline(false);
      runSyncCycle(db).catch(() => undefined);
      processQueuedOfflineVoices().catch(() => undefined);
    };
    const handleOffline = () => {
      setIsOffline(true);
    };

    if (typeof navigator !== 'undefined') {
      if (navigator.onLine) {
        setIsOffline(false);
        runSyncCycle(db).catch(() => undefined);
      } else {
        setIsOffline(true);
      }
    }
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      turnSeqRef.current += 1;
      listenSeqRef.current += 1;
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      sttRef.current?.abort();
      ttsRef.current?.stop();
      if (awaitTimeoutRef.current) clearTimeout(awaitTimeoutRef.current);
      if (undoTimeoutRef.current) clearTimeout(undoTimeoutRef.current);
    };
  }, [db, processQueuedOfflineVoices]);

  // Subscribe to public order inbox reactively once a shop exists (including post-onboarding without reload)
  useEffect(() => {
    if (!activeSlug) return;
    let cancelled = false;
    let unsubInbox: (() => void) | null = null;
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    const store = createInboxStore(false);

    const ingestOrders = async (slug: string, ordersToSave: unknown[]) => {
      if (cancelled || ordersToSave.length === 0) return;
      let added = 0;
      for (const ord of ordersToSave) {
        if (await importPublicOrder(db, ord)) added++;
      }
      clearLocalInboxQueue(
        slug,
        ordersToSave
          .map((o) => (o && typeof o === 'object' ? (o as { id?: unknown }).id : undefined))
          .filter((id): id is string => typeof id === 'string')
      );
      if (added > 0) {
        playSuccessChime();
      }
    };

    getOrCreateInboxKey(db).then((inboxKey) => {
      if (cancelled) return;
      const pull = () =>
        store
          .pullPending(activeSlug, undefined, inboxKey)
          .then((pending) => ingestOrders(activeSlug, pending));
      pull();
      unsubInbox = store.subscribe(activeSlug, (ord) => {
        ingestOrders(activeSlug, [ord]);
      });
      pollTimer = setInterval(() => {
        if (navigator.onLine) pull();
      }, 10_000);
    });

    return () => {
      cancelled = true;
      if (unsubInbox) unsubInbox();
      if (pollTimer) clearInterval(pollTimer);
    };
  }, [db, activeSlug]);

  const clearAwaitTimer = useCallback(() => {
    if (awaitTimeoutRef.current) {
      clearTimeout(awaitTimeoutRef.current);
      awaitTimeoutRef.current = null;
    }
  }, []);

  const clearUndoTimer = useCallback(() => {
    if (undoTimeoutRef.current) {
      clearTimeout(undoTimeoutRef.current);
      undoTimeoutRef.current = null;
    }
  }, []);

  const getActiveShopMeta = useCallback(async () => {
    const shops = await db.shops.toArray();
    const shop = shops[0];
    const activeProfileMeta = await db.appMeta.get('activeProfileId');
    const profiles = await db.profiles.toArray();
    const enteredBy =
      typeof activeProfileMeta?.value === 'string'
        ? activeProfileMeta.value
        : profiles[0]?.id ?? 'owner';
    return {
      lang: (shop?.language ?? 'hi') as Lang,
      rate: shop?.settings.voiceRate ?? 0.9,
      voiceSttEngine: shop?.settings.voiceSttEngine ?? 'auto',
      enteredBy,
    };
  }, [db]);

  const speakText = useCallback(
    async (
      text: string,
      overrideLang?: Lang,
      preloadedMeta?: { lang: Lang; rate: number }
    ) => {
      if (!text.trim() || !ttsRef.current) return;
      ttsRef.current.unlock();
      if (!healthResolvedRef.current && healthPromiseRef.current) {
        await healthPromiseRef.current.catch(() => undefined);
      }
      const meta = preloadedMeta ?? (await getActiveShopMeta());
      await ttsRef.current.speak(text, {
        lang: overrideLang ?? meta.lang,
        rate: meta.rate,
      });
    },
    [getActiveShopMeta]
  );

  // Once a day, after a turn is finished (never mid-confirmation), add the
  // urgent expiry/licence alert to what is spoken.
  const withDailyAlert = useCallback(
    async (text: string, state: DialogueSnapshot['state'], lang: Lang) => {
      if (state.startsWith('AWAITING_') || state === 'ERROR') return text;
      try {
        const alert = await consumeDailyUrgentAlert(db, lang);
        return alert ? [text, alert].filter(Boolean).join(' ') : text;
      } catch {
        return text;
      }
    },
    [db]
  );

  const abortListeningSilently = useCallback(() => {
    listenSeqRef.current += 1;
    sttRef.current?.abort();
    setIsListening(false);
    setLiveTranscript('');
  }, []);

  // Grace silence auto-cancel on AWAITING_* states after speech + auto-listen settle
  const scheduleAwaitTimeout = useCallback(
    (nextState: DialogueSnapshot['state']) => {
      clearAwaitTimer();
      if (editingPausedRef.current) return;
      if (
        nextState === 'AWAITING_CONFIRM' ||
        nextState === 'AWAITING_DISAMBIGUATION' ||
        nextState === 'AWAITING_SLOT'
      ) {
        awaitTimeoutRef.current = setTimeout(async () => {
          if (editingPausedRef.current) return;
          const cur = snapshotRef.current;
          if (
            cur.state === 'AWAITING_CONFIRM' ||
            cur.state === 'AWAITING_DISAMBIGUATION' ||
            cur.state === 'AWAITING_SLOT'
          ) {
            voiceSessionActiveRef.current = false;
            abortListeningSilently();
            const meta = await getActiveShopMeta();
            const cancelLang = cur.replyLang ?? meta.lang;
            const cancelText = t(cancelLang, 'replies.timeout_cancel');
            setSnapshot((prev) => ({
              ...prev,
              state: 'IDLE',
              pending: null,
              lastSpokenText: cancelText,
            }));
            await speakText(cancelText, cancelLang);
          }
        }, 12_000);
      }
    },
    [abortListeningSilently, clearAwaitTimer, getActiveShopMeta, speakText]
  );

  const pauseAwaitTimer = useCallback(() => {
    editingPausedRef.current = true;
    if (voiceSessionActiveRef.current) {
      turnSeqRef.current += 1;
    }
    voiceSessionActiveRef.current = false;
    abortListeningSilently();
    clearAwaitTimer();
  }, [abortListeningSilently, clearAwaitTimer]);

  const resumeAwaitTimer = useCallback(() => {
    editingPausedRef.current = false;
    scheduleAwaitTimeout(snapshotRef.current.state);
  }, [scheduleAwaitTimeout]);

  const setDebugOpen = useCallback(
    (open: boolean) => {
      setDebugOpenState(open);
      if (open) {
        editingPausedRef.current = true;
        if (voiceSessionActiveRef.current) {
          turnSeqRef.current += 1;
        }
        voiceSessionActiveRef.current = false;
        abortListeningSilently();
        clearAwaitTimer();
      } else {
        editingPausedRef.current = false;
        scheduleAwaitTimeout(snapshotRef.current.state);
      }
    },
    [abortListeningSilently, clearAwaitTimer, scheduleAwaitTimeout]
  );

  // 10-second Undo window timer
  const scheduleUndoWindowTimeout = useCallback(() => {
    clearUndoTimer();
    undoTimeoutRef.current = setTimeout(() => {
      setSnapshot((prev) =>
        prev.state === 'UNDO_WINDOW' ? { ...prev, state: 'IDLE' } : prev
      );
    }, 10000);
  }, [clearUndoTimer]);

  const finishDialogueTurn = useCallback(
    async (
      res: Awaited<ReturnType<typeof processTranscriptTurn>>,
      fallbackLang: Lang,
      myTurn: number,
      allowAutoListen: boolean,
      preloadedMeta?: { lang: Lang; rate: number }
    ) => {
      if (res.recentSave) {
        recentSaveRef.current = res.recentSave;
      }

      const turnLang = res.snapshot.replyLang ?? fallbackLang;
      const toSpeak = await withDailyAlert(res.speakText, res.snapshot.state, turnLang);
      if (myTurn !== turnSeqRef.current) return;

      // Kick off TTS before committing state so fast route transitions still capture /api/tts.
      const speechDone = toSpeak
        ? speakText(toSpeak, turnLang, preloadedMeta)
        : Promise.resolve();

      setSnapshot(res.snapshot);
      if (res.didSave) {
        playSuccessChime();
        if (res.snapshot.state === 'UNDO_WINDOW') {
          scheduleUndoWindowTimeout();
        }
        if (typeof navigator !== 'undefined' && navigator.onLine) {
          runSyncCycle(db).catch(() => undefined);
        }
      }

      if (res.navigateTo) {
        router.push(res.navigateTo);
      }

      await speechDone;
      if (myTurn !== turnSeqRef.current) return;

      const isAwaiting =
        res.snapshot.state === 'AWAITING_CONFIRM' ||
        res.snapshot.state === 'AWAITING_DISAMBIGUATION' ||
        res.snapshot.state === 'AWAITING_SLOT';

      if (!isAwaiting) {
        voiceSessionActiveRef.current = false;
        followUpNoSpeechCountRef.current = 0;
        return;
      }

      if (
        allowAutoListen &&
        voiceSessionActiveRef.current &&
        !editingPausedRef.current &&
        followUpNoSpeechCountRef.current < 2 &&
        (typeof navigator === 'undefined' || navigator.onLine)
      ) {
        await new Promise((r) => setTimeout(r, 160));
        if (myTurn !== turnSeqRef.current || editingPausedRef.current) return;
        await startListeningRef.current(false, {
          isFollowUp: true,
          langOverride: turnLang,
        });
        return;
      }

      scheduleAwaitTimeout(res.snapshot.state);
    },
    [db, router, scheduleAwaitTimeout, scheduleUndoWindowTimeout, speakText, withDailyAlert]
  );

  const submitTranscript = useCallback(
    async (
      transcript: string,
      source: VoiceLog['source'] = 'debug_input',
      opts?: { detectedLanguage?: string }
    ) => {
      const cleaned = transcript.trim();
      if (!cleaned) return;

      const myTurn = ++turnSeqRef.current;
      if (source === 'mic') {
        voiceSessionActiveRef.current = true;
      } else {
        voiceSessionActiveRef.current = false;
        abortListeningSilently();
      }

      ttsRef.current?.unlock();
      editingPausedRef.current = false;
      clearAwaitTimer();
      setLastTranscript(cleaned);
      setVoiceErrorDetail(null);
      const meta = await getActiveShopMeta();

      const prevSnap = snapshotRef.current;
      const changedPending =
        prevSnap.state + ':' + (prevSnap.pending?.readBackText ?? '');
      setSnapshot((prev) => ({ ...prev, state: 'PROCESSING' }));

      const res = await processTranscriptTurn(db, prevSnap, cleaned, {
        source,
        enteredBy: meta.enteredBy,
        recentSave: recentSaveRef.current,
        detectedLanguage: opts?.detectedLanguage,
      });

      const nextPendingSig =
        res.snapshot.state + ':' + (res.snapshot.pending?.readBackText ?? '');
      if (nextPendingSig !== changedPending) {
        followUpNoSpeechCountRef.current = 0;
      } else if (res.snapshot.state.startsWith('AWAITING_')) {
        followUpNoSpeechCountRef.current += 1;
      }

      if (myTurn !== turnSeqRef.current) return;
      await finishDialogueTurn(res, meta.lang, myTurn, source === 'mic', meta);
    },
    [abortListeningSilently, clearAwaitTimer, db, finishDialogueTurn, getActiveShopMeta]
  );

  const confirmCurrent = useCallback(
    async (overrideAmountPaise?: number) => {
      const myTurn = ++turnSeqRef.current;
      voiceSessionActiveRef.current = false;
      followUpNoSpeechCountRef.current = 0;
      abortListeningSilently();
      ttsRef.current?.unlock();
      editingPausedRef.current = false;
      clearAwaitTimer();
      setVoiceErrorDetail(null);
      const meta = await getActiveShopMeta();
      const activeLang = snapshotRef.current.replyLang ?? meta.lang;
      const res = await confirmPendingAction(db, snapshotRef.current, {
        enteredBy: meta.enteredBy,
        lang: activeLang,
        overrideAmountPaise,
      });
      if (myTurn !== turnSeqRef.current) return;
      await finishDialogueTurn(res, activeLang, myTurn, false, meta);
    },
    [abortListeningSilently, clearAwaitTimer, db, finishDialogueTurn, getActiveShopMeta]
  );

  const cancelCurrent = useCallback(async () => {
    const myTurn = ++turnSeqRef.current;
    voiceSessionActiveRef.current = false;
    followUpNoSpeechCountRef.current = 0;
    abortListeningSilently();
    ttsRef.current?.unlock();
    editingPausedRef.current = false;
    clearAwaitTimer();
    const meta = await getActiveShopMeta();
    const activeLang = snapshotRef.current.replyLang ?? meta.lang;
    const reply = t(activeLang, 'replies.cancelled');
    setSnapshot((prev) => ({
      ...prev,
      replyLang: activeLang,
      state: 'IDLE',
      pending: null,
      lastSpokenText: reply,
    }));
    if (myTurn === turnSeqRef.current) {
      await speakText(reply, activeLang, meta);
    }
  }, [abortListeningSilently, clearAwaitTimer, getActiveShopMeta, speakText]);

  const pickDisambiguation = useCallback(
    async (opt: DisambiguateOption) => {
      const myTurn = ++turnSeqRef.current;
      voiceSessionActiveRef.current = false;
      followUpNoSpeechCountRef.current = 0;
      abortListeningSilently();
      ttsRef.current?.unlock();
      editingPausedRef.current = false;
      clearAwaitTimer();
      setVoiceErrorDetail(null);
      const meta = await getActiveShopMeta();
      const activeLang = snapshotRef.current.replyLang ?? meta.lang;
      const res = await selectDisambiguationOption(db, snapshotRef.current, opt, {
        enteredBy: meta.enteredBy,
        lang: activeLang,
      });
      if (myTurn !== turnSeqRef.current) return;
      await finishDialogueTurn(res, activeLang, myTurn, false, meta);
    },
    [abortListeningSilently, clearAwaitTimer, db, finishDialogueTurn, getActiveShopMeta]
  );

  const triggerUndo = useCallback(async () => {
    ++turnSeqRef.current;
    voiceSessionActiveRef.current = false;
    abortListeningSilently();
    ttsRef.current?.unlock();
    clearUndoTimer();
    const groupId = snapshotRef.current.lastSavedGroupId;
    if (!groupId) return;
    const meta = await getActiveShopMeta();
    const activeLang = snapshotRef.current.replyLang ?? meta.lang;
    await reverseLedgerGroup(db, groupId, meta.enteredBy, 'Undo button');
    const reply = t(activeLang, 'replies.undo_done');
    setSnapshot((prev) => ({
      ...prev,
      replyLang: activeLang,
      state: 'IDLE',
      lastSavedGroupId: null,
      lastSavedSummary: null,
      lastSpokenText: reply,
    }));
    await speakText(reply, activeLang);
  }, [abortListeningSilently, clearUndoTimer, db, getActiveShopMeta, speakText]);

  const recordOfflineAudio = useCallback(
    async (lang: Lang) => {
      if (
        typeof navigator === 'undefined' ||
        !navigator.mediaDevices?.getUserMedia ||
        typeof MediaRecorder === 'undefined'
      ) {
        setSnapshot((prev) => ({ ...prev, showQuickEntry: true }));
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        const recorder = new MediaRecorder(stream);
        const chunks: BlobPart[] = [];
        recorder.ondataavailable = (e) => {
          if (e.data.size > 0) chunks.push(e.data);
        };
        recorder.onstop = async () => {
          stream.getTracks().forEach((tr) => tr.stop());
          const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
          await db.pendingVoices.put({
            id: ulid(),
            blob,
            lang,
            createdAt: new Date().toISOString(),
            status: 'queued',
          });
          setIsListening(false);
          const msg = t(lang, 'replies.offline_saved');
          setSnapshot((prev) => ({
            ...prev,
            state: 'IDLE',
            lastSpokenText: msg,
          }));
          await speakText(msg, lang);
        };
        setIsListening(true);
        recorder.start();
        setTimeout(() => {
          if (recorder.state === 'recording') recorder.stop();
        }, 5000);
      } catch {
        setIsListening(false);
        setSnapshot((prev) => ({ ...prev, showQuickEntry: true }));
      }
    },
    [db, speakText]
  );

  const startListening = useCallback(
    async (
      keepListening = false,
      opts?: { isFollowUp?: boolean; langOverride?: Lang }
    ) => {
      const isFollowUp = Boolean(opts?.isFollowUp);
      if (!isFollowUp) {
        // Barge-in: immediately stop speaking and start a fresh voice turn on tap
        turnSeqRef.current += 1;
        followUpNoSpeechCountRef.current = 0;
        ttsRef.current?.stop();
        ttsRef.current?.unlock();
      }
      const myListenSeq = ++listenSeqRef.current;
      clearAwaitTimer();
      setVoiceErrorDetail(null);

      const meta = await getActiveShopMeta();
      const listenLang: Lang =
        opts?.langOverride ??
        (snapshotRef.current.state.startsWith('AWAITING_')
          ? (snapshotRef.current.replyLang ?? meta.lang)
          : meta.lang);

      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        await recordOfflineAudio(listenLang);
        return;
      }

      const engine = meta.voiceSttEngine ?? 'auto';
      if (engine === 'auto' && healthPromiseRef.current) {
        await healthPromiseRef.current;
      }
      if (myListenSeq !== listenSeqRef.current) return;
      const serverProvider = healthSttRef.current.sttFileProvider;
      const useCloudStt =
        engine === 'cloud' ||
        engine === 'sarvam' ||
        engine === 'wisprflow' ||
        (engine === 'auto' && healthSttRef.current.sttFile);

      if (useCloudStt) {
        const effectiveProvider =
          engine === 'wisprflow'
            ? 'wisprflow'
            : serverProvider || (engine === 'sarvam' ? 'sarvam' : 'cloud');
        const isWispr = effectiveProvider === 'wisprflow';
        const [{ CloudSttProvider }, uploadMod] = await Promise.all([
          import('@/voice/cloudStt'),
          // Shop names are sent as recognition hints to every cloud provider.
          import('@/voice/audioUpload'),
        ]);
        if (myListenSeq !== listenSeqRef.current) return;
        sttRef.current = new CloudSttProvider({
          providerName: effectiveProvider,
          require16kHzWav: needsWavUpload(effectiveProvider),
          warmupOnStart: isWispr,
          getDictionaryContext: uploadMod
            ? () => uploadMod.loadShopDictionaryContext(db)
            : undefined,
        });
      } else {
        sttRef.current = new WebSpeechSttProvider();
      }

      if (!sttRef.current?.isSupported()) {
        setVoiceErrorDetail(t(meta.lang, 'mic_errors.unsupported'));
        setDebugOpen(true);
        return;
      }

      let heardInterim = '';
      setLiveTranscript('');
      setIsListening(true);
      setSnapshot((prev) =>
        prev.state.startsWith('AWAITING_') ? prev : { ...prev, state: 'LISTENING' }
      );

      try {
        const result = await sttRef.current.start({
          lang: listenLang,
          keepListening,
          silenceTimeoutMs: isFollowUp ? 1400 : undefined,
          maxDurationMs: isFollowUp ? 9000 : undefined,
          onInterim: (txt) => {
            heardInterim = txt;
            setLiveTranscript(txt);
          },
        });
        if (myListenSeq !== listenSeqRef.current) return;
        setIsListening(false);
        const best = pickBestAlternative(result, listenLang);
        if (best.trim()) {
          await submitTranscript(best, 'mic', {
            detectedLanguage: result.detectedLanguage,
          });
        } else if (isFollowUp && snapshotRef.current.state.startsWith('AWAITING_')) {
          scheduleAwaitTimeout(snapshotRef.current.state);
        } else {
          if (heardInterim.trim()) {
            setLastTranscript(heardInterim.trim());
          }
          const msg = t(listenLang, 'replies.unclear');
          setVoiceErrorDetail(t(listenLang, 'mic_errors.no_speech'));
          setSnapshot((prev) => {
            const nextErr = prev.consecutiveErrors + 1;
            return {
              ...prev,
              state: 'ERROR',
              lastSpokenText: msg,
              consecutiveErrors: nextErr,
              showQuickEntry: nextErr >= 2 ? true : prev.showQuickEntry,
            };
          });
          await speakText(msg, listenLang);
        }
      } catch (err) {
        if (myListenSeq !== listenSeqRef.current) return;
        setIsListening(false);
        const code = err instanceof SttError ? err.code : 'unknown';
        if (code === 'aborted') {
          if (snapshotRef.current.state.startsWith('AWAITING_')) {
            scheduleAwaitTimeout(snapshotRef.current.state);
          }
          return;
        }
        if (
          isFollowUp &&
          code === 'no-speech' &&
          snapshotRef.current.state.startsWith('AWAITING_')
        ) {
          scheduleAwaitTimeout(snapshotRef.current.state);
          return;
        }
        const errorKey =
          code === 'not-allowed' || code === 'service-not-allowed'
            ? 'blocked'
            : code === 'insecure-context'
              ? 'insecure'
              : code === 'network'
                ? 'network'
                : code === 'audio-capture'
                  ? 'no_mic'
                  : code === 'no-speech'
                    ? 'no_speech'
                    : 'generic';
        if (errorKey === 'generic') console.warn('Speech recognition error', code);
        const detail =
          (code === 'stt-service' ||
            (code === 'network' && err instanceof Error && err.message.includes('STT_FILE_API_KEY'))) &&
          err instanceof Error &&
          err.message
            ? err.message
            : code === 'network' && sttRef.current?.name === 'web-speech' && !isGoogleChrome()
              ? // Chromium, Brave, Edge-on-Linux etc. expose the API but have no speech service.
                t(listenLang, 'mic_errors.unsupported')
              : t(listenLang, `mic_errors.${errorKey}`);
        setVoiceErrorDetail(detail);
        const msg = t(listenLang, 'replies.unclear');
        setSnapshot((prev) => {
          const nextErr = prev.consecutiveErrors + 1;
          return {
            ...prev,
            state: 'ERROR',
            lastSpokenText: msg,
            consecutiveErrors: nextErr,
            showQuickEntry: nextErr >= 2 ? true : prev.showQuickEntry,
          };
        });
        if (code !== 'not-allowed' && code !== 'service-not-allowed') {
          void speakText(msg, listenLang);
        }
      }
    },
    [
      clearAwaitTimer,
      db,
      getActiveShopMeta,
      recordOfflineAudio,
      scheduleAwaitTimeout,
      setDebugOpen,
      speakText,
      submitTranscript,
    ]
  );

  startListeningRef.current = startListening;

  const stopListening = useCallback(() => {
    sttRef.current?.stop();
    setIsListening(false);
  }, []);

  return (
    <VoiceContext.Provider
      value={{
        snapshot,
        liveTranscript,
        lastTranscript,
        voiceErrorDetail,
        isListening,
        isOffline,
        debugOpen,
        setDebugOpen,
        pauseAwaitTimer,
        resumeAwaitTimer,
        startListening,
        stopListening,
        submitTranscript,
        confirmCurrent,
        cancelCurrent,
        pickDisambiguation,
        triggerUndo,
        dismissQueryResult: () =>
          setSnapshot((prev) => ({
            ...prev,
            state: 'IDLE',
            lastQueryResult: null,
          })),
        openQuickEntry: () =>
          setSnapshot((prev) => ({ ...prev, showQuickEntry: true })),
        closeQuickEntry: () =>
          setSnapshot((prev) => ({ ...prev, showQuickEntry: false })),
        speakText,
      }}
    >
      {children}
    </VoiceContext.Provider>
  );
}

/**
 * Chrome returns up to three guesses for one utterance. Use the first one the
 * parser can act on (fewest missing details, highest confidence) rather than
 * blindly taking guess #1, which is often a near-miss like a dropped "ke".
 */
function pickBestAlternative(result: SttResult, lang: Lang): string {
  const primary = result.transcript.trim();
  const candidates = [
    primary,
    ...result.alternatives.map((a) => a.transcript.trim()),
  ].filter((txt, i, arr) => txt && arr.indexOf(txt) === i);
  if (candidates.length < 2) return primary;

  const score = (txt: string): number => {
    const parsed = parseWithRules(txt, lang);
    const first = parsed.intents[0];
    if (!first || first.type === 'UNKNOWN') return 0;
    return parsed.confidence - (parsed.needsClarification ? 0.3 : 0);
  };
  let bestTxt = primary;
  let bestScore = score(primary);
  for (const txt of candidates.slice(1)) {
    const sc = score(txt);
    // Only move off guess #1 for a clearly better reading.
    if (sc > bestScore + 0.05) {
      bestTxt = txt;
      bestScore = sc;
    }
  }
  return bestTxt;
}

function isGoogleChrome(): boolean {
  if (typeof navigator === 'undefined') return true;
  const uaData = (navigator as Navigator & { userAgentData?: { brands?: { brand: string }[] } })
    .userAgentData;
  if (uaData?.brands) return uaData.brands.some((b) => b.brand === 'Google Chrome');
  return /Chrome\//.test(navigator.userAgent) && !/Edg\/|OPR\/|Brave/.test(navigator.userAgent);
}

/** Providers that reject the browser's WebM/Opus recording and need WAV. */
function needsWavUpload(provider: string | null | undefined): boolean {
  return provider === 'wisprflow' || provider === 'sarvam';
}
