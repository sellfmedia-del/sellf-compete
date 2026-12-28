'use client';

import { useState } from 'react';
import { CHANNEL_MARKETS, changeChannelMarket, channelOptions, hasOfflineChannel, type ChannelSelection } from '@/src/lib/channel-selection';
import { button, field } from './competition-report-ui';

export default function ChannelSelectionFields({ value, update, savedLocations = [], disabled, fixedMarket }: {
  value: ChannelSelection;
  update: (value: ChannelSelection) => void;
  savedLocations?: string[];
  disabled?: boolean;
  fixedMarket?: boolean;
}) {
  const [location, setLocation] = useState('');
  const options = channelOptions(value.market);
  const locations = [...savedLocations, ...options.areas.filter(area => !savedLocations.includes(area))];
  const availableLocations = locations.filter(item => !value.locations.includes(item));

  function chooseChannel(id: string, checked: boolean) {
    const channels = checked ? [...value.channels, id] : value.channels.filter(option => option !== id);
    update({ ...value, channels, locations: hasOfflineChannel(channels) ? value.locations : [] });
  }

  return <fieldset disabled={disabled} className="space-y-4">
    <legend className="sr-only">Channel selection</legend>
    {!fixedMarket && <label className="block max-w-sm text-sm text-zinc-200">Channel country
      <select className={field + ' mt-1'} value={value.market} onChange={event => {
        setLocation('');
        update(changeChannelMarket(value, event.target.value));
      }}>
        <option value="">Choose a country</option>
        {CHANNEL_MARKETS.map(market => <option key={market.code} value={market.code}>{market.label}</option>)}
      </select>
    </label>}
    {options.online.length > 0 && <div className="grid gap-3 sm:grid-cols-2">
      {([{ label: 'Online channels', entries: options.online }, { label: 'Offline channels', entries: options.offline }]).map(group => (
        <fieldset key={group.label} className="space-y-2 rounded-xl border border-zinc-800 p-3">
          <legend className="px-1 text-sm font-medium text-zinc-200">{group.label}</legend>
          {group.entries.map(option => <label key={option.id} className="flex items-center gap-2 text-sm text-zinc-300">
            <input type="checkbox" className="accent-orange-500" checked={value.channels.includes(option.id)}
              onChange={event => chooseChannel(option.id, event.target.checked)} />{option.label}
          </label>)}
        </fieldset>
      ))}
    </div>}
    {hasOfflineChannel(value.channels) && <div className="space-y-2">
      <div className="flex flex-wrap items-end gap-2">
        <label className="min-w-0 flex-1 text-sm text-zinc-200">Store or region
          <select className={field + ' mt-1'} value={availableLocations.includes(location) ? location : ''}
            onChange={event => setLocation(event.target.value)}>
            <option value="">Choose a location</option>
            {availableLocations.map(name => <option key={name}>{name}</option>)}
          </select>
        </label>
        <button type="button" className={button} disabled={!availableLocations.includes(location) || value.locations.length >= 25}
          onClick={() => {
            update({ ...value, locations: [...value.locations, location] });
            setLocation('');
          }}>Add location</button>
      </div>
      {value.locations.length > 0 && <ul className="flex flex-wrap gap-2" aria-label="Selected locations">
        {value.locations.map(name => <li key={name} className="flex items-center gap-2 rounded-lg border border-zinc-800 px-2 py-1 text-sm text-zinc-200">
          <span className="break-words">{name}</span>
          <button type="button" aria-label={`Remove ${name}`} className="px-1 text-zinc-400 hover:text-white"
            onClick={() => update({ ...value, locations: value.locations.filter(entry => entry !== name) })}>×</button>
        </li>)}
      </ul>}
    </div>}
  </fieldset>;
}
