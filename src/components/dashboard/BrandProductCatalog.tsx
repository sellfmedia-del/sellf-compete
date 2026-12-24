'use client';

import { useState } from 'react';
import { ExternalLink, ImageOff } from 'lucide-react';
import type { BrandProduct } from '@/src/lib/brand-catalog';
import { useBrandWorkspace } from './BrandWorkspaceProvider';
import WeeklyCompetition from './WeeklyCompetition';

function ProductCard({ product }: { product: BrandProduct }) {
  const [failedImage, setFailedImage] = useState(false);
  return (
    <li className="overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900/50">
      <div className="aspect-[4/3] overflow-hidden bg-zinc-950">
        {product.imageUrl && !failedImage ? (
          // eslint-disable-next-line @next/next/no-img-element -- Brand-provided images load directly from their own origins.
          <img src={product.imageUrl} alt={`${product.name} preview`} loading="lazy" referrerPolicy="no-referrer"
            className="h-full w-full object-contain" onError={() => setFailedImage(true)} />
        ) : (
          <div className="flex h-full items-center justify-center gap-2 text-xs text-zinc-400">
            <ImageOff size={17} aria-hidden="true" /> Image unavailable
          </div>
        )}
      </div>
      <div className="space-y-1 p-4">
        <h3 className="break-words text-sm font-semibold text-white">{product.name}</h3>
        {product.sku && <p className="break-words text-xs text-zinc-400">SKU {product.sku}</p>}
        {product.url && (
          <a href={product.url} target="_blank" rel="noreferrer" aria-label={`Open product page for ${product.name}`}
            className="inline-flex items-center gap-1.5 py-2 text-sm text-orange-300 underline hover:text-orange-200">
            Open product page <ExternalLink size={13} aria-hidden="true" />
          </a>
        )}
      </div>
    </li>
  );
}

export default function BrandProductCatalog({ standalone = false }: { standalone?: boolean }) {
  const context = useBrandWorkspace();
  const workspace = context?.state;
  const brand = workspace?.brands.find(item => item.id === workspace.selectedId && item.selectable);
  if (brand?.tier !== 'pro') return standalone ? <p className="text-sm text-zinc-400">Select a Pro brand to view its catalog.</p> : null;
  const products = brand.details.products ?? [];
  return (
    <section id="brand-catalog" aria-labelledby="brand-catalog-title" className="space-y-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="brand-catalog-title" className="text-xl font-bold text-white">Brand catalog</h2>
        <p className="break-words text-sm text-zinc-400">{brand.details.name} · {products.length} {products.length === 1 ? 'product' : 'products'}</p>
      </div>
      {brand.status === 'active' && <WeeklyCompetition key={brand.id} brandId={brand.id} products={products} demo={context?.demo ?? false} />}
      {products.length ? (
        <ul className="grid grid-cols-1 gap-4 min-[450px]:grid-cols-2 lg:grid-cols-4">
          {products.map((product, index) => <ProductCard key={`${brand.id}:${index}:${product.imageUrl ?? ''}`} product={product} />)}
        </ul>
      ) : (
        <p className="rounded-2xl border border-zinc-800 p-4 text-sm text-zinc-400">Add products or import an XML or CSV file in your brand settings.</p>
      )}
    </section>
  );
}
