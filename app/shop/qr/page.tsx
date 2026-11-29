'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useLiveQuery } from 'dexie-react-hooks';
import { getDb } from '@/db/schema';
import { getPublicOrderPath } from '@/db/sync';
import type { Lang } from '@/db/types';
import { t } from '@/i18n';

export default function ShopQrPosterPage() {
  const db = getDb();
  const shops = useLiveQuery(() => db.shops.toArray(), [], []);
  const shop = shops[0];
  const slug = shop?.slug ?? 'sai-kirana';
  const shopName = shop?.name ?? 'Sai Kirana Store';
  const lang: Lang = shop?.language ?? 'hi';

  const [qrSvg, setQrSvg] = useState<string>('');
  const [orderUrl, setOrderUrl] = useState<string>(`/order/${slug}`);

  useEffect(() => {
    if (!shop) return;
    let fullUrl = '';
    getPublicOrderPath(db, slug)
      .then((path) => {
        fullUrl = `${window.location.origin}${path}`;
        setOrderUrl(fullUrl);
        // Lazy-load qrcode library per Section 10.4
        return import('qrcode');
      })
      .then((QRCode) =>
        QRCode.toString(fullUrl, {
          type: 'svg',
          margin: 2,
          color: { dark: '#1B2340', light: '#FAFBF7' },
        })
      )
      .then((svg) => setQrSvg(svg))
      .catch(() => undefined);
  }, [db, shop, slug]);

  return (
    <main className="min-h-screen bg-paper text-ink max-w-md mx-auto p-4 space-y-5">
      <div className="flex items-center justify-between no-print">
        <Link href="/order" className="text-bahi-red font-bold underline">
          ← {t(lang, 'common.back')}
        </Link>
        <button
          type="button"
          onClick={() => window.print()}
          className="min-h-[44px] px-4 rounded-bahi bg-ink text-paper font-bold"
        >
          {t(lang, 'qr.print')}
        </button>
      </div>

      <section className="border-4 border-bahi-red rounded-bahi bg-white p-6 text-center space-y-4">
        <div className="bg-bahi-red text-paper py-3 px-4 rounded-bahi">
          <h1 className="text-[28px] font-bold">{shopName}</h1>
        </div>
        <p className="text-[22px] font-bold text-ink">{t(lang, 'qr.headline')}</p>
        {qrSvg ? (
          <div
            data-testid="qr-poster-svg"
            className="w-56 h-56 mx-auto"
            dangerouslySetInnerHTML={{ __html: qrSvg }}
          />
        ) : (
          <div className="w-56 h-56 mx-auto border border-rule flex items-center justify-center">
            {t(lang, 'common.loading')}
          </div>
        )}
        <p className="text-sm text-ink/75 break-all">{orderUrl}</p>
      </section>
    </main>
  );
}
