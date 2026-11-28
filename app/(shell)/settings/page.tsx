'use client';

import React from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { getDb } from '@/db/schema';
import { t } from '@/i18n';

export default function SettingsPage() {
  const db = getDb();
  const shops = useLiveQuery(() => db.shops.toArray(), [], []);
  const lang = shops[0]?.language ?? 'hi';
  return (
    <div className="p-4">
      <h2 className="text-[28px] font-bold">{t(lang, 'nav.settings')}</h2>
      <p className="mt-2 text-ink/80">{t(lang, 'common.basic_mode')}</p>
    </div>
  );
}
