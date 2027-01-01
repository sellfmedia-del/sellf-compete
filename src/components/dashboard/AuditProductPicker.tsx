'use client';

import Image from 'next/image';
import { Package } from 'lucide-react';
import { useState } from 'react';
import { useMyProducts, type UserProduct } from '@/src/hooks/useMyProducts';
import { publicUrl } from '@/src/lib/input-validation';
import { arenaCatalogMatches, catalogItems } from '@/src/lib/product-hub';
import type { AuditProductRef } from '@/src/lib/quick-audit';
import type { Brand } from '@/src/lib/brand-workspace';
import { useBrandWorkspace } from './BrandWorkspaceProvider';
import { field } from './competition-report-ui';

export type AuditProductOption = { ref:AuditProductRef; name:string; sku?:string; image?:string; url?:string };
const emptyArena: UserProduct[] = [];

export default function AuditProductPicker({brand,demo,disabled,onPick,selected}: {
  brand?: Brand; demo?: boolean; disabled: boolean; selected: AuditProductOption | null; onPick: (value:AuditProductOption) => void;
}) {
  const brands = useBrandWorkspace()?.state?.brands ?? (brand ? [brand] : []);
  const arena = useMyProducts(!!demo,emptyArena);
  const [query,setQuery] = useState('');
  const items: AuditProductOption[] = catalogItems(brand?.tier === 'pro' ? brand.details.products ?? [] : []).map(({key,product,urls}) => ({
    ref:{source:'catalog',id:key},name:product.name,sku:product.sku,image:product.imageUrl,url:urls[0],
  }));
  items.push(...arenaCatalogMatches(brands,arena.products).unassigned.map(([record]) => ({
    ref:{source:'arena' as const,id:record.id},name:record.latest_data?.my_product?.name || 'Saved Arena product',url:record.product_link,
  })));
  const term = query.trim().toLocaleLowerCase('tr');
  const matches = items.filter(item => `${item.name} ${item.sku ?? ''}`.toLocaleLowerCase('tr').includes(term));
  return <fieldset disabled={disabled} className="space-y-3">
    <legend className="mb-2 text-lg font-bold text-white">Choose from My Products</legend>
    <label className="block text-sm text-zinc-300">Product name or SKU
      <input type="search" value={query} onChange={event => setQuery(event.target.value)} className={field + ' mt-1'} placeholder="Search saved products" />
    </label>
    {arena.error && <p className="text-xs text-amber-200">{arena.error} <button type="button" onClick={() => void arena.retry()} className="underline">Retry</button></p>}
    {matches.length ? <ul aria-label="Saved products" className="max-h-60 space-y-2 overflow-y-auto pr-1">
      {matches.map(item => {
        const image = publicUrl(item.image);
        const active = selected?.ref.source === item.ref.source && selected.ref.id === item.ref.id;
        return <li key={`${item.ref.source}:${item.ref.id}`}><button type="button" onClick={() => onPick(item)} aria-pressed={active}
          className={`flex w-full items-center gap-3 rounded-xl border p-3 text-left ${active ? 'border-orange-400 bg-orange-400/10' : 'border-zinc-800 hover:border-zinc-600'}`}>
          {image ? <Image src={image} alt="" width={36} height={36} className="size-9 rounded object-contain" unoptimized referrerPolicy="no-referrer" /> :
            <Package size={28} className="shrink-0 text-zinc-500" aria-hidden="true" />}
          <span className="min-w-0"><span className="block break-words text-sm font-medium">{item.name}</span>
            <span className="block text-xs text-zinc-400">{[item.sku,item.ref.source === 'arena' ? 'Arena' : 'Brand catalog'].filter(Boolean).join(' · ')}</span>
          </span>
        </button></li>;
      })}
    </ul> : <p className="text-sm text-zinc-400" role="status">{arena.isLoading ? 'Loading saved products…' : term ? 'No saved products match the search.' : 'There are no saved products to select.'}</p>}
    {selected && <p className="text-sm text-zinc-300">Selected · {selected.name}{selected.sku ? ` · ${selected.sku}` : ''}</p>}
  </fieldset>;
}
