'use client';

import { Fragment, useState } from 'react';
import Image from 'next/image';
import { ChartNoAxesCombined, ChevronDown, ClipboardList, Globe, MessageSquareText, Store } from 'lucide-react';
import { auditFindings, auditFitLabels, auditReasons, auditTopicLabels, turkishAuditFit, turkishAuditReasons, standalonePriceBands, trafficLabels, unitBenchmarks, type PriceBand } from '@/src/lib/audit-findings';
import type { AuditReviewGroup } from '@/src/lib/audit-insights';
import { QUICK_AUDIT_FOCUSES } from '@/src/lib/quick-audit';
import type { AuditChannelOffer, AuditChannelSection, QuickAuditDetails } from '@/src/types/audit';
import { money, panel, ProductSource } from './competition-report-ui';
import type { LocalCompetitor } from '@/src/lib/channel-report-evidence';
import AuditDecisionPanel, { auditDecisionWordSections } from './AuditDecisionPanel';
import SourceFieldCoverage, { auditFieldLabel, auditFieldLine } from './SourceFieldCoverage';

const cell = 'px-3 py-3 align-top';
const subdued = 'text-sm text-zinc-400';
const unitMoney = (amount: number, currency: string | null) => money(Math.round(amount * 100) / 100,currency);
const unitLabel = (unit: 'kg' | 'L' | 'item') => unit === 'item' ? 'piece' : unit;
const number = (amount: number) => Intl.NumberFormat('en-US').format(amount);
const date = (value: string) => value.slice(0,10);
const fallback = 'No published evidence verified';
const pick = (tr: boolean, en: string, turkish: string) => tr ? turkish : en;
const focusLabel = (focus: QuickAuditDetails['focus'], tr: boolean) => tr ?
  {competition:'Rakipler ve pazar',pricing:'Fiyatlar ve kampanyalar',reviews:'Müşteri yorumları',profitability:'Kârlılık'}[focus] :
  QUICK_AUDIT_FOCUSES[focus];
const topicLabel = (topic: string, tr: boolean) => tr ? auditTopicLabels[topic] ?? topic : topic;
const trIssues = {'request-failed':'Bir kaynak isteği başarısız oldu',budget:'Bütçe sınırında kalmak için bazı sorgular çalıştırılmadı',
  'no-match':'Kaynak, incelenen sonuçlarda eşleşen ilan döndürmedi',
  'identity-unverified':'Kaynak sonucu ürün veya doğru varyantla eşleştirilemedi',unverified:'Bu kanalda herkese açık kanıt doğrulanamadı'};
const trTraffic = {estimated:'Tahmini aylık site ziyaretleri',unverified:'Kaynak kullanılabilir site trafiği tahmini döndürmedi',
  'request-failed':'Trafik kaynağı okunamadı',budget:'Bütçe sınırı nedeniyle trafik sorgulanmadı',
  'not-checked':'Raporun alan adı sınırı nedeniyle trafik sorgulanmadı'};
const channelIssueLabels = {
  'request-failed':'A source request failed',
  budget:'Some requests were skipped to stay within the report budget',
  'no-match':'The source returned no matching listings in the checked results',
  'identity-unverified':'A source result could not be matched to the product or variant',
  unverified:'Public evidence could not be verified for this channel',
};

function priceBandText({channel,offers,min,max,median,currency,unit,basis,packCount}: PriceBand, tr: boolean) {
  const range = min === max ? unitMoney(min,currency) : `${unitMoney(min,currency)}–${unitMoney(max,currency)}`;
  if (tr) return `${channel.label} · ${offers.length} karşılaştırılabilir teklif · ${range} / ${unit === 'item' ? 'adet' : unit} · medyan ${unitMoney(median,currency)} (${basis === 'standard' ? 'standart' : 'gözlenen'} fiyat${packCount > 1 ? `, ${packCount}’li paket` : ''})`;
  return `${channel.label} · ${offers.length} comparable ${offers.length === 1 ? 'offer' : 'offers'} · ${range} / ${unitLabel(unit)}` +
    ` · median ${unitMoney(median,currency)} (${basis} price${packCount > 1 ? `, ${packCount} per pack` : ''})`;
}

