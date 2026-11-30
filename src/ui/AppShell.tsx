'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { usePathname } from 'next/navigation';
import { useLiveQuery } from 'dexie-react-hooks';
import { getDb } from '@/db/schema';
import type { Lang, Shop } from '@/db/types';
import { clearAllDatabaseData, isSampleShopId, seedDatabase } from '@/data/seed';
import { SUPPORTED_LANGS, isLanguageLoaded, loadAllLanguages, loadLanguage, t } from '@/i18n';
import { isValidVaultKey, restoreErrorKey, restoreFromVault } from '@/db/sync';
import { ulid } from 'ulid';
import { VoiceProvider, useVoice } from './VoiceContext';
import { VoiceOverlays } from './VoiceOverlays';
import {
  clearTourDismissedLocally,
  dismissWelcomeTour,
  isTourDismissedLocally,
  startWelcomeTour,
} from './tourState';

import {
  BagOrderIcon,
  BellRupeeIcon,
  BookIcon,
  BoxIcon,
  ChartIcon,
  HelpIcon,
  MicIcon,
  SettingsIcon,
} from './Icons';

// Loaded only when shown, so the first-run tour does not grow the home bundle.
const WelcomeTour = dynamic(() => import('./WelcomeTour').then((m) => m.WelcomeTour), {
  ssr: false,
});

const LANG_SHORT: Record<Lang, string> = { hi: 'हि', en: 'EN', ta: 'த', kn: 'ಕ', mr: 'म' };

export function AppShell({ children }: { children: React.ReactNode }) {
  return (
    <VoiceProvider>
      <ShellInner>{children}</ShellInner>
    </VoiceProvider>
  );
}

