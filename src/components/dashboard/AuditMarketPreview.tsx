'use client';

import { useState } from 'react';
import { findAuditMarket, reportCurrency, type AuditFormData, type AuditTargetKind } from '@/src/lib/audit-markets';
import { quickAuditDetails } from '@/src/lib/quick-audit-report';
import type { Brand } from '@/src/lib/brand-workspace';
import type { AuditChannelOffer, QuickAuditDetails } from '@/src/types/audit';
import { useBrandWorkspace } from './BrandWorkspaceProvider';
import AuditInputForm from './AuditInputForm';
import AuditTypeSelector from './AuditTypeSelector';
import QuickAuditResults from './QuickAuditResults';

function previewReport(sample: AuditFormData): QuickAuditDetails | null {
  if (!sample.selection || !sample.focus) return null;
  const currency = reportCurrency(sample.market);
  const report = quickAuditDetails(sample.selection,sample.focus,currency,0,undefined,[],[],sample.productRef ? 'PILOT-670' : undefined,sample.profit);
  if (sample.focus === 'profitability') return report;
  const merchant = report.channels.find(channel => channel.channel === 'trendyol') ?? report.channels[0];
  const margin = report.channels.find(channel => channel.channel === 'hepsiburada');
  const demoOffer = (number: number, role: AuditChannelOffer['role']): AuditChannelOffer => ({
    name:`Sample mulberry extract ${number}`,url:`https://mulberry.example/offer-${number}`,price:300 + number * 20,currency,
    availability:'in stock',rating:4.5,reviewCount:20,reviewCountKind:'ratings',role,
    promotions:number === 2 ? ['Sample coupon'] : [],feedback:{sampled:3,positive:2,negative:1,topics:[{topic:'Packaging',positive:2,negative:1}]},
  });
  if (merchant) {
    merchant.offers = [1,2,3,4,5].map(i => demoOffer(i,'rival'));
    merchant.issues = [];
    merchant.status = 'observed';
    report.distinctRivals = 5;
  }
  if (merchant && margin && margin !== merchant) {
    const alternate = {...demoOffer(1,'context'),url:'https://mulberry.example/alternate-offer-1',price:335};
    margin.offers = [alternate];
    margin.status = 'incomplete';
    margin.issues = [];
    report.comparisons.push({name:alternate.name,offers:[{channel:merchant.label,offer:merchant.offers[0]},{channel:margin.label,offer:alternate}]});
  }
  return report;
}

export default function AuditMarketPreview() {
  const workspace = useBrandWorkspace()?.state;
  const brand = workspace?.brands.find(item => item.id === workspace.selectedId);
  return <PreviewForm key={`${brand?.id ?? ''}:${brand?.details.market ?? ''}`} brand={brand} />;
}

function PreviewForm({brand}: {brand?: Brand}) {
  const [type,setType] = useState<AuditTargetKind | null>(null);
  const [sample,setSample] = useState<AuditFormData | null>(null);
  const market = findAuditMarket(sample?.market);
  const report = sample && previewReport(sample);
  return <section className="space-y-5">
    <h2 className="text-2xl font-bold text-white">Quick Audit</h2>
    <p className="text-sm text-zinc-400">Preview with sample market data and no credit charge.</p>
    {type ? <AuditInputForm type={type} primaryMarket={brand?.details.market} brand={brand} demo isLoading={false} onBack={() => {
      setType(null);setSample(null);
    }} onStart={setSample} /> : <AuditTypeSelector onSelect={setType} />}
    {report && <QuickAuditResults details={report} />}
    {sample && !report && market && <p role="status" className="text-sm text-orange-300">Audit request for {market.label} · {sample.platform}</p>}
  </section>;
}