export function auditPriceLines(offer: AuditChannelOffer, tr = false) {
  const price = offer.marketplacePricing;
  const base = price?.standard ?? offer.price;
  const label = (en: string, turkish: string) => pick(tr,en,turkish);
  return [
    ...(base !== null ? [`${price?.standard !== undefined ? label('Standard','Standart') : label('Observed','Gözlenen')} ${money(base,offer.currency)}`] : []),
    ...(offer.unitPrice ? [`${unitMoney(offer.unitPrice.amount,offer.currency)} / ${tr && offer.unitPrice.unit === 'item' ? 'adet' : unitLabel(offer.unitPrice.unit)}`] : []),
    ...(offer.unitPrice?.packCount && offer.unitPrice.packCount > 1 ?
      [`${tr ? `${offer.unitPrice.packCount}’li paket` : `Pack of ${offer.unitPrice.packCount}`}${offer.unitPrice.unit === 'item' ? '' :
        ` · ${number(offer.unitPrice.packSize)} ${offer.unitPrice.unit === 'kg' ? 'g' : 'ml'} ${label('total','toplam')}`}`] : []),
    ...(price?.displayed !== undefined && price.displayed !== (price.standard ?? offer.price) ? [`${label('Displayed','Ekrandaki')} ${money(price.displayed,offer.currency)}`] : []),
    ...(price?.membership !== undefined ? [`${label('Member','Üyeye özel')} ${money(price.membership,offer.currency)}`] : []),
    ...(price?.app !== undefined ? [`${label('App','Uygulamaya özel')} ${money(price.app,offer.currency)}${price.appCode ? ` · ${label('Code','Kod')} ${price.appCode}` : ''}`] : []),
  ];
}

function contentLines(offer: AuditChannelOffer, tr: boolean) {
  const content = offer.auditContent;
  if (!content) return [pick(tr,'Product-page copy and media could not be verified','İlan metni ve görseller doğrulanamadı')];
  return [
    content.title,
    ...(content.description ? [content.description] : []),
    ...(content.ingredients ? [`${pick(tr,'Ingredients','İçindekiler')} · ${content.ingredients}`] : []),
    ...(content.photos ? [`${content.photos} ${pick(tr,'product images observed','ürün görseli bulundu')}`] : []),
    ...(content.videos ? [`${content.videos} ${pick(tr,'product videos observed','ürün videosu bulundu')}`] : []),
    ...(content.attributes ?? []).map(attribute => `${attribute.label} · ${attribute.value}`),
  ];
}

function reviewLines(group: AuditReviewGroup, tr: boolean) {
  const {sample} = group;
  if (!sample.sampled) return [pick(tr,'No written review sample was verified','Yazılı yorum örneği doğrulanamadı')];
  const themes = (kind: 'positive' | 'negative') => [...sample.topics].filter(topic => topic[kind] > 0)
    .sort((left,right) => right[kind]-left[kind]).slice(0,5).map(topic => `${topicLabel(topic.topic,tr)} (${topic[kind]})`).join(', ');
  return [
    tr ? `${group.listings} ilan · ${sample.sampled} yazılı yorum · ${sample.positive} yüksek puanlı · ${sample.negative} düşük puanlı` :
      `${sample.sampled} unique written reviews within listing samples · ${group.listings} ${group.listings === 1 ? 'listing' : 'listings'} · ${sample.positive} positive · ${sample.negative} low-rated`,
    ...(themes('positive') ? [`${pick(tr,'Themes in high-rated reviews','Yüksek puanlı yorum temaları')} · ${themes('positive')}`] : []),
    ...(themes('negative') ? [`${pick(tr,'Themes in low-rated reviews','Düşük puanlı yorum temaları')} · ${themes('negative')}`] : []),
  ];
}

function locationReview(place: LocalCompetitor): AuditReviewGroup | undefined {
  if (!place.feedback?.sampled) return;
  return {sample:place.feedback,listings:1,
    examples:(place.feedback.examples ?? []).map(example => ({...example,url:place.reviewSourceUrl ?? place.url}))};
}

function locationReviews(place: LocalCompetitor, tr: boolean) {
  const group = locationReview(place);
  const counts = [
    ...(place.rating !== null ? [`${place.rating}/5`] : []),
    ...(place.reviews !== null ? [`${number(place.reviews)} ${pick(tr,'published ratings or reviews','yayımlanmış puan veya yorum')}`] : []),
  ];
  return [...counts,...(group ? reviewLines(group,tr) : [])];
}

