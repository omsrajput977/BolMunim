'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useLiveQuery } from 'dexie-react-hooks';
import { getDb } from '@/db/schema';
import type { Lang, Shop } from '@/db/types';
import { seedDatabase } from '@/data/seed';
import { SUPPORTED_LANGS, isLanguageLoaded, loadAllLanguages, loadLanguage, t } from '@/i18n';
import { isValidVaultKey, restoreErrorKey, restoreFromVault } from '@/db/sync';
import { ulid } from 'ulid';
import { VoiceProvider, useVoice } from './VoiceContext';
import { VoiceOverlays } from './VoiceOverlays';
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
  const [shopName, setShopName] = useState('Sai Kirana Store');
  const [ownerName, setOwnerName] = useState('Suresh');
  const [withDemo, setWithDemo] = useState(true);
  const [seeding, setSeeding] = useState(false);
  const [restoreCode, setRestoreCode] = useState('');
  const [restoring, setRestoring] = useState(false);
  const [restoreMsg, setRestoreMsg] = useState<string | null>(null);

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

  const handleOnboardingSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSeeding(true);
    try {
      if (withDemo) {
        await seedDatabase(db, new Date(), { language: onboardingLang });
      } else {
        const now = new Date().toISOString();
        const ownerId = ulid();
        const shopId = ulid();
        const slug =
          shopName
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/(^-|-$)/g, '') || 'my-kirana';
        const newShop: Shop = {
          id: shopId,
          name: shopName.trim() || 'My Kirana Store',
          ownerName: ownerName.trim() || 'Owner',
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
            name: ownerName.trim() || 'Owner',
            role: 'owner',
            updatedAt: now,
          });
          await db.appMeta.bulkPut([
            { key: 'onboardingDone', value: true },
            { key: 'activeProfileId', value: ownerId },
          ]);
        });
      }
    } finally {
      setSeeding(false);
    }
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
      <div className="min-h-screen flex items-center justify-center bg-paper text-ink p-6">
        <p className="text-lg font-medium">{t('hi', 'common.loading')}</p>
      </div>
    );
  }

  if (!shop) {
    return (
      <main className="min-h-screen bg-paper text-ink max-w-md mx-auto flex flex-col">
        <header className="bg-bahi-red text-paper px-4 py-5">
          <h1 className="text-[28px] font-bold leading-tight">
            {t(onboardingLang, 'onboarding.welcome')}
          </h1>
          <p className="text-base opacity-95 mt-1">{t(onboardingLang, 'tagline')}</p>
        </header>

        <form onSubmit={handleOnboardingSubmit} className="p-4 space-y-5 flex-1">
          <div>
            <p className="text-base font-bold mb-2">
              {t(onboardingLang, 'onboarding.choose_lang')}
            </p>
            <div className="grid grid-cols-2 gap-2.5">
              {SUPPORTED_LANGS.map((item) => (
                <button
                  key={item.code}
                  type="button"
                  data-testid={`onboarding-lang-${item.code}`}
                  onClick={() => loadLanguage(item.code).then(() => setOnboardingLang(item.code))}
                  className={`min-h-[56px] px-3 rounded-bahi border-2 text-left font-bold transition-colors ${
                    onboardingLang === item.code
                      ? 'border-ink bg-ink text-paper'
                      : 'border-rule bg-paper text-ink'
                  }`}
                >
                  {item.nativeName}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-3">
            <label className="block">
              <span className="block text-base font-bold mb-1">
                {t(onboardingLang, 'onboarding.shop_name')}
              </span>
              <input
                type="text"
                value={shopName}
                onChange={(e) => setShopName(e.target.value)}
                className="w-full min-h-[56px] px-3 rounded-bahi border border-rule bg-white text-ink text-lg"
              />
            </label>
            <label className="block">
              <span className="block text-base font-bold mb-1">
                {t(onboardingLang, 'onboarding.owner_name')}
              </span>
              <input
                type="text"
                value={ownerName}
                onChange={(e) => setOwnerName(e.target.value)}
                className="w-full min-h-[56px] px-3 rounded-bahi border border-rule bg-white text-ink text-lg"
              />
            </label>
          </div>

          <label className="flex items-start gap-3 p-3.5 rounded-bahi border border-rule bg-white cursor-pointer">
            <input
              type="checkbox"
              data-testid="onboarding-demo-checkbox"
              checked={withDemo}
              onChange={(e) => setWithDemo(e.target.checked)}
              className="mt-1 w-6 h-6 accent-bahi-red shrink-0"
            />
            <div>
              <div className="font-bold text-base">
                {t(onboardingLang, 'onboarding.demo_toggle')}
              </div>
              <div className="text-sm text-ink/80">
                {t(onboardingLang, 'onboarding.demo_desc')}
              </div>
            </div>
          </label>

          <button
            type="submit"
            data-testid="onboarding-start-btn"
            disabled={seeding}
            className="w-full min-h-[64px] rounded-bahi bg-ink text-paper text-xl font-bold disabled:opacity-60"
          >
            {seeding
              ? t(onboardingLang, 'common.loading')
              : t(onboardingLang, 'onboarding.start_button')}
          </button>
        </form>

        <section className="px-4 pb-6 pt-3 border-t border-rule space-y-2.5">
          <label className="block">
            <span className="block text-sm font-bold mb-1">
              {t(onboardingLang, 'sync.restore_label')}
            </span>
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
              className="w-full min-h-[48px] px-3 rounded-bahi border border-rule bg-white text-ink text-sm"
            />
          </label>
          <button
            type="button"
            data-testid="onboarding-restore-btn"
            disabled={restoring || seeding || restoreCode.trim().length === 0}
            onClick={handleOnboardingRestore}
            className="w-full min-h-[48px] rounded-bahi border-2 border-ink text-ink font-bold disabled:opacity-50"
          >
            {restoring
              ? t(onboardingLang, 'common.loading')
              : t(onboardingLang, 'sync.restore_button')}
          </button>
          {restoreMsg && (
            <p className="text-sm text-bahi-red" role="status">
              {restoreMsg}
            </p>
          )}
        </section>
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

  return (
    <div className="min-h-screen bg-paper text-ink max-w-md mx-auto flex flex-col pb-36">
      <header className="bg-bahi-red text-paper px-4 py-3 sticky top-0 z-20 no-print">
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
              <h1 className="text-[22px] font-bold truncate leading-tight">
                {shop.name}
              </h1>
            </button>
            <div className="flex items-center gap-2 text-xs mt-0.5 min-w-0">
              <span
                data-testid="sync-status"
                className="inline-flex items-center gap-1 min-w-0 whitespace-nowrap"
              >
                <span
                  aria-hidden="true"
                  className={`w-2.5 h-2.5 rounded-full ${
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
            {activeProfile && (
              <button
                type="button"
                data-testid="profile-switch-btn"
                onClick={handleToggleProfile}
                className="min-h-[40px] px-2.5 rounded-bahi bg-white/15 text-paper text-sm font-bold"
                aria-label={t(lang, 'shell.switch_profile')}
              >
                {activeProfile.name}
              </button>
            )}
            <Link
              href="/settings"
              className="min-h-[40px] px-2.5 rounded-bahi bg-white/15 text-paper text-sm font-bold inline-flex items-center"
            >
              {activeLangName}
            </Link>
            <Link
              href="/help"
              aria-label={t(lang, 'nav.help')}
              className="min-w-[40px] min-h-[40px] inline-flex items-center justify-center rounded-bahi bg-white/15 text-paper"
            >
              <HelpIcon />
            </Link>
            <Link
              href="/settings"
              aria-label={t(lang, 'nav.settings')}
              className="min-w-[40px] min-h-[40px] inline-flex items-center justify-center rounded-bahi bg-white/15 text-paper"
            >
              <SettingsIcon />
            </Link>
          </div>
        </div>
        <div className="stitch-divider mt-2 -mx-4 opacity-80" />
      </header>

      <main className="flex-1">{children}</main>

      <VoiceOverlays lang={lang} />

      {/* Persistent 96px ink mic circle above bottom bar */}
      <div className="fixed bottom-[72px] left-1/2 -translate-x-1/2 z-30 pointer-events-none no-print">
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
          className={`pointer-events-auto w-24 h-24 rounded-full bg-ink text-paper flex flex-col items-center justify-center border-4 border-paper transition-transform active:scale-95 ${
            isListening
              ? 'ring-4 ring-marigold'
              : 'ring-2 ring-marigold/80'
          }`}
        >
          <MicIcon className="w-8 h-8" />
          <span className="text-xs font-bold mt-0.5">
            {isListening ? t(lang, 'replies.listening') : t(lang, 'tabs.khata')}
          </span>
        </button>
      </div>

      {/* Persistent 5-tab bottom bar */}
      <nav
        aria-label={t(lang, 'shell.modules')}
        className="fixed bottom-0 left-1/2 -translate-x-1/2 w-full max-w-md bg-paper border-t-2 border-rule z-20 no-print"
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
                  className={`min-h-[64px] flex flex-col items-center justify-center gap-0.5 text-sm ${
                    isActive
                      ? 'text-bahi-red font-bold border-t-2 border-bahi-red -mt-[2px]'
                      : 'text-ink/80'
                  }`}
                >
                  <Icon className="w-5 h-5" />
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
