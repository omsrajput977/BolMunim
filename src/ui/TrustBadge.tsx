import React from 'react';
import type { Lang } from '@/db/types';
import type { TrustTier } from '@/domain/ledger';
import { t } from '@/i18n';
import { AlertIcon, CheckCircleIcon, ClockIcon } from './Icons';

interface TrustBadgeProps {
  tier: TrustTier;
  lang: Lang;
  score?: number;
}

export function TrustBadge({ tier, lang, score }: TrustBadgeProps) {
  const styles: Record<TrustTier, string> = {
    green: 'bg-emerald-50 text-ok border-ok/30',
    amber: 'bg-amber-50 text-warn border-warn/30',
    red: 'bg-red-50 text-bad border-bad/30',
    new: 'bg-slate-100 text-ink border-rule',
  };

  const label = t(lang, `trust.${tier}`);

  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-bahi border text-sm font-medium ${styles[tier]}`}
      aria-label={`${label}${score !== undefined && tier !== 'new' ? ` (${score})` : ''}`}
    >
      {tier === 'green' && <CheckCircleIcon className="w-4 h-4 shrink-0" />}
      {tier === 'amber' && <ClockIcon className="w-4 h-4 shrink-0" />}
      {tier === 'red' && <AlertIcon className="w-4 h-4 shrink-0" />}
      <span>{label}</span>
    </span>
  );
}