function demandText(signal: NonNullable<AuditChannelOffer['demand']>[number], tr: boolean) {
  if (signal.kind === 'sales') {
    const period = tr ? signal.period.replace(/^Past (\d+) days$/,'Son $1 gün').replace('Past month','Son bir ay')
      .replace('Past week','Son bir hafta').replace('Since yesterday','Dünden beri') : signal.period;
    return `${number(signal.units)}${signal.atLeast ? '+' : ''} ${pick(tr,'sold','adet satıldı')} · ${period}`;
  }
  return `#${signal.position} · ${signal.scope}`;
}

function contextualDemand(offer: AuditChannelOffer) {
  return (offer.demand ?? []).filter(item => item.kind === 'rank' && !(offer.verifiedDemand ?? [])
    .some(verified => verified.kind === 'rank' && verified.url === item.url && verified.scope === item.scope && verified.position === item.position));
}

function rivalLabel(offer: AuditChannelOffer, tr: boolean) {
  return offer.role === 'own' ? pick(tr,'Your product','Sizin ürününüz') : offer.fit ? (tr ? turkishAuditFit : auditFitLabels)[offer.fit] : pick(tr,'Other candidate','Diğer aday');
}

function positionText(offer: AuditChannelOffer, terms: string[] = [], tr = false) {
  return [
    ...(offer.reason ? [(tr ? turkishAuditReasons : auditReasons)[offer.reason]] : []),
    ...(offer.fit === 'direct' && terms.length ? [`${pick(tr,'Matched product terms','Eşleşen ürün ifadeleri')} · ${terms.join(' · ')}`] : []),
    ...(offer.relatedTo ? [`${pick(tr,'Matched listing','Eşleşen ilan')} · ${offer.relatedTo}`] : []),
  ];
}

function listingTrafficLines(offer: AuditChannelOffer, tr: boolean) {
  return offer.listingTraffic ? [`${number(offer.listingTraffic.views)} ${pick(tr,'product-page views','ürün sayfası görüntülenmesi')} · ${offer.listingTraffic.period}`,
    `${pick(tr,'Observed','Gözlem tarihi')} ${date(offer.listingTraffic.observedAt)}`,offer.listingTraffic.url] : [pick(tr,'Product-page traffic could not be verified','Ürün sayfası trafiği doğrulanamadı')];
}

function contentStatus(channel: AuditChannelSection, tr: boolean) {
  const coverage = channel.contentCoverage;
  if (!coverage?.checked) return [];
  return [`${pick(tr,'Product-page content','Ürün sayfası içeriği')} · ${coverage.verified}/${coverage.checked} ${pick(tr,'listings with evidence','ilanda doğrulandı')}`,
    ...(coverage.budget ? [pick(tr,'Additional content lookup skipped within the budget','Bütçe nedeniyle ek içerik sorgusu çalıştırılmadı')] : []),
    ...(coverage.requestFailed ? [pick(tr,'An additional content request failed','Bir ek içerik sorgusu başarısız oldu')] : [])];
}

function domainTraffic(channel: AuditChannelSection, tr: boolean) {
  return (channel.traffic ?? []).map(item => ({
    text:item.estimate ? `${item.domain} · ${number(item.estimate.visits)} ${pick(tr,'estimated website visits','tahmini site ziyareti')} · ${item.estimate.month} · ${date(item.estimate.observedAt)}` :
      `${item.domain} · ${(tr ? trTraffic : trafficLabels)[item.status]}`,url:item.estimate?.url,
  }));
}

const trReviewTitles = { product:'Sizin ürününüz',rivals:'Doğrudan rakipler',category:'Kategori örneklemi' };
const reviewTitles = { product:'Your product',rivals:'Direct rivals',category:'Category sample' };
const categoryBasis = 'Sample from matched listings in the selected channels. It may include direct rivals and does not represent the full category.';

