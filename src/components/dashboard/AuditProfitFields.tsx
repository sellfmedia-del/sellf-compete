'use client';

import { reportCurrency } from '@/src/lib/audit-markets';
import { channelOptions, type ChannelSelection } from '@/src/lib/channel-selection';
import { PROFIT_FIELDS, type ProfitInput } from '@/src/lib/quick-audit';
import { field, panel } from './competition-report-ui';

export default function AuditProfitFields({selection,value,onChange,disabled}: {
  selection:ChannelSelection; value:ProfitInput; onChange:(value:ProfitInput) => void; disabled:boolean;
}) {
  const options = channelOptions(selection.market);
  const labels = new Map([...options.online,...options.offline].map(item => [item.id,item.label]));
  const currency = reportCurrency(selection.market);
  return <fieldset disabled={disabled} className="space-y-4">
    <legend className="mb-2 text-lg font-bold">Per-unit costs and prices</legend>
    <p className="text-sm text-zinc-300">Use amounts before tax in {currency}. Enter 0 when a fee does not apply. Complete the figures for at least one channel.</p>
    <label className="block max-w-xs text-sm">Product cost ({currency})
      <input type="number" min="0" step="any" value={value.productCost ?? ''} className={field + ' mt-1'}
        onChange={event => onChange({...value,productCost:event.target.value ? event.target.valueAsNumber : null})} />
    </label>
    <div className="grid gap-4 sm:grid-cols-2">{selection.channels.map(channel => <fieldset className={panel} key={channel}>
      <legend className="px-2 font-semibold">{labels.get(channel) ?? channel}</legend>
      <div className="grid gap-3 sm:grid-cols-2">{(Object.keys(PROFIT_FIELDS) as Array<keyof typeof PROFIT_FIELDS>).map(key => <label key={key} className="block text-sm">
        {PROFIT_FIELDS[key]}
        <input type="number" min={key === 'price' ? '0.0001' : '0'} step="any" max={key === 'commission' ? '99.9999' : undefined}
          className={field + ' mt-1'} value={value.channels[channel]?.[key] ?? ''} onChange={event => onChange({...value,channels:{...value.channels,
            [channel]:{...value.channels[channel],[key]:event.target.value ? event.target.valueAsNumber : null}}})} />
      </label>)}</div>
    </fieldset>)}</div>
  </fieldset>;
}
