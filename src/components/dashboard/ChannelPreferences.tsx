'use client';

import { useEffect, useState } from 'react';
import type { Brand } from '@/src/lib/brand-workspace';
import { defaultChannelSelection, hasOfflineChannel, readChannelSelection, savedChannelLocations, type ChannelPreferenceUse, type ChannelSelection } from '@/src/lib/channel-selection';
import ChannelSelectionFields from './ChannelSelectionFields';
import { button, panel } from './competition-report-ui';

type Result = { selection?: unknown; error?: string };
const endpoint = '/api/channel-preferences';

export default function ChannelPreferences({ brand, useCase, title, productKey = '', market, demo, oneTime, className = panel, onSavedSelection, onOneTimeSelection, oneTimeMarket }: {
  brand?: Brand;
  useCase: ChannelPreferenceUse;
  title: string;
  productKey?: string;
  market?: string;
  demo?: boolean;
  oneTime?: boolean;
  className?: string;
  onSavedSelection?: (selection: ChannelSelection) => void;
  onOneTimeSelection?: (selection: ChannelSelection | null) => void;
  oneTimeMarket?: string;
}) {
  const brandId = brand?.id ?? '';
  const brandDetails = brand?.details;
  const params = new URLSearchParams({ brandId, useCase, productKey }).toString();
  const localOnly = demo || !brandId;
  const selectedKey = params + '&market=' + (market ?? '');
  const storageKey = 'compete:channel-preferences:' + params;
  const [loaded, setLoaded] = useState('');
  const [persisted, setPersisted] = useState<ChannelSelection | null>(null);
  const [draft, setDraft] = useState<ChannelSelection | null>(null);
  const [once, setOnce] = useState<ChannelSelection | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const defaultSelection = defaultChannelSelection(brand?.details, market);
  const saved = !market || market === persisted?.market ? persisted : null;
  const selection = draft ?? saved ?? defaultSelection;
  const oneTimeSelection = once ?? (oneTimeMarket && saved?.market !== oneTimeMarket ? null : saved) ??
    defaultChannelSelection(brand?.details, oneTimeMarket ?? market);
  const loading = loaded !== selectedKey;
  const incompleteLocation = hasOfflineChannel(selection.channels) && !selection.locations.length;

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        let stored: ChannelSelection | null;
        if (localOnly) {
          const raw = window.sessionStorage.getItem(storageKey);
          stored = readChannelSelection(raw && JSON.parse(raw));
        } else {
          const response = await fetch(`${endpoint}?${params}`, { signal: controller.signal, cache: 'no-store' });
          const result: Result = await response.json();
          if (!response.ok) throw new Error(result.error ?? 'Could not load channel preferences.');
          stored = readChannelSelection(result.selection);
        }
        if (!controller.signal.aborted) {
          setPersisted(stored);
          const active = stored && (!market || stored.market === market)
            ? stored : readChannelSelection(defaultChannelSelection(brandDetails, market));
          if (active) onSavedSelection?.(active);
        }
      } catch (cause) {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Could not load channel preferences.');
      } finally {
        if (!controller.signal.aborted) setLoaded(selectedKey);
      }
    }
    void Promise.resolve().then(load);
    return () => controller.abort();
  }, [brandDetails, localOnly, market, onSavedSelection, params, selectedKey, storageKey]);

  async function save() {
    const valid = readChannelSelection(selection);
    if (!valid || saving || loading) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      if (localOnly) {
        window.sessionStorage.setItem(storageKey, JSON.stringify(valid));
      } else {
        const response = await fetch(endpoint, {
          method: 'PUT', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ brandId, useCase, productKey, selection: valid }),
        });
        const result: Result = await response.json();
        if (!response.ok) throw new Error(result.error ?? 'Could not save channel preferences.');
      }
      setPersisted(valid);
      onSavedSelection?.(valid);
      setDraft(null);
      setNotice('Channel preferences saved.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save channel preferences.');
    } finally { setSaving(false); }
  }

  return <details className={className}>
    <summary className="cursor-pointer text-sm font-semibold">{title}</summary>
    <div className="mt-3 space-y-4">
      <p className="text-sm text-zinc-400">Reports use saved channels and locations. Source coverage varies by country and product.</p>
      <ChannelSelectionFields key={selection.market} value={selection} fixedMarket={market !== undefined}
        disabled={loading || saving} savedLocations={savedChannelLocations(selection.market, brand?.details)}
        update={value => { setDraft(value); setNotice(''); setError(''); }} />
      {incompleteLocation && <p className="text-sm text-zinc-400">Add at least one location for offline channels.</p>}
      <button type="button" className={button} disabled={saving || loading || !readChannelSelection(selection)}
        onClick={() => void save()}>{saving ? 'Saving…' : 'Save channels'}</button>
      {notice && <p role="status" className="text-sm text-orange-300">{notice}</p>}
      {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
      {oneTime && <details className="border-t border-zinc-800 pt-3">
        <summary className="cursor-pointer text-sm font-semibold">One-time report channels</summary>
        <div className="mt-3 space-y-3">
          <ChannelSelectionFields key={oneTimeSelection.market} value={oneTimeSelection} fixedMarket={!!oneTimeMarket} update={value => { setOnce(value); onOneTimeSelection?.(value); }}
            savedLocations={savedChannelLocations(oneTimeSelection.market, brand?.details)} />
          {once && <button className={button} type="button" onClick={() => { setOnce(null); onOneTimeSelection?.(null); }}>Use weekly channels</button>}
        </div>
      </details>}
    </div>
  </details>;
}
