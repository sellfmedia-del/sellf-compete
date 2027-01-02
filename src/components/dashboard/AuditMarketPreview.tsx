'use client';

import { useState } from 'react';
import { findAuditMarket, reportCurrency, type AuditFormData, type AuditTargetKind } from '@/src/lib/audit-markets';
import { buildAuditDecisionPlan } from '@/src/lib/audit-decisions';
import { quickAuditDetails } from '@/src/lib/quick-audit-report';
import type { Brand } from '@/src/lib/brand-workspace';
import type { AuditChannelOffer, QuickAuditDetails } from '@/src/types/audit';
import { useBrandWorkspace } from './BrandWorkspaceProvider';
import AuditInputForm from './AuditInputForm';
import AuditTypeSelector from './AuditTypeSelector';
import QuickAuditResults from './QuickAuditResults';

function previewReport(sample: AuditFormData, locale: 'en' | 'tr'): QuickAuditDetails | null {
  if (!sample.selection || !sample.focus) return null;
  const currency = reportCurrency(sample.market);
  const report = quickAuditDetails(sample.selection,sample.focus,currency,0,undefined,[],[],sample.productRef ? 'PILOT-670' : undefined,sample.profit);
  report.locale = locale;
  const finish = () => {
    if (sample.objectiveSelection) report.decisionPlan = buildAuditDecisionPlan(report,sample.objectiveSelection,
      locale === 'tr' ? 'Örnek karadut özü 670 g' : 'Sample mulberry extract 670 g');
    return report;
  };
  if (sample.focus === 'profitability') return finish();
  const merchant = report.channels.find(channel => channel.channel === 'trendyol') ?? report.channels[0];
  const margin = report.channels.find(channel => channel.channel === 'hepsiburada');
  const sampled = {sampled:6,positive:4,negative:2,topics:[{topic:'Packaging',positive:3,negative:2}]};
  const sampleReviews = {sample:sampled,listings:1,examples:[
    {text:'It arrived sealed and well packed.',rating:5,topic:'Packaging',url:'https://mulberry.example/offer-1'},
    {text:'The bottle leaked in the box.',rating:2,topic:'Packaging',url:'https://mulberry.example/offer-2'},
  ]};
  report.insights = {terms:['mulberry','extract'],reviews:{product:sampleReviews,rivals:sampleReviews,category:sampleReviews}};
  const demoOffer = (number: number, role: AuditChannelOffer['role']): AuditChannelOffer => ({
    name:`Sample mulberry extract ${number}`,url:`https://mulberry.example/offer-${number}`,collectedAt:'2027-01-02T09:00:00Z',price:300 + number * 20,currency,
    availability:'in stock',rating:4.5,reviewCount:20,reviewCountKind:'ratings',role,
    fit:role === 'rival' ? 'direct' : undefined,reason:role === 'rival' ? 'relevant-category' : undefined,
    unitPrice:{amount:(300 + number * 20) / .67,unit:'kg',packSize:670,basis:'observed'},
    auditContent:{url:`https://mulberry.example/offer-${number}`,title:`Sample extract ${number}`,observedAt:'2027-01-02T09:00:00Z',
      description:'A mulberry extract in a 670 g bottle.',photos:number === 2 ? 5 : 3},
    verifiedDemand:role === 'rival' ? [{kind:'rank',position:number + 8,metric:'bestselling',scope:'Mulberry extracts',
      url:`https://mulberry.example/category`}] : [],
    promotions:number === 2 ? ['Sample coupon'] : [],feedback:{sampled:3,positive:2,negative:1,topics:[{topic:'Packaging',positive:2,negative:1}]},
  });
  if (merchant) {
    merchant.offers = [{...demoOffer(0,'own'),name:'Your saved mulberry extract'},...([1,2,3,4,5].map(i => demoOffer(i,'rival')))];
    merchant.contentCoverage = {checked:6,verified:6};
    merchant.issues = [];
    merchant.status = 'observed';
    report.distinctRivals = 5;
  }
  if (merchant && margin && margin !== merchant) {
    const alternate = {...demoOffer(1,'context'),url:'https://mulberry.example/alternate-offer-1',price:335,fit:'repeat' as const,reason:'same-offer' as const};
    margin.offers = [alternate];
    margin.status = 'incomplete';
    margin.issues = [];
    report.comparisons.push({name:alternate.name,offers:[{channel:merchant.label,offer:merchant.offers[1]},{channel:margin.label,offer:alternate}]});
  }
  return finish();
}

const sampleAudit: AuditFormData = {
  url:'https://mulberry.example/karadut-ozu',market:'TR',documentContent:'',focus:'competition',
  objectiveSelection:{objective:'revenue',priorityChannel:'trendyol'},
  selection:{market:'TR',channels:['trendyol','amazon.com.tr','hepsiburada','physical-store'],locations:['İstanbul']},
  productRef:{source:'catalog',id:'["sku","PILOT-670"]'},
};

export default function AuditMarketPreview({showReport = false, locale = 'en'}: {showReport?: boolean; locale?: 'en' | 'tr'}) {
  const workspace = useBrandWorkspace()?.state;
  const brand = workspace?.brands.find(item => item.id === workspace.selectedId);
  if (showReport) {
    const report = previewReport(sampleAudit,locale);
    return report && <section className="space-y-5">
      <h2 className="text-3xl font-bold">{locale === 'tr' ? 'Quick Audit raporu' : 'Quick Audit report'}</h2>
      <p className="text-sm text-zinc-400">Preview with sample market data and no credit charge.</p>
      <QuickAuditResults details={{...report,locale}} />
    </section>;
  }
  return <PreviewForm key={`${brand?.id ?? ''}:${brand?.details.market ?? ''}`} brand={brand} locale={locale} />;
}

function PreviewForm({brand,locale}: {brand?: Brand; locale:'en' | 'tr'}) {
  const [type,setType] = useState<AuditTargetKind | null>(null);
  const [sample,setSample] = useState<AuditFormData | null>(null);
  const market = findAuditMarket(sample?.market);
  const report = sample && previewReport(sample,locale);
  return <section className="space-y-5">
    <h2 className="text-2xl font-bold text-white">Quick Audit</h2>
    <p className="text-sm text-zinc-400">Preview with sample market data and no credit charge.</p>
    {type ? <AuditInputForm locale={locale} type={type} primaryMarket={brand?.details.market} brand={brand} demo isLoading={false} onBack={() => {
      setType(null);setSample(null);
    }} onStart={setSample} /> : <AuditTypeSelector onSelect={setType} />}
    {report && <QuickAuditResults details={report} />}
    {sample && !report && market && <p role="status" className="text-sm text-orange-300">Audit request for {market.label} · {sample.platform}</p>}
  </section>;
}
