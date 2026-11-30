'use client';

import React, { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { ulid } from 'ulid';
import { getDb } from '@/db/schema';
import { putWithOutbox } from '@/db/outbox';
import { clearAllDatabaseData, seedDatabase } from '@/data/seed';
import type { Lang } from '@/db/types';
import { SUPPORTED_LANGS, t } from '@/i18n';
import { useVoice } from '@/ui/VoiceContext';
import { istDateString } from '@/domain/briefing';
import {
  disableCloudSync,
  enableCloudSync,
  getVaultKey,
  isValidVaultKey,
  restoreErrorKey,
  restoreFromVault,
  runSyncCycle,
} from '@/db/sync';

export default function SettingsPage() {
  const db = getDb();
  const { setDebugOpen, speakText } = useVoice();

  const shops = useLiveQuery(() => db.shops.toArray(), [], []);
  const profiles = useLiveQuery(() => db.profiles.toArray(), [], []);
  const voiceLogs = useLiveQuery(
    () => db.voiceLogs.orderBy('at').reverse().limit(20).toArray(),
    [],
    []
  );

  const shop = shops[0];
  const lang: Lang = shop?.language ?? 'hi';

  const [health, setHealth] = useState<{
    llm: boolean;
    sttFile: boolean;
    tts?: boolean;
    supabase: boolean;
    llmProvider: string | null;
    sttFileProvider: string | null;
    ttsProvider?: string | null;
  }>({
    llm: false,
    sttFile: false,
    tts: false,
    supabase: false,
    llmProvider: null,
    sttFileProvider: null,
    ttsProvider: null,
  });
  const [newHelperName, setNewHelperName] = useState('');
  const [dangerAction, setDangerAction] = useState<'delete' | 'demo' | null>(null);
  const [dangerConfirm, setDangerConfirm] = useState('');
  const activeProfileMeta = useLiveQuery(() => db.appMeta.get('activeProfileId'), [], undefined);
  const [backupCode, setBackupCode] = useState<string | null>(null);
  const [showCode, setShowCode] = useState(false);
  const [restoreInput, setRestoreInput] = useState('');
  const [restoreMsg, setRestoreMsg] = useState<string | null>(null);
  const [syncBusy, setSyncBusy] = useState(false);

  useEffect(() => {
    fetch('/api/health')
      .then((r) => r.json())
      .then((json) => {
        if (json?.ok && json.data) setHealth(json.data);
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    getVaultKey(db).then(setBackupCode).catch(() => undefined);
  }, [db, shops]);

  if (!shop) return null;

  const activeProfile = profiles.find((p) => p.id === activeProfileMeta?.value) ?? profiles[0];
  const isHelper = activeProfile?.role === 'helper';

  const handleToggleCloudSync = async (on: boolean) => {
    setSyncBusy(true);
    try {
      if (on) {
        setBackupCode(await enableCloudSync(db));
        await runSyncCycle(db);
      } else {
        await disableCloudSync(db);
        setShowCode(false);
      }
    } finally {
      setSyncBusy(false);
    }
  };

  const handleRestore = async () => {
    const code = restoreInput.trim();
    if (!isValidVaultKey(code)) {
      setRestoreMsg(t(lang, 'sync.restore_invalid'));
      return;
    }
    setSyncBusy(true);
    try {
      const { key, pulled } = await restoreFromVault(db, code);
      setBackupCode(key);
      setRestoreMsg(t(lang, 'sync.restore_done', { count: pulled }));
      setRestoreInput('');
    } catch (err) {
      setRestoreMsg(t(lang, restoreErrorKey(err)));
    } finally {
      setSyncBusy(false);
    }
  };

  const updateShop = async (patch: Partial<typeof shop>) => {
    await putWithOutbox(db, 'shops', {
      ...shop,
      ...patch,
      updatedAt: new Date().toISOString(),
    });
  };

  const updateSettings = async (patch: Partial<typeof shop.settings>) => {
    await updateShop({
      settings: {
        ...shop.settings,
        ...patch,
      },
    });
  };

  const handleExportJson = async () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      shops: await db.shops.toArray(),
      customers: await db.customers.toArray(),
      items: await db.items.toArray(),
      ledgerEntries: await db.ledgerEntries.toArray(),
      stockMovements: await db.stockMovements.toArray(),
      customerOrders: await db.customerOrders.toArray(),
      suppliers: await db.suppliers.toArray(),
      supplierOrders: await db.supplierOrders.toArray(),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `bolmunim-export-${istDateString(new Date())}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportCsv = async () => {
    const entries = await db.ledgerEntries.toArray();
    const header = 'id,groupId,type,amountPaise,mode,customerId,category,at,enteredBy,reversedBy\n';
    const rows = entries
      .map((e) =>
        [
          e.id,
          e.groupId,
          e.type,
          e.amountPaise,
          e.mode ?? '',
          e.customerId ?? '',
          e.category ?? '',
          e.at,
          e.enteredBy,
          e.reversedBy ?? '',
        ].join(',')
      )
      .join('\n');
    const blob = new Blob([header + rows], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `bolmunim-ledger-${istDateString(new Date())}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleAddHelper = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = newHelperName.trim();
    if (!name) return;
    const now = new Date().toISOString();
    const helperId = ulid();
    await putWithOutbox(db, 'helpers', {
      id: helperId,
      name,
      active: true,
      updatedAt: now,
    });
    await putWithOutbox(db, 'profiles', {
      id: ulid(),
      name,
      role: 'helper',
      updatedAt: now,
    });
    setNewHelperName('');
  };

  return (
    <div className="p-4 space-y-6">
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-[28px] font-bold">{t(lang, 'nav.settings')}</h2>
          {!health.llm && (
            <span className="px-2.5 py-1 rounded-bahi bg-amber-50 border border-warn/40 text-warn text-xs font-bold">
              {t(lang, 'common.basic_mode')}
            </span>
          )}
        </div>
        <div className="flex flex-wrap gap-1.5 text-xs" data-testid="settings-health-status">
          <span
            className={`px-2 py-0.5 rounded-bahi border font-bold ${
              health.llm
                ? 'bg-emerald-50 border-ok/40 text-ok'
                : 'bg-amber-50 border-warn/40 text-warn'
            }`}
          >
            {t(lang, 'settings.service_ai', {
              status: health.llm
                ? health.llmProvider || t(lang, 'settings.status_on')
                : t(lang, 'common.basic_mode'),
            })}
          </span>
          <span
            className={`px-2 py-0.5 rounded-bahi border font-bold ${
              health.sttFile
                ? 'bg-emerald-50 border-ok/40 text-ok'
                : 'bg-white border-rule text-ink/75'
            }`}
          >
            {t(lang, 'settings.service_audio', {
              status: health.sttFile
                ? health.sttFileProvider || t(lang, 'settings.status_on')
                : t(lang, 'settings.status_off'),
            })}
          </span>
          <span
            className={`px-2 py-0.5 rounded-bahi border font-bold ${
              health.tts
                ? 'bg-emerald-50 border-ok/40 text-ok'
                : 'bg-white border-rule text-ink/75'
            }`}
          >
            {t(lang, 'settings.service_tts', {
              status: health.tts
                ? health.ttsProvider || t(lang, 'settings.status_on')
                : 'browser',
            })}
          </span>
          <span
            className={`px-2 py-0.5 rounded-bahi border font-bold ${
              health.supabase
                ? 'bg-emerald-50 border-ok/40 text-ok'
                : 'bg-amber-50 border-warn/40 text-warn'
            }`}
          >
            {t(lang, 'settings.service_cloud', {
              status: health.supabase ? t(lang, 'settings.status_on') : t(lang, 'settings.status_demo'),
            })}
          </span>
        </div>
      </div>

      <section className="space-y-2">
        <h3 className="text-[22px] font-bold">{t(lang, 'onboarding.choose_lang')}</h3>
        <div className="grid grid-cols-2 gap-2">
          {SUPPORTED_LANGS.map((l) => (
            <button
              key={l.code}
              type="button"
              onClick={() => updateShop({ language: l.code })}
              className={`min-h-[56px] px-3 rounded-bahi border-2 font-bold text-left ${
                shop.language === l.code
                  ? 'border-ink bg-ink text-paper'
                  : 'border-rule bg-white text-ink'
              }`}
            >
              {l.nativeName}
            </button>
          ))}
        </div>
      </section>

      <section className="p-4 rounded-bahi border border-rule bg-white space-y-4">
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="font-bold">
              {t(lang, 'settings.voice_speed', { rate: shop.settings.voiceRate.toFixed(1) })}
            </span>
            <button
              type="button"
              data-testid="settings-tts-test"
              onClick={() => speakText(t(lang, 'settings.tts_test_sample'), lang)}
              className="min-h-[36px] px-3 rounded-bahi border border-ink text-xs font-bold bg-paper text-ink"
            >
              {t(lang, 'settings.tts_test')}
            </button>
          </div>
          <input
            type="range"
            min="0.6"
            max="1.3"
            step="0.1"
            value={shop.settings.voiceRate}
            onChange={(e) => updateSettings({ voiceRate: Number(e.target.value) })}
            className="w-full"
          />
        </div>

        <div className="space-y-2 pt-2 border-t border-rule" data-testid="voice-stt-engine-section">
          <div className="font-bold">{t(lang, 'settings.voice_stt_label')}</div>
          <div className="grid grid-cols-3 gap-2">
            {(
              [
                { id: 'auto', label: t(lang, 'settings.stt_auto') },
                { id: 'cloud', label: t(lang, 'settings.stt_cloud') },
                { id: 'browser', label: t(lang, 'settings.stt_browser') },
              ] as const
            ).map((opt) => {
              const rawEngine = shop.settings.voiceSttEngine ?? 'auto';
              const currentEngine =
                rawEngine === 'sarvam' || rawEngine === 'wisprflow' ? 'cloud' : rawEngine;
              return (
                <button
                  key={opt.id}
                  type="button"
                  data-testid={`stt-engine-${opt.id}`}
                  onClick={() => updateSettings({ voiceSttEngine: opt.id })}
                  className={`min-h-[44px] px-2 rounded-bahi border font-bold text-xs ${
                    currentEngine === opt.id
                      ? 'border-ink bg-ink text-paper'
                      : 'border-rule bg-paper text-ink'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
          {(() => {
            const rawEngine = shop.settings.voiceSttEngine ?? 'auto';
            const isCloudSelected =
              rawEngine === 'cloud' || rawEngine === 'sarvam' || rawEngine === 'wisprflow';
            return (
              isCloudSelected &&
              !health.sttFile && (
                <p className="text-xs text-warn" data-testid="cloud-stt-missing-note">
                  {t(lang, 'settings.stt_cloud_missing')}
                </p>
              )
            );
          })()}
        </div>

        <label className="flex items-center justify-between gap-3 cursor-pointer">
          <div>
            <div className="font-bold">{t(lang, 'settings.fast_mode')}</div>
            <div className="text-sm text-ink/75">
              {t(lang, 'settings.fast_mode_help')}
            </div>
          </div>
          <input
            type="checkbox"
            checked={shop.settings.fastMode}
            onChange={(e) => updateSettings({ fastMode: e.target.checked })}
            className="w-6 h-6 accent-bahi-red"
          />
        </label>

        <label className="flex items-center justify-between gap-3 cursor-pointer">
          <div>
            <div className="font-bold">{t(lang, 'settings.native_digits')}</div>
            <div className="text-sm text-ink/75">{t(lang, 'settings.native_digits_help')}</div>
          </div>
          <input
            type="checkbox"
            checked={Boolean(shop.settings.nativeDigits)}
            onChange={(e) => updateSettings({ nativeDigits: e.target.checked })}
            className="w-6 h-6 accent-bahi-red"
          />
        </label>

        <div className="pt-2 border-t border-rule space-y-3" data-testid="cloud-backup-section">
          <label className="flex items-center justify-between gap-3 cursor-pointer">
            <div>
              <div className="font-bold">{t(lang, 'sync.title')}</div>
              <div className="text-sm text-ink/75">{t(lang, 'sync.consent_body')}</div>
            </div>
            <input
              type="checkbox"
              data-testid="cloud-sync-toggle"
              checked={Boolean(shop.settings.cloudSyncConsent)}
              disabled={syncBusy}
              onChange={(e) => handleToggleCloudSync(e.target.checked)}
              className="w-6 h-6 accent-bahi-red shrink-0"
            />
          </label>

          {shop.settings.cloudSyncConsent && backupCode && (
            <div className="rounded-bahi border border-rule bg-white p-3 space-y-2">
              <div className="font-bold">{t(lang, 'sync.backup_code')}</div>
              <p className="text-sm text-ink/75">{t(lang, 'sync.backup_code_help')}</p>
              {showCode ? (
                <code
                  data-testid="backup-code"
                  className="block break-all rounded-bahi bg-paper border border-rule p-2 text-sm"
                >
                  {backupCode}
                </code>
              ) : (
                <button
                  type="button"
                  onClick={() => setShowCode(true)}
                  className="min-h-[48px] px-3 rounded-bahi border border-ink font-bold"
                >
                  {t(lang, 'sync.show_code')}
                </button>
              )}
              {!health.supabase && (
                <p className="text-sm text-warn">{t(lang, 'sync.server_note')}</p>
              )}
            </div>
          )}

          <div className="space-y-2">
            <label className="block">
              <span className="block text-sm font-bold mb-1">{t(lang, 'sync.restore_label')}</span>
              <input
                type="text"
                value={restoreInput}
                autoComplete="off"
                spellCheck={false}
                onChange={(e) => {
                  setRestoreInput(e.target.value);
                  setRestoreMsg(null);
                }}
                className="w-full min-h-[48px] px-3 rounded-bahi border border-rule bg-white"
              />
            </label>
            <button
              type="button"
              disabled={syncBusy || restoreInput.trim().length === 0}
              onClick={handleRestore}
              className="min-h-[48px] px-3 rounded-bahi bg-ink text-paper font-bold disabled:opacity-50"
            >
              {t(lang, 'sync.restore_button')}
            </button>
            {restoreMsg && (
              <p className="text-sm" role="status">
                {restoreMsg}
              </p>
            )}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2.5 pt-2 border-t border-rule">
          <label className="block">
            <span className="text-xs font-bold">{t(lang, 'settings.overdue_days')}</span>
            <input
              type="number"
              value={shop.settings.overdueAfterDays}
              onChange={(e) =>
                updateSettings({ overdueAfterDays: Math.max(1, Number(e.target.value) || 7) })
              }
              className="w-full min-h-[44px] px-2 mt-1 rounded-bahi border border-rule"
            />
          </label>
          <label className="block">
            <span className="text-xs font-bold">{t(lang, 'settings.high_amount')}</span>
            <input
              type="number"
              value={Math.round(shop.settings.highAmountThresholdPaise / 100)}
              onChange={(e) =>
                updateSettings({
                  highAmountThresholdPaise: Math.max(10000, (Number(e.target.value) || 10000) * 100),
                })
              }
              className="w-full min-h-[44px] px-2 mt-1 rounded-bahi border border-rule"
            />
          </label>
          <label className="block">
            <span className="text-xs font-bold">{t(lang, 'settings.max_reminders')}</span>
            <input
              type="number"
              value={shop.settings.maxRemindersPerWeek}
              onChange={(e) =>
                updateSettings({ maxRemindersPerWeek: Math.max(1, Number(e.target.value) || 1) })
              }
              className="w-full min-h-[44px] px-2 mt-1 rounded-bahi border border-rule"
            />
          </label>
          <label className="block">
            <span className="text-xs font-bold">{t(lang, 'settings.target_margin')}</span>
            <input
              type="number"
              value={shop.settings.targetMarginPct}
              onChange={(e) =>
                updateSettings({ targetMarginPct: Math.max(1, Number(e.target.value) || 15) })
              }
              className="w-full min-h-[44px] px-2 mt-1 rounded-bahi border border-rule"
            />
          </label>
        </div>
      </section>

      <section className="p-4 rounded-bahi border border-rule bg-white space-y-3">
        <h3 className="text-[22px] font-bold">{t(lang, 'settings.shop_details')}</h3>
        <label className="block">
          <span className="text-sm font-bold">{t(lang, 'onboarding.shop_name')}</span>
          <input
            type="text"
            value={shop.name}
            onChange={(e) => updateShop({ name: e.target.value })}
            className="w-full min-h-[48px] px-3 mt-1 rounded-bahi border border-rule"
          />
        </label>
        <label className="block">
          <span className="text-sm font-bold">UPI ID</span>
          <input
            type="text"
            value={shop.upiId ?? ''}
            onChange={(e) => updateShop({ upiId: e.target.value })}
            className="w-full min-h-[48px] px-3 mt-1 rounded-bahi border border-rule"
          />
        </label>
        <label className="block">
          <span className="text-sm font-bold">{t(lang, 'settings.gstin')}</span>
          <input
            type="text"
            value={shop.gstin ?? ''}
            onChange={(e) => updateShop({ gstin: e.target.value })}
            className="w-full min-h-[48px] px-3 mt-1 rounded-bahi border border-rule"
          />
        </label>
      </section>

      <section className="p-4 rounded-bahi border border-rule bg-white space-y-3">
        <h3 className="text-[22px] font-bold">{t(lang, 'settings.profiles', { count: profiles.length })}</h3>
        <ul className="space-y-1 text-base">
          {profiles.map((p) => (
            <li key={p.id}>
              {p.name} ({t(lang, `common.${p.role}`)})
            </li>
          ))}
        </ul>
        <form onSubmit={handleAddHelper} className="flex gap-2">
          <input
            type="text"
            value={newHelperName}
            onChange={(e) => setNewHelperName(e.target.value)}
            placeholder={t(lang, 'settings.helper_name')}
            className="flex-1 min-h-[48px] px-3 rounded-bahi border border-rule"
          />
          <button
            type="submit"
            className="min-h-[48px] px-4 rounded-bahi bg-ink text-paper font-bold"
          >
            {t(lang, 'hisaab.add')}
          </button>
        </form>
      </section>

      <section className="p-4 rounded-bahi border border-rule bg-white space-y-2">
        <h3 className="text-[22px] font-bold">{t(lang, 'settings.typing_box_title')}</h3>
        <button
          type="button"
          data-testid="settings-open-debug"
          onClick={() => setDebugOpen(true)}
          className="w-full min-h-[56px] rounded-bahi bg-ink text-paper font-bold"
        >
          {t(lang, 'debug.open_button')}
        </button>
      </section>

      <section className="p-4 rounded-bahi border border-rule bg-white space-y-3" data-testid="my-data-section">
        <h3 className="text-[22px] font-bold">{t(lang, 'settings.my_data')}</h3>
        {isHelper ? (
          <p className="text-sm text-warn font-bold">{t(lang, 'settings.owner_only_data')}</p>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={handleExportJson}
                className="min-h-[52px] rounded-bahi border-2 border-ink font-bold"
              >
                {t(lang, 'settings.export_json')}
              </button>
              <button
                type="button"
                onClick={handleExportCsv}
                className="min-h-[52px] rounded-bahi border-2 border-ink font-bold"
              >
                {t(lang, 'settings.export_csv')}
              </button>
            </div>

            {/* Wiping or replacing the books needs a deliberate second step:
                the owner types (or dictates) the shop name, then taps. */}
            {!dangerAction ? (
              <div className="grid grid-cols-1 gap-2.5">
                <button
                  type="button"
                  onClick={() => setDangerAction('demo')}
                  className="w-full min-h-[52px] rounded-bahi border border-rule font-bold"
                >
                  {t(lang, 'settings.load_demo')}
                </button>
                <button
                  type="button"
                  data-testid="delete-all-btn"
                  onClick={() => setDangerAction('delete')}
                  className="w-full min-h-[56px] rounded-bahi border-2 border-bad text-bad font-bold"
                >
                  {t(lang, 'settings.delete_all')}
                </button>
              </div>
            ) : (
              <form
                className="space-y-2 p-3 rounded-bahi border-2 border-bad bg-red-50/40"
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (dangerConfirm.trim().toLowerCase() !== shop.name.trim().toLowerCase()) return;
                  if (dangerAction === 'delete') await clearAllDatabaseData(db);
                  else await seedDatabase(db, new Date(), { language: shop.language });
                  setDangerAction(null);
                  setDangerConfirm('');
                }}
              >
                <p className="text-sm font-bold text-bad">
                  {t(lang, dangerAction === 'delete' ? 'settings.delete_warning' : 'settings.demo_warning')}
                </p>
                {shop.settings.cloudSyncConsent && dangerAction === 'delete' && (
                  <p className="text-sm">{t(lang, 'settings.delete_backup_note')}</p>
                )}
                <label className="block">
                  <span className="block text-sm font-bold mb-1">
                    {t(lang, 'settings.type_shop_name', { name: shop.name })}
                  </span>
                  <input
                    type="text"
                    data-testid="danger-confirm-input"
                    value={dangerConfirm}
                    autoComplete="off"
                    onChange={(e) => setDangerConfirm(e.target.value)}
                    className="w-full min-h-[48px] px-3 rounded-bahi border border-bad bg-white"
                  />
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setDangerAction(null);
                      setDangerConfirm('');
                    }}
                    className="min-h-[52px] rounded-bahi border border-rule font-bold bg-white"
                  >
                    {t(lang, 'common.cancel')}
                  </button>
                  <button
                    type="submit"
                    data-testid="danger-confirm-btn"
                    disabled={dangerConfirm.trim().toLowerCase() !== shop.name.trim().toLowerCase()}
                    className="min-h-[52px] rounded-bahi bg-bad text-paper font-bold disabled:opacity-40"
                  >
                    {t(lang, dangerAction === 'delete' ? 'settings.delete_confirm' : 'settings.demo_confirm')}
                  </button>
                </div>
              </form>
            )}
          </>
        )}
      </section>

      <section className="space-y-2">
        <h3 className="text-[22px] font-bold">{t(lang, 'settings.voice_log', { count: voiceLogs.length })}</h3>
        <div className="divide-y divide-rule border-t border-rule">
          {voiceLogs.map((log) => (
            <div key={log.id} className="py-2 text-sm">
              <div className="font-bold">&ldquo;{log.transcript}&rdquo;</div>
              <div className="text-ink/75">
                {t(lang, `settings.log_outcome.${log.outcome}`)} ·{' '}
                {t(lang, 'settings.confidence', { pct: Math.round((log.confidence || 0) * 100) })}
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