export function competitiveAuditWordSections(details: QuickAuditDetails) {
  if (!details.insights) return [];
  const tr = details.locale === 'tr';
  return [
    ...auditDecisionWordSections(details),
    {title:pick(tr,'Channel comparison','Kanal karşılaştırması'),lines: [focusLabel(details.focus,tr),...(details.sku ? [`SKU ${details.sku}`] : []),
      ...(details.focus === 'competition' ? [`${details.distinctRivals} ${pick(tr,'distinct direct rivals','ayrı doğrudan rakip')}`] : []),
      ...details.channels.map(channel => `${channel.label} · ${channel.offers.length} ${pick(tr,'offers','teklif')} · ${channel.places.length} ${pick(tr,'locations','konum')}`)]},
    ...(!details.decisionPlan ? [{title:pick(tr,'Priority findings','Öncelikli bulgular'),lines:auditFindings(details).flatMap(finding =>
      [finding.title,finding.observation,finding.action,...(finding.url ? [finding.url] : [])])}] : []),
    {title:pick(tr,'Comparable unit prices','Karşılaştırılabilir birim fiyatlar'),lines:[...unitBenchmarks(details).map(({band}) => band),...standalonePriceBands(details)].map(band => priceBandText(band,tr))},
    ...Object.entries(details.insights.reviews).map(([key,group]) => ({title:(tr ? trReviewTitles : reviewTitles)[key as keyof typeof reviewTitles],
      lines:[...(key === 'category' ? [pick(tr,categoryBasis,'Seçilen kanallardaki eşleşen ilanların örneklemidir. Doğrudan rakipleri içerebilir ve kategorinin tamamını temsil etmez.')] : []),...reviewLines(group,tr),
        ...group.examples.flatMap(example => [`“${example.text}” · ${example.rating}/5 · ${topicLabel(example.topic,tr)}`,example.url])]})),
    ...details.channels.map(channel => ({title:`${channel.label} · ${pick(tr,'Competitive evidence','Rekabet kanıtları')}`,lines:[
      ...channel.issues.map(issue => (tr ? trIssues : channelIssueLabels)[issue]),
      ...(channel.fields ?? []).map(item => `${auditFieldLabel(item.field,tr)} · ${auditFieldLine(item,tr)}`),
      ...channel.places.flatMap(place => [`${place.name} · ${place.location} · ${place.relationshipVerified ?
        pick(tr,'Verified by the publisher directory','Resmî dizinden doğrulandı') : pick(tr,'Map result with unverified affiliation','Bağlantısı doğrulanmamış harita sonucu')}`,place.url,
        ...locationReviews(place,tr),
        ...(place.reviewSourceUrl ? [place.reviewSourceUrl] : []),
        ...(locationReview(place)?.examples.flatMap(example => [`“${example.text}” · ${example.rating}/5`,example.url]) ?? []),
      ]),
      ...contentStatus(channel,tr),...domainTraffic(channel,tr).flatMap(item => [item.text,...(item.url ? [item.url] : [])]),
      ...channel.offers.flatMap(offer => [`${offer.name} · ${rivalLabel(offer,tr)}`,offer.url,...positionText(offer,details.insights?.terms,tr),
        ...auditPriceLines(offer,tr),...(offer.promotions ?? []),...listingTrafficLines(offer,tr),
        ...(offer.collectedAt ? [`${pick(tr,'Offer observed','Teklif gözlem tarihi')} ${date(offer.collectedAt)}`] : []),
        ...(offer.verifiedDemand ?? []).flatMap(signal => [demandText(signal,tr),signal.url]),
        ...contextualDemand(offer).flatMap(signal => [`${demandText(signal,tr)} · ${pick(tr,'contextual rank','bağlam amaçlı sıra')}`,signal.url]),
        ...contentLines(offer,tr),...(offer.auditContent ? [`${pick(tr,'Observed','Gözlem tarihi')} ${date(offer.auditContent.observedAt)}`,offer.auditContent.url,
          ...(offer.auditContent.mainImage ? [pick(tr,'Main listing image','İlanın ana görseli'),offer.auditContent.mainImage] : []),
          ...(offer.auditContent.videoUrl ? [pick(tr,'Listing video','İlan videosu'),offer.auditContent.videoUrl] : [])] : []),
        ...(offer.feedback?.examples ?? []).flatMap(example => [`“${example.text}” · ${example.rating}/5`,offer.url])]),
    ]})),
    ...details.comparisons.map(group => ({title:`${group.name} · ${pick(tr,'Across channels','Kanallar arasında')}`,
      lines:group.offers.flatMap(({channel,offer}) => [`${channel} · ${auditPriceLines(offer,tr).join(' · ')}`,offer.url])})),
  ].filter(section => section.lines.length);
}

