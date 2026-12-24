'use client';

import { useState, type ChangeEvent } from 'react';
import { MAX_BRAND_PRODUCTS, parseBrandCatalogCsv, parseBrandCatalogXml, type BrandProduct } from '@/src/lib/brand-catalog';

const emptyProduct = { name: '', sku: '', url: '', imageUrl: '' };
const fieldClass = 'min-w-0 rounded-xl border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-white outline-none focus:border-orange-400';

export default function BrandCatalogFields({ products, onChange, onImportingChange }: {
  products: BrandProduct[];
  onChange: (products: BrandProduct[]) => void;
  onImportingChange: (importing: boolean) => void;
}) {
  const [message, setMessage] = useState('');
  const [importing, setImporting] = useState(false);
  const [failed, setFailed] = useState(false);

  async function upload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    event.target.value = '';
    setImporting(true);
    onImportingChange(true);
    setFailed(false);
    setMessage('');
    try {
      const extension = file.name.toLowerCase().split('.').pop();
      if (extension !== 'xml' && extension !== 'csv') throw new Error('Choose an XML or CSV file.');
      if (file.size > 1024 * 1024) throw new Error('Choose a file up to 1 MB.');
      const source = await file.text();
      const imported = extension === 'xml' ? parseBrandCatalogXml(source) : parseBrandCatalogCsv(source);
      if (products.length + imported.length > MAX_BRAND_PRODUCTS) throw new Error(`This brand can store up to ${MAX_BRAND_PRODUCTS} products.`);
      onChange([...products, ...imported]);
      setMessage(`${imported.length} ${imported.length === 1 ? 'product' : 'products'} ready to save.`);
    } catch (cause) {
      setFailed(true);
      setMessage(cause instanceof Error ? cause.message : 'Could not read this file.');
    } finally {
      setImporting(false);
      onImportingChange(false);
    }
  }

  function update(index: number, field: keyof BrandProduct, value: string) {
    onChange(products.map((product, i) => i === index ? { ...product, [field]: value } : product));
  }

  return (
    <details className="space-y-3 rounded-2xl border border-zinc-800 p-4">
      <summary className="cursor-pointer text-sm font-medium text-zinc-200">Products <span className="font-normal text-zinc-400">(optional)</span></summary>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" disabled={products.length >= MAX_BRAND_PRODUCTS || importing} onClick={() => onChange([...products, emptyProduct])} className="text-sm font-semibold text-orange-400 disabled:opacity-50">Add product</button>
        <label className="cursor-pointer text-sm font-semibold text-orange-400">
          <span>Import XML or CSV</span>
          <input type="file" accept=".xml,.csv,text/csv,application/xml,text/xml" className="block max-w-full text-xs text-zinc-300" onChange={upload} disabled={importing} />
        </label>
      </div>
      <p className="text-xs text-zinc-400">Include a product name, product URL and image URL for a complete preview in My Products. XML accepts item or product entries.</p>
      {message && <p role={failed ? 'alert' : 'status'} className={failed ? 'text-sm text-red-400' : 'text-sm text-zinc-300'}>{message}</p>}
      {products.length > 0 && (
        <fieldset disabled={importing}>
          <ul className="max-h-80 space-y-3 overflow-y-auto">
            {products.map((product, index) => (
              <li key={index} className="grid gap-2 border-t border-zinc-800 pt-3 sm:grid-cols-[1fr_0.6fr_1fr_1fr_auto]">
                <input aria-label={`Product name ${index + 1}`} placeholder="Product name" value={product.name} maxLength={200} className={fieldClass} onChange={event => update(index, 'name', event.target.value)} />
                <input aria-label={`Product SKU ${index + 1}`} placeholder="SKU" value={product.sku} maxLength={100} className={fieldClass} onChange={event => update(index, 'sku', event.target.value)} />
                <input aria-label={`Product URL ${index + 1}`} type="url" placeholder="Product URL" value={product.url} maxLength={500} className={fieldClass} onChange={event => update(index, 'url', event.target.value)} />
                <input aria-label={`Image URL ${index + 1}`} type="url" placeholder="Image URL" value={product.imageUrl ?? ''} maxLength={2048} className={fieldClass} onChange={event => update(index, 'imageUrl', event.target.value)} />
                <button type="button" aria-label={`Remove product ${index + 1}`} onClick={() => onChange(products.filter((_, i) => i !== index))} className="justify-self-end text-xs text-zinc-400 hover:text-white">Remove</button>
              </li>
            ))}
          </ul>
        </fieldset>
      )}
    </details>
  );
}