function ShellInner({ children }: { children: React.ReactNode }) {
  const db = getDb();
  const pathname = usePathname();
  const {
    isListening,
    isOffline,
    startListening,
    stopListening,
    setDebugOpen,
  } = useVoice();

  const shops = useLiveQuery(() => db.shops.toArray(), [], undefined);
  const profiles = useLiveQuery(() => db.profiles.toArray(), [], []);
  const outboxCount = useLiveQuery(() => db.syncOutbox.count(), [], 0);
  const activeProfileMeta = useLiveQuery(
    () => db.appMeta.get('activeProfileId'),
    [],
    undefined
  );

  const shop = shops?.[0];
  const lang: Lang = shop?.language ?? 'hi';

  const [onboardingLang, setOnboardingLang] = useState<Lang>('hi');
  const [onboardingStep, setOnboardingStep] = useState<1 | 2>(1);
  const [shopName, setShopName] = useState('');
  const [ownerName, setOwnerName] = useState('');
  const [seeding, setSeeding] = useState(false);
  const [showRestore, setShowRestore] = useState(false);
  const [restoreCode, setRestoreCode] = useState('');
  const [restoring, setRestoring] = useState(false);
  const [restoreMsg, setRestoreMsg] = useState<string | null>(null);

  const tourPending = useLiveQuery(() => db.appMeta.get('tourPending'), [], undefined);
  const [tourHidden, setTourHidden] = useState(false);

  useEffect(() => {
    if (tourPending?.value === true && !isTourDismissedLocally()) {
      setTourHidden(false);
    }
  }, [tourPending?.value]);

  const shopPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const micPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const micLongPressed = useRef(false);

  // Render only once the active language is loaded; fetch the rest in the
  // background for customer-language messages (reminders, statements).
  const [, setLangReady] = useState(0);
  useEffect(() => {
    if (!shop?.language) return;
    document.documentElement.lang = shop.language;
    let live = true;
    loadLanguage(shop.language)
      .then(() => live && setLangReady((n) => n + 1))
      .then(() => loadAllLanguages())
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [shop?.language]);

  /** New shops start empty; sample data is an explicit, separate choice. */
  const startShop = async (withDemo: boolean) => {
    setSeeding(true);
    try {
      if (withDemo) {
        await seedDatabase(db, new Date(), { language: onboardingLang });
      } else {
        const now = new Date().toISOString();
        const ownerId = ulid();
        const shopId = ulid();
        const name = shopName.trim() || t(onboardingLang, 'onboarding.default_shop');
        const owner = ownerName.trim() || t(onboardingLang, 'common.owner');
        const slugBase =
          shopName
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/(^-|-$)/g, '')
            .slice(0, 40)
            .replace(/-$/, '') || 'my-kirana';
        // Non-Latin names produce an empty base; a short suffix keeps public
        // order links unique between shops.
        const slug = `${slugBase}-${shopId.slice(-4).toLowerCase()}`;
        const newShop: Shop = {
          id: shopId,
          name,
          ownerName: owner,
          slug,
          language: onboardingLang,
          openingCashPaise: 0,
          settings: {
            fastMode: false,
            highAmountThresholdPaise: 1000000,
            overdueAfterDays: 7,
            reminderQuietHours: { from: '21:00', to: '08:00' },
            maxRemindersPerWeek: 1,
            voiceRate: 0.9,
            targetMarginPct: 15,
            nativeDigits: false,
            cloudSyncConsent: false,
          },
          updatedAt: now,
        };
        await db.transaction('rw', [db.shops, db.profiles, db.appMeta], async () => {
          await db.shops.put(newShop);
          await db.profiles.put({
            id: ownerId,
            name: owner,
            role: 'owner',
            updatedAt: now,
          });
          await db.appMeta.bulkPut([
            { key: 'onboardingDone', value: true },
            { key: 'activeProfileId', value: ownerId },
          ]);
        });
      }
      await startWelcomeTour(db);
      setTourHidden(false);
    } finally {
      setSeeding(false);
    }
  };

  const handleOnboardingSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void startShop(false);
  };

  const handleOnboardingRestore = async () => {
    const code = restoreCode.trim();
    if (!isValidVaultKey(code)) {
      setRestoreMsg(t(onboardingLang, 'sync.restore_invalid'));
      return;
    }
    setRestoring(true);
    setRestoreMsg(null);
    try {
      await restoreFromVault(db, code);
      setRestoreCode('');
    } catch (err) {
      setRestoreMsg(t(onboardingLang, restoreErrorKey(err)));
    } finally {
      setRestoring(false);
    }
  };

  if (shops === undefined || (shop && !isLanguageLoaded(shop.language))) {
    return (
      <div className="min-h-[100dvh] flex flex-col items-center justify-center gap-4 bg-paper text-ink p-6">
        <span className="w-16 h-16 rounded-full bg-ink text-paper flex items-center justify-center ring-4 ring-marigold/70">
          <MicIcon className="w-7 h-7" />
        </span>
        <p className="text-lg font-medium">{t('hi', 'common.loading')}</p>
      </div>
    );
  }

  if (!shop) {
    const L = onboardingLang;
    return (
      <main className="min-h-[100dvh] bg-paper text-ink max-w-md mx-auto flex flex-col">
        <header className="bg-bahi-red text-paper px-5 pt-6 pb-7 safe-top relative overflow-hidden">
          <div
            aria-hidden="true"
            className="absolute -right-10 -top-10 w-40 h-40 rounded-full border-[18px] border-white/10"
          />
          <div className="flex items-center gap-3 relative">
            <span className="w-12 h-12 rounded-2xl bg-paper text-bahi-red flex items-center justify-center shadow-lg">
              <MicIcon className="w-6 h-6" />
            </span>
            <div>
              <p className="text-sm font-bold opacity-90">{t(L, 'onboarding.step', { n: onboardingStep })}</p>
              <h1 className="text-[26px] font-bold leading-tight">{t(L, 'onboarding.welcome')}</h1>
            </div>
          </div>
          <p className="text-base opacity-95 mt-3 relative">{t(L, 'tagline')}</p>
        </header>
        <div className="stitch-divider" />

        {onboardingStep === 1 ? (
          <section className="p-5 flex-1 flex flex-col">
            <h2 className="text-xl font-bold">{t(L, 'onboarding.choose_lang')}</h2>
            <p className="text-sm text-ink/70 mt-1">{t(L, 'onboarding.lang_hint')}</p>
            <div className="mt-4 space-y-2.5" role="radiogroup">
              {SUPPORTED_LANGS.map((item) => {
                const selected = onboardingLang === item.code;
                return (
                  <button
                    key={item.code}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    data-testid={`onboarding-lang-${item.code}`}
                    onClick={() => loadLanguage(item.code).then(() => setOnboardingLang(item.code))}
                    className={`w-full min-h-[60px] px-4 rounded-2xl border-2 flex items-center justify-between text-left transition-colors ${
                      selected ? 'border-ink bg-ink text-paper shadow-lg shadow-ink/15' : 'border-rule bg-white text-ink'
                    }`}
                  >
                    <span className="text-xl font-bold">{item.nativeName}</span>
                    <span
                      className={`w-6 h-6 rounded-full border-2 flex items-center justify-center ${
                        selected ? 'border-marigold bg-marigold' : 'border-rule'
                      }`}
                      aria-hidden="true"
                    >
                      {selected && <span className="w-2.5 h-2.5 rounded-full bg-ink" />}
                    </span>
                  </button>
                );
              })}
            </div>
            <div className="flex-1" />
            <button
              type="button"
              data-testid="onboarding-continue-btn"
              onClick={() => setOnboardingStep(2)}
              className="mt-6 w-full min-h-[60px] rounded-2xl bg-bahi-red text-paper text-xl font-bold shadow-lg shadow-bahi-red/20 active:scale-[0.98] transition-transform"
            >
              {t(L, 'onboarding.continue')}
            </button>
          </section>
        ) : (
          <form onSubmit={handleOnboardingSubmit} className="p-5 flex-1 flex flex-col">
            <h2 className="text-xl font-bold">{t(L, 'onboarding.details_title')}</h2>
            <p className="text-sm text-ink/70 mt-1">{t(L, 'onboarding.details_hint')}</p>
            <div className="space-y-4 mt-4">
              <label className="block">
                <span className="block text-base font-bold mb-1.5">{t(L, 'onboarding.shop_name')}</span>
                <input
                  type="text"
                  data-testid="onboarding-shop-input"
                  value={shopName}
                  autoComplete="organization"
                  placeholder={t(L, 'onboarding.shop_placeholder')}
                  onChange={(e) => setShopName(e.target.value)}
                  className="w-full min-h-[56px] px-4 rounded-2xl border-2 border-rule bg-white text-ink text-lg focus:border-ink outline-none"
                />
              </label>
              <label className="block">
                <span className="block text-base font-bold mb-1.5">{t(L, 'onboarding.owner_name')}</span>
                <input
                  type="text"
                  data-testid="onboarding-owner-input"
                  value={ownerName}
                  autoComplete="name"
                  placeholder={t(L, 'onboarding.owner_placeholder')}
                  onChange={(e) => setOwnerName(e.target.value)}
                  className="w-full min-h-[56px] px-4 rounded-2xl border-2 border-rule bg-white text-ink text-lg focus:border-ink outline-none"
                />
              </label>
            </div>

            <div className="flex-1 min-h-6" />

            <div className="grid grid-cols-[auto_1fr] gap-3">
              <button
                type="button"
                onClick={() => setOnboardingStep(1)}
                className="min-h-[60px] px-5 rounded-2xl border-2 border-rule font-bold text-lg"
              >
                {t(L, 'common.back')}
              </button>
              <button
                type="submit"
                data-testid="onboarding-start-btn"
                disabled={seeding}
                className="min-h-[60px] rounded-2xl bg-bahi-red text-paper text-xl font-bold shadow-lg shadow-bahi-red/20 disabled:opacity-60 active:scale-[0.98] transition-transform"
              >
                {seeding ? t(L, 'common.loading') : t(L, 'onboarding.start_button')}
              </button>
            </div>

            <button
              type="button"
              data-testid="onboarding-demo-btn"
              disabled={seeding}
              onClick={() => void startShop(true)}
              className="mt-3 w-full px-4 py-3 rounded-2xl border border-dashed border-ink/30 text-left disabled:opacity-60"
            >
              <span className="block font-bold text-base">{t(L, 'onboarding.demo_toggle')}</span>
              <span className="block text-sm text-ink/70">{t(L, 'onboarding.demo_desc')}</span>
            </button>

            <div className="mt-4 pt-4 border-t border-rule">
              <button
                type="button"
                data-testid="onboarding-restore-toggle"
                aria-expanded={showRestore}
                onClick={() => setShowRestore((v) => !v)}
                className="w-full text-left text-sm font-bold text-ink/80 underline underline-offset-4"
              >
                {t(L, 'onboarding.have_backup')}
              </button>
              {showRestore && (
                <div className="mt-3 space-y-2.5">
                  <label className="block">
                    <span className="block text-sm font-bold mb-1">{t(L, 'sync.restore_label')}</span>
                    <input
                      type="text"
                      data-testid="onboarding-restore-input"
                      value={restoreCode}
                      autoComplete="off"
                      spellCheck={false}
                      onChange={(e) => {
                        setRestoreCode(e.target.value);
                        setRestoreMsg(null);
                      }}
                      className="w-full min-h-[48px] px-3 rounded-xl border-2 border-rule bg-white text-ink text-sm"
                    />
                  </label>
                  <button
                    type="button"
                    data-testid="onboarding-restore-btn"
                    disabled={restoring || seeding || restoreCode.trim().length === 0}
                    onClick={handleOnboardingRestore}
                    className="w-full min-h-[48px] rounded-xl border-2 border-ink text-ink font-bold disabled:opacity-50"
                  >
                    {restoring ? t(L, 'common.loading') : t(L, 'sync.restore_button')}
                  </button>
                  {restoreMsg && (
                    <p className="text-sm text-bahi-red" role="status">
                      {restoreMsg}
                    </p>
                  )}
                </div>
              )}
            </div>
          </form>
        )}
      </main>
    );
  }

  const activeProfile =
    profiles.find((p) => p.id === activeProfileMeta?.value) ?? profiles[0];

  const handleToggleProfile = async () => {
    if (profiles.length < 2 || !activeProfile) return;
    const idx = profiles.findIndex((p) => p.id === activeProfile.id);
    const next = profiles[(idx + 1) % profiles.length];
    await db.appMeta.put({ key: 'activeProfileId', value: next.id });
  };

  const navItems = [
    { href: '/', label: t(lang, 'tabs.khata'), icon: BookIcon },
    { href: '/vasooli', label: t(lang, 'tabs.vasooli'), icon: BellRupeeIcon },
    { href: '/stock', label: t(lang, 'tabs.stock'), icon: BoxIcon },
    { href: '/order', label: t(lang, 'tabs.order'), icon: BagOrderIcon },
    { href: '/hisaab', label: t(lang, 'tabs.hisaab'), icon: ChartIcon },
  ];

  const activeLangName =
    SUPPORTED_LANGS.find((l) => l.code === lang)?.nativeName ?? 'हिन्दी';

  const finishTour = () => {
    setTourHidden(true);
    dismissWelcomeTour(db);
  };

  return (
    <div className="min-h-[100dvh] bg-paper text-ink max-w-md mx-auto flex flex-col pb-48">
      <header className="bg-bahi-red text-paper px-4 pt-3 pb-0 sticky top-0 z-20 no-print safe-top shadow-md shadow-bahi-red/10">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0 flex-1">
            <button
              type="button"
              data-testid="shop-name-header"
              title={t(lang, 'debug.open_button')}
              onPointerDown={() => {
                shopPressTimer.current = setTimeout(() => {
                  setDebugOpen(true);
                }, 500);
              }}
              onPointerUp={() => {
                if (shopPressTimer.current) clearTimeout(shopPressTimer.current);
              }}
              onPointerLeave={() => {
                if (shopPressTimer.current) clearTimeout(shopPressTimer.current);
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                setDebugOpen(true);
              }}
              className="text-left block w-full"
            >
              <h1 className="text-[21px] font-bold truncate leading-tight">{shop.name}</h1>
            </button>
            <div className="flex items-center gap-2 text-xs mt-0.5 min-w-0 opacity-95">
              <span
                data-testid="sync-status"
                className="inline-flex items-center gap-1.5 min-w-0 whitespace-nowrap"
              >
                <span
                  aria-hidden="true"
                  className={`w-2 h-2 rounded-full ${
                    !shop.settings.cloudSyncConsent
                      ? 'bg-paper/80'
                      : isOffline || outboxCount > 0
                        ? 'bg-marigold'
                        : 'bg-emerald-300'
                  }`}
                />
                <span className="truncate">
                  {!shop.settings.cloudSyncConsent
                    ? t(lang, 'sync.local_only')
                    : outboxCount > 0
                      ? t(lang, 'sync.pending', { count: outboxCount })
                      : t(lang, 'sync.synced')}
                </span>
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {activeProfile && profiles.length > 1 && (
              <button
                type="button"
                data-testid="profile-switch-btn"
                onClick={handleToggleProfile}
                title={activeProfile.name}
                className="w-10 h-10 rounded-full bg-paper text-bahi-red text-base font-bold inline-flex items-center justify-center ring-2 ring-white/30"
                aria-label={`${t(lang, 'shell.switch_profile')}: ${activeProfile.name}`}
              >
                {activeProfile.name.trim().slice(0, 1).toUpperCase()}
              </button>
            )}
            <Link
              href="/settings"
              data-testid="header-lang-chip"
              title={activeLangName}
              aria-label={activeLangName}
              className="h-10 min-w-[40px] px-2.5 rounded-full bg-white/15 text-paper text-sm font-bold inline-flex items-center justify-center"
            >
              {LANG_SHORT[lang]}
            </Link>
            <Link
              href="/help"
              aria-label={t(lang, 'nav.help')}
              className="w-10 h-10 inline-flex items-center justify-center rounded-full bg-white/15 text-paper"
            >
              <HelpIcon />
            </Link>
            <Link
              href="/settings"
              aria-label={t(lang, 'nav.settings')}
              className="w-10 h-10 inline-flex items-center justify-center rounded-full bg-white/15 text-paper"
            >
              <SettingsIcon />
            </Link>
          </div>
        </div>
        <div className="stitch-divider mt-2.5 -mx-4 opacity-80" />
      </header>

      {isSampleShopId(shop.id) && (
        <div
          data-testid="sample-data-banner"
          className="mx-3 mt-3 rounded-2xl bg-marigold/15 border border-marigold/50 px-3.5 py-2.5 flex items-center gap-3 no-print"
        >
          <span className="flex-1 text-sm font-bold leading-snug">{t(lang, 'shell.sample_banner')}</span>
          <button
            type="button"
            data-testid="sample-start-own-btn"
            onClick={async () => {
              if (!window.confirm(t(lang, 'shell.sample_confirm'))) return;
              clearTourDismissedLocally();
              await clearAllDatabaseData(db);
              window.location.href = '/';
            }}
            className="shrink-0 min-h-[40px] px-3.5 rounded-xl bg-bahi-red text-paper text-sm font-bold"
          >
            {t(lang, 'shell.sample_start')}
          </button>
        </div>
      )}

      <main className="flex-1">{children}</main>

      <VoiceOverlays lang={lang} />

      {tourPending?.value === true && !tourHidden && !isTourDismissedLocally() && (
        <WelcomeTour lang={lang} onDone={finishTour} />
      )}

      {/* Fade so list content does not collide with the mic and tab bar */}
      <div
        aria-hidden="true"
        className="fixed bottom-0 left-1/2 -translate-x-1/2 w-full max-w-md h-36 bg-gradient-to-t from-paper via-paper/80 to-transparent pointer-events-none z-10 no-print"
      />

      {/* Persistent mic, docked over the centre of the tab bar */}
      <div className="fixed bottom-[calc(70px+env(safe-area-inset-bottom))] left-1/2 -translate-x-1/2 z-30 pointer-events-none no-print">
        <button
          type="button"
          data-testid="mic-button"
          aria-label={t(lang, 'mic.tap_to_speak')}
          onPointerDown={() => {
            micLongPressed.current = false;
            micPressTimer.current = setTimeout(() => {
              micLongPressed.current = true;
              startListening(true);
            }, 500);
          }}
          onPointerUp={() => {
            if (micPressTimer.current) clearTimeout(micPressTimer.current);
          }}
          onPointerLeave={() => {
            if (micPressTimer.current) clearTimeout(micPressTimer.current);
          }}
          onPointerCancel={() => {
            if (micPressTimer.current) clearTimeout(micPressTimer.current);
          }}
          onClick={() => {
            if (micLongPressed.current) return;
            if (isListening) {
              stopListening();
            } else {
              startListening(false);
            }
          }}
          className={`pointer-events-auto w-[76px] h-[76px] rounded-full text-paper flex flex-col items-center justify-center border-[5px] border-paper shadow-xl shadow-ink/30 transition-all active:scale-95 ${
            isListening ? 'bg-bahi-red mic-listening' : 'bg-ink'
          }`}
        >
          <MicIcon className="w-8 h-8" />
          <span className="text-[11px] font-bold mt-0.5 leading-none max-w-[70px] truncate">
            {isListening ? t(lang, 'replies.listening') : t(lang, 'mic.short')}
          </span>
        </button>
      </div>

      {/* Persistent 5-tab bottom bar */}
      <nav
        aria-label={t(lang, 'shell.modules')}
        className="fixed bottom-0 left-1/2 -translate-x-1/2 w-full max-w-md bg-white/95 backdrop-blur border-t border-rule z-20 no-print safe-bottom shadow-[0_-6px_20px_rgba(27,35,64,0.06)]"
      >
        <ul className="grid grid-cols-5">
          {navItems.map((item) => {
            const isActive =
              item.href === '/'
                ? pathname === '/'
                : pathname.startsWith(item.href);
            const Icon = item.icon;
            return (
              <li key={item.href}>
                <Link
                  href={item.href}
                  aria-current={isActive ? 'page' : undefined}
                  className={`min-h-[60px] flex flex-col items-center justify-center gap-0.5 text-[13px] ${
                    isActive ? 'text-bahi-red font-bold' : 'text-ink/70'
                  }`}
                >
                  <span
                    className={`px-3.5 py-1 rounded-full transition-colors ${
                      isActive ? 'bg-bahi-red/10' : ''
                    }`}
                  >
                    <Icon className="w-5 h-5" />
                  </span>
                  <span>{item.label}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </div>
  );
}