function ReviewSamples({ details }: { details: QuickAuditDetails }) {
  if (!details.insights) return null;
  const tr = details.locale === 'tr';
  return <section className={panel}>
    <h3 className="mb-4 flex items-center gap-2 text-lg font-semibold"><MessageSquareText aria-hidden size={19} /> {pick(tr,'What buyers say','Müşteriler ne söylüyor?')}</h3>
    <div className="grid gap-3 lg:grid-cols-3">
      {Object.entries(details.insights.reviews).map(([key,group]) => <article key={key} className="space-y-3 rounded-xl border border-zinc-800 p-4">
        <h4 className="font-semibold">{(tr ? trReviewTitles : reviewTitles)[key as keyof typeof reviewTitles]}</h4>
        <ul className="space-y-1 text-sm">{reviewLines(group,tr).map(line => <li key={line}>{line}</li>)}</ul>
        {key === 'category' && <p className={subdued}>{pick(tr,categoryBasis,'Seçilen kanallardaki eşleşen ilanların örneklemidir. Kategorinin tamamını temsil etmez.')}</p>}
        {!!group.examples.length && <details className="space-y-2 text-sm">
          <summary className="cursor-pointer text-orange-300">{pick(tr,'Read review excerpts','Yorum alıntılarını oku')}</summary>
          {group.examples.map(item => <blockquote className="border-l border-zinc-700 pl-2" key={item.text}>
            <p>“{item.text}”</p><ProductSource url={item.url}>{item.rating}/5 · {topicLabel(item.topic,tr)}</ProductSource>
          </blockquote>)}
        </details>}
      </article>)}
    </div>
  </section>;
}

function OfferDetails({ offer, terms, tr }: { offer: AuditChannelOffer; terms: string[]; tr: boolean }) {
  const otherRanks = contextualDemand(offer);
  return <div className="grid gap-4 text-sm md:grid-cols-3">
    <div className="space-y-1">
      <h5 className="font-semibold">{pick(tr,'Product match','Ürün eşleşmesi')}</h5>
      <ProductSource url={offer.url}>{pick(tr,'Open listing','İlanı aç')}</ProductSource>
      {positionText(offer,terms,tr).map(line => <p className={subdued} key={line}>{line}</p>)}
      {offer.collectedAt && <p className={subdued}>{pick(tr,'Observed','Gözlem tarihi')} {date(offer.collectedAt)}</p>}
      {offer.netContent && <p>{pick(tr,'Declared quantity','Beyan edilen miktar')} {offer.netContent.amount} {offer.netContent.unit}</p>}
      {(offer.verifiedDemand ?? []).map(item => <p key={`${item.url}|${demandText(item,tr)}`}>
        <ProductSource url={item.url}>{demandText(item,tr)}</ProductSource>
      </p>)}
      {otherRanks.map(item => <p key={`${item.url}|${demandText(item,tr)}`}><ProductSource url={item.url}>{demandText(item,tr)}</ProductSource> <span className={subdued}>{pick(tr,'· contextual rank','· bağlam amaçlı sıra')}</span></p>)}
      <p>{listingTrafficLines(offer,tr)[0]}</p>
      {offer.listingTraffic && <ProductSource url={offer.listingTraffic.url}>{pick(tr,'Traffic source','Trafik kaynağı')} · {date(offer.listingTraffic.observedAt)}</ProductSource>}
    </div>
    <div className="space-y-1">
      <h5 className="font-semibold">{pick(tr,'Listing content','İlan içeriği')}</h5>
      {offer.auditContent?.mainImage && <ProductSource url={offer.auditContent.mainImage}>
        <Image src={offer.auditContent.mainImage} alt={tr ? `${offer.name} ilanının ana görseli` : `Main listing image of ${offer.name}`} width={100} height={100}
          unoptimized referrerPolicy="no-referrer" className="rounded-lg border border-zinc-700 bg-white object-contain" />
      </ProductSource>}
      {contentLines(offer,tr).map((line,index) => <p className={subdued} key={index}>{line}</p>)}
      {offer.auditContent?.videoUrl && <p><ProductSource url={offer.auditContent.videoUrl}>{pick(tr,'Open published video','Yayımlanan videoyu aç')}</ProductSource></p>}
      {offer.auditContent && <ProductSource url={offer.auditContent.url}>{pick(tr,'Product page','Ürün sayfası')} · {date(offer.auditContent.observedAt)}</ProductSource>}
    </div>
    <div className="space-y-1">
      <h5 className="font-semibold">{pick(tr,'Offers and buyer reviews','Teklifler ve müşteri yorumları')}</h5>
      {offer.promotions?.length ? <ul>{offer.promotions.map(line => <li key={line}>{line}</li>)}</ul> :
        <p className={subdued}>{offer.promotions ? pick(tr,'No campaign verified on the observed offer','İlgili teklifte kampanya doğrulanamadı') : pick(tr,fallback,'Yayımlanmış kanıt doğrulanamadı')}</p>}
      {offer.feedback?.sampled ? <>
        <p>{offer.feedback.sampled} {pick(tr,'written reviews sampled','yazılı yorum örneklendi')}</p>
        {(offer.feedback.examples ?? []).map(item => <p key={item.text}>“{item.text}” <ProductSource url={offer.url}>{item.rating}/5</ProductSource></p>)}
      </> : <p className={subdued}>{pick(tr,'No review sample verified','Yorum örneği doğrulanamadı')}</p>}
    </div>
  </div>;
}

