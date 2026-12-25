import { ArrowUpRight } from 'lucide-react';
import { publicUrl } from '@/src/lib/input-validation';

export const panel = 'rounded-2xl border border-zinc-800 bg-zinc-900/50 p-4 sm:p-6';
export const button = 'inline-flex items-center justify-center rounded-lg border border-zinc-700 px-3 py-2 text-sm font-semibold text-white hover:border-orange-400 disabled:opacity-50';
export const field = 'w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2.5 text-sm text-white';

export function money(price: number | null | undefined, currency: string | null | undefined) {
  if (price == null || !currency) return 'Unavailable';
  return new Intl.NumberFormat('en', { style: 'currency', currency, maximumFractionDigits: 4 }).format(price);
}

export function shortDate(value: string) {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toLocaleDateString('en', { dateStyle: 'medium', timeZone: 'UTC' }) : 'Date unavailable';
}

export function ProductSource({ url, children }: { url: string; children: React.ReactNode }) {
  const href = publicUrl(url);
  return href
    ? <a href={href} target="_blank" rel="noreferrer" className="inline-flex min-w-0 items-center gap-1 break-words text-orange-300 underline hover:text-orange-200">
      <span className="min-w-0 break-words">{children}</span><ArrowUpRight size={15} className="shrink-0" aria-hidden="true" />
    </a> : <span>{children}</span>;
}
