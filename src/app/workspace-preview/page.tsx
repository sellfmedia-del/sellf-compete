import { notFound } from 'next/navigation';
import Header from '@/src/components/dashboard/Header';
import BrandWorkspacePanel from '@/src/components/dashboard/BrandWorkspacePanel';
import ProductHubPage from '@/src/components/dashboard/ProductHubPage';
import AuditMarketPreview from '@/src/components/dashboard/AuditMarketPreview';
import { BrandWorkspaceProvider } from '@/src/components/dashboard/BrandWorkspaceProvider';
import type { Brand, BrandWorkspace } from '@/src/lib/brand-workspace';
import { previewIsReadOnly } from '@/src/lib/preview-safety';

const exampleBrands: Brand[] = [
  {
    id: '11111111-1111-4111-8111-111111111111', primary: true, tier: 'essential', status: 'active',
    selectable: true, canResumeCheckout: false, canManage: false,
    details: {
      name: 'Juniper House', categories: ['Kitchenware', 'Cleaning supplies'], market: 'Türkiye',
      website: 'https://juniperhouse.example', salesModel: 'online', sellsOnWebsite: true,
      marketplaces: ['Trendyol'], locations: [], assets: [],
    },
  },
  {
    id: '22222222-2222-4222-8222-222222222222', primary: false, tier: 'pro', status: 'active',
    selectable: true, canResumeCheckout: false, canManage: false,
    details: {
      name: 'Northline Home', categories: ['Home textiles', 'Furniture'], market: 'United Kingdom',
      website: 'https://northline.example', salesModel: 'both', sellsOnWebsite: true,
      marketplaces: ['Amazon UK'], locations: ['London · Northline showroom'],
      assets: [{ label: 'Google Business Profile', url: 'https://northline.example/showroom' }],
    },
  },
];

export default async function WorkspacePreview({ searchParams }: { searchParams: Promise<{ setup?: string; view?: string; report?: string; lang?: string }> }) {
  if (!previewIsReadOnly()) notFound();
  const { setup, view, report, lang } = await searchParams;
  const weekly = view === 'weekly' || view === 'products';
  const audit = view === 'audit';
  const brands = setup === 'first' ? [] : exampleBrands.map(brand => audit && brand.tier === 'pro' ? {
    ...brand,
    details: {...brand.details,name:'Karadut Özü pilot',categories:['Fruit extracts'],market:'Türkiye',website:'https://mulberry.example',
      marketplaces:['Trendyol','Amazon.com.tr','Hepsiburada'],locations:['İstanbul'],assets:[],products:[
        {name:'Karadut Özü 670 g',sku:'PILOT-670',url:'https://mulberry.example/karadut-ozu'},
      ]},
  } : weekly && brand.tier === 'pro' ? {
    ...brand,
    details: { ...brand.details, products: [
      { name: 'Northline linen cushion cover', sku: 'NL-100', url: 'https://northline.example/linen-cover' },
      { name: 'Northline cotton throw', sku: 'NL-200', url: 'https://northline.example/cotton-throw' },
    ] },
  } : brand);
  const selected = weekly || audit ? brands.find(brand => brand.tier === 'pro') : brands[0];
  const initial: BrandWorkspace = { brands, selectedId: selected?.id ?? null, canStart: true, firstTier: 'essential' };
  return (
    <BrandWorkspaceProvider demo initial={initial}>
      <div className="min-h-screen bg-[#0a0a0a] text-zinc-100">
        <Header />
        <main>
          <p className="mx-auto max-w-5xl px-4 pt-5 text-sm text-zinc-400 sm:px-8">
            {weekly ? 'Preview with an example brand and simulated weekly reports.' : 'Preview with example brand data and simulated payments.'}
          </p>
          {weekly ? <ProductHubPage /> : <BrandWorkspacePanel>
            {view === 'audit' && <div className="mx-auto max-w-5xl px-4 py-8 sm:px-8"><AuditMarketPreview showReport={report === 'sample'} locale={lang === 'tr' ? 'tr' : 'en'} /></div>}
          </BrandWorkspacePanel>}
        </main>
      </div>
    </BrandWorkspaceProvider>
  );
}