function OfferTable({ channels, details }: { channels: AuditChannelSection[]; details: QuickAuditDetails }) {
  const tr = details.locale === 'tr';
  const [expanded,setExpanded] = useState<string | null>(null);
  const rows = channels.flatMap(channel => channel.offers.map(offer => ({channel,offer})))
    .sort((left,right) => ({own:0,rival:1,context:2}[left.offer.role]-{own:0,rival:1,context:2}[right.offer.role]));
  const showContext = details.focus !== 'competition';
  const main = rows.filter(({offer}) => showContext || offer.role !== 'context');
  const context = showContext ? [] : rows.filter(({offer}) => offer.role === 'context');
  const labels = {product:pick(tr,'Product and channel','Ürün ve kanal'),review:pick(tr,'Buyer reviews','Müşteri yorumları'),
    price:pick(tr,'Price','Fiyat'),demand:pick(tr,'Demand','Talep')};
  const columns = details.focus === 'reviews' ? [labels.product,labels.review,labels.price,labels.demand] :
    [labels.product,labels.price,labels.demand,labels.review];
  return <>
    {main.length ? <div tabIndex={0} aria-label={pick(tr,'Scrollable product comparison','Kaydırılabilir ürün karşılaştırması')} className="overflow-x-auto rounded-xl border border-zinc-800 focus-visible:ring-2 focus-visible:ring-orange-400">
      <table className="w-full min-w-[650px] text-left text-sm">
        <thead className="bg-zinc-900 text-zinc-300"><tr>{columns.map(label => <th className={cell} key={label} scope="col">{label}</th>)}</tr></thead>
        <tbody className="divide-y divide-zinc-800">
          {main.map(({channel,offer}) => {
            const key = `${channel.channel}|${offer.url}`;
            const labels = auditPriceLines(offer,tr);
            const prices = <td key="price" className={cell}>{labels.map(line => <p key={line}>{line}</p>)}{!labels.length && <span className={subdued}>{pick(tr,'Unavailable','Veri yok')}</span>}</td>;
            const demand = <td key="demand" className={cell}>
              {(['sales','rank'] as const).map(kind => {
                const data = (offer.verifiedDemand ?? []).find(item => item.kind === kind);
                return <p key={kind} className="mb-1">
                  <span className="text-xs text-zinc-400">{kind === 'sales' ? pick(tr,'Sales','Satış') : pick(tr,'Category rank','Kategori sırası')} · </span>
                  {data ? <ProductSource url={data.url}>{demandText(data,tr)}</ProductSource> : <span className={subdued}>{pick(tr,'Unverified','Doğrulanamadı')}</span>}
                </p>;
              })}
            </td>;
            const review = <td key="reviews" className={cell}>
              {offer.rating !== null ? <p>{offer.rating}/5</p> : <p className={subdued}>{pick(tr,'Rating unavailable','Puan doğrulanamadı')}</p>}
              <p className={subdued}>{offer.feedback?.sampled ? `${offer.feedback.sampled} ${pick(tr,'sampled','yorum örneklendi')}` : pick(tr,'No written sample','Yazılı yorum örneği yok')}</p>
            </td>;
            return <Fragment key={key}>
              <tr className={offer.role === 'own' ? 'bg-orange-500/5' : ''}>
                <th scope="row" className={cell + ' min-w-48 font-normal'}><button type="button" aria-expanded={expanded === key}
                  onClick={() => setExpanded(expanded === key ? null : key)}
                  className="flex items-start gap-2 text-left font-semibold hover:text-orange-300">
                  <ChevronDown className="mt-0.5 shrink-0" aria-hidden size={15} />{offer.name}</button>
                  <span className="mt-1 block text-xs text-zinc-400">{rivalLabel(offer,tr)} · {channel.label}</span>
                </th>
                {details.focus === 'reviews' ? [review,prices,demand] : [prices,demand,review]}
              </tr>
              {expanded === key && <tr><td colSpan={4} className="bg-zinc-900/60 p-4"><OfferDetails offer={offer} tr={tr} terms={details.insights?.terms ?? []} /></td></tr>}
            </Fragment>;
          })}
        </tbody>
      </table>
    </div> : <p className={subdued}>{pick(tr,'No direct rival or verified offer for your product in this channel.','Bu kanalda doğrudan rakip veya ürününüz için doğrulanmış teklif bulunmuyor.')}</p>}
    {!!context.length && <details className="mt-4 space-y-3 text-sm">
      <summary className="cursor-pointer py-2 text-orange-300">{pick(tr,'Close alternatives and other candidates','Yakın alternatifler ve diğer adaylar')} ({context.length})</summary>
      <ul className="divide-y divide-zinc-800">{context.map(({channel,offer}) => <li className="py-3" key={offer.url}>
        <ProductSource url={offer.url}>{offer.name}</ProductSource>
        <p className={subdued}>{channel.label} · {rivalLabel(offer,tr)}</p>
        {positionText(offer,undefined,tr).map(line => <p className={subdued} key={line}>{line}</p>)}
        <p className={subdued}>{auditPriceLines(offer,tr).join(' · ')}</p>
        <details className="mt-2">
          <summary className="cursor-pointer text-zinc-300">{pick(tr,'View evidence','Kanıtı gör')}</summary>
          <div className="mt-2"><OfferDetails offer={offer} tr={tr} terms={details.insights?.terms ?? []} /></div>
        </details>
      </li>)}</ul>
    </details>}
  </>;
}

