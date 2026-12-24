'use client';

import { useState } from 'react';
import { brandLocationLabel, findBrandMarket } from '@/src/lib/brand-market-options';

export default function BrandLocationFields({ market, locations, onChange, fieldClass }: {
  market: string;
  locations: string[];
  onChange: (locations: string[]) => void;
  fieldClass: string;
}) {
  const [area, setArea] = useState('');
  const [store, setStore] = useState('');
  const areas = findBrandMarket(market)?.areas ?? [];
  const newLocation = brandLocationLabel(area, store);

  function addLocation() {
    if (!areas.includes(area) || locations.includes(newLocation) || locations.length >= 25) return;
    onChange([...locations, newLocation]);
    setArea('');
    setStore('');
  }

  return (
    <fieldset className="space-y-2 sm:col-span-2">
      <legend className="text-sm text-zinc-200">Store locations or retail partners</legend>
      {areas.length > 0 ? (
        <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
          <label className="min-w-0 text-xs text-zinc-400">
            Province, state or region
            <select className={fieldClass} value={area} onChange={event => setArea(event.target.value)}>
              <option value="">Choose a location</option>
              {areas.map(name => <option key={name}>{name}</option>)}
            </select>
          </label>
          <label className="min-w-0 text-xs text-zinc-400">
            Store or partner name (optional)
            <input className={fieldClass} value={store} maxLength={100} onChange={event => setStore(event.target.value)} />
          </label>
          <button type="button" disabled={!area || locations.includes(newLocation) || locations.length >= 25}
            onClick={addLocation} className="rounded-xl border border-zinc-700 px-3 py-2.5 text-sm font-semibold text-orange-300 hover:border-orange-400 disabled:opacity-50">
            Add location
          </button>
        </div>
      ) : (
        <p className="text-xs text-zinc-400">Choose a supported primary market to add a new location.</p>
      )}
      {!!locations.length && (
        <ul className="flex flex-wrap gap-2">
          {locations.map(location => (
            <li key={location} className="flex items-center gap-2 rounded-xl border border-zinc-700 px-3 py-1.5 text-sm text-zinc-200">
              <span className="break-words">{location}</span>
              <button type="button" aria-label={`Remove ${location}`} onClick={() => onChange(locations.filter(item => item !== location))}
                className="px-1 text-lg leading-none text-zinc-400 hover:text-white">×</button>
            </li>
          ))}
        </ul>
      )}
    </fieldset>
  );
}