export default function QuickAuditInsights({ details }: { details: QuickAuditDetails }) {
  const tr = details.locale === 'tr';
  const [scope,setScope] = useState('all');
  const channels = details.channels.filter(channel => scope === 'all' || channel.channel === scope);
  const findings = details.decisionPlan ? [] : auditFindings(details);
  const benchmarks = unitBenchmarks(details);
  const priceBands = [...benchmarks.map(({band}) => band),...standalonePriceBands(details,benchmarks)]
    .filter(band => scope === 'all' || band.channel.channel === scope);
  return <div lang={tr ? 'tr' : 'en'} className="space-y-5">
    <AuditDecisionPanel details={details} />
    {!details.decisionPlan && !!findings.length && <section className={panel}>
      <h3 className="mb-4 flex items-center gap-2 text-lg font-semibold"><ChartNoAxesCombined aria-hidden size={19} /> {pick(tr,'Priority findings','Öncelikli bulgular')}</h3>
      <div className="grid gap-3 md:grid-cols-3">{findings.map(item => <article key={item.title} className="space-y-2 rounded-xl border border-zinc-800 p-4">
        <h4 className="font-semibold text-orange-200">{item.title}</h4>
        <p className="text-sm">{item.observation}</p><p className={subdued}>{item.action}</p>
        {item.url && <ProductSource url={item.url}>{pick(tr,'Open evidence','Kaynağı aç')}</ProductSource>}
      </article>)}</div>
    </section>}
    {details.focus === 'reviews' && <ReviewSamples details={details} />}
    <section className={panel}>
      <header className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h3 className="flex items-center gap-2 text-lg font-semibold"><ClipboardList aria-hidden size={19} /> {focusLabel(details.focus,tr)}</h3>
          <p className={subdued}>{details.focus === 'competition' ? `${details.distinctRivals} ${pick(tr,'distinct direct rivals','ayrı doğrudan rakip')}` : pick(tr,'Published offers from selected channels','Seçilen kanallarda yayımlanan teklifler')}
            {details.sku && ` · SKU ${details.sku}`}</p>
          {details.targetBasis === 'saved-name' && <p className={subdued}>{pick(tr,'Searched using the saved product name. No listing for this market was saved.','Bu pazar için kayıtlı ilan olmadığı için kayıtlı ürün adıyla arandı.')}</p>}
        </div>
        <label className="space-y-1 text-sm"><span className="block text-zinc-300">{pick(tr,'Compare by channel','Kanala göre karşılaştır')}</span>
          <select value={scope} onChange={event => setScope(event.target.value)}
            className="max-w-full rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-white">
            <option value="all">{pick(tr,'All channels','Tüm kanallar')}</option>
            {details.channels.map(channel => <option key={channel.channel} value={channel.channel}>{channel.label}</option>)}
          </select>
        </label>
      </header>
      {priceBands.map(band => <p className="mb-3 text-sm text-zinc-300" key={priceBandText(band,tr)}>{priceBandText(band,tr)}</p>)}
      <OfferTable channels={channels} details={details} />
    </section>
    {details.focus !== 'reviews' && <ReviewSamples details={details} />}
    {!!details.comparisons.length && <section className={panel}>
      <h3 className="mb-3 text-lg font-semibold">{pick(tr,'Same product across channels','Kanallar arasında aynı ürün')}</h3>
      {details.comparisons.map(group => <details key={group.offers[0].offer.url} className="my-1 border-t border-zinc-800 py-3 text-sm">
        <summary className="cursor-pointer">{group.name}</summary>
        {group.offers.map(({channel,offer}) => <p className="mt-2" key={offer.url}>
          <ProductSource url={offer.url}>{channel}</ProductSource> · {auditPriceLines(offer,tr).join(' · ')}</p>)}
      </details>)}
    </section>}
    <section className={panel}>
      <h3 className="mb-2 flex items-center gap-2 text-lg font-semibold"><Globe aria-hidden size={19} /> {pick(tr,'Channel evidence','Kanal kanıtları')}</h3>
      {channels.map(channel => <details key={channel.channel} className="border-t border-zinc-800 py-3">
        <summary className="cursor-pointer font-medium">{channel.label} <span className={subdued}>· {channel.offers.length} {pick(tr,'offers','teklif')}{channel.places.length ? ` · ${channel.places.length} ${pick(tr,'locations','konum')}` : ''}</span></summary>
        <div className="mt-2 space-y-2 text-sm">
          {!channel.offers.length && !channel.places.length && <p className={subdued}>{pick(tr,'This report contains no offers or locations for this channel.','Bu raporda kanal için teklif veya konum bulunmuyor.')}</p>}
          {channel.issues.map(issue => <p key={issue} className="text-amber-200">{(tr ? trIssues : channelIssueLabels)[issue]}</p>)}
          {contentStatus(channel,tr).map(line => <p key={line}>{line}</p>)}
          {domainTraffic(channel,tr).map(item => <p key={item.text}>{item.url ? <ProductSource url={item.url}>{item.text}</ProductSource> : item.text}</p>)}
          <SourceFieldCoverage fields={channel.fields} tr={tr} />
          {([true,false] as const).map(verified => {
            const places = channel.places.filter(place => place.relationshipVerified === verified);
            return places.length ? <div key={String(verified)} className="space-y-1">
              <h4 className="flex items-center gap-2 font-semibold"><Store aria-hidden size={15} /> {verified ? pick(tr,'Verified by the publisher directory','Resmî dizinden doğrulandı') : pick(tr,'Map results with unverified affiliation','Bağlantısı doğrulanmamış harita sonuçları')}</h4>
              {places.map(place => {
                const reviews = locationReview(place);
                return <div key={`${place.url}|${place.location}`} className="border-b border-zinc-800 py-2 last:border-0">
                  <p><ProductSource url={place.url}>{place.name}</ProductSource> · {place.location}</p>
                  {locationReviews(place,tr).map(line => <p key={line} className={subdued}>{line}</p>)}
                  {place.reviewSourceUrl && <ProductSource url={place.reviewSourceUrl}>{pick(tr,'Read location reviews','Konum yorumlarını oku')}</ProductSource>}
                  {reviews?.examples.map(example => <blockquote key={example.text} className="mt-2 border-l border-zinc-700 pl-2">
                    “{example.text}” <ProductSource url={example.url}>{example.rating}/5</ProductSource>
                  </blockquote>)}
                </div>;
              })}
            </div> : null;
          })}
        </div>
      </details>)}
    </section>
  </div>;
}
