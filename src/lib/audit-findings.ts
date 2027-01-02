import type { AuditChannelOffer, AuditChannelSection, QuickAuditDetails } from '../types/audit';
import { samePackageCount } from './competition-evidence';

export const auditFitLabels = {direct:'Direct rival',near:'Close alternative',related:'Other candidate',repeat:'Same product on another channel'};
export const auditReasons = {
  'published-sales':'Matches the target product type and has a published sales count.',
  'relevant-category':'Matches the target product type and has a published best-seller rank in a relevant category.',
  'category-mismatch':'The published rank belongs to a different or insufficiently specific category.',
  'no-demand':'A qualifying sales count or relevant best-seller rank could not be verified.',
  'different-form':'The listing is related to the product but uses a different form or format.',
  incomplete:'The listing has demand evidence but other required offer or review fields could not be verified.',
  'selection-limit':'This listing qualified but was outside the report’s displayed set of distinct rivals.',
  'same-offer':'The matching product is already counted under a different channel.',
  'identity-unverified':'The listing could not be confirmed as a distinct rival.',
};

export const trafficLabels = {
  estimated:'Estimated monthly website visits',unverified:'No usable domain estimate in the source response',
  'request-failed':'Traffic source could not be read',budget:'Traffic lookup skipped within the report budget',
};

export type Benchmark = {
  channel: AuditChannelSection;
  own: AuditChannelOffer;
  rivals: AuditChannelOffer[];
  min: number;
  max: number;
  median: number;
  percentAbove: number;
};

export function unitBenchmarks(details: QuickAuditDetails): Benchmark[] {
  return details.channels.flatMap(channel => channel.offers.filter(offer => offer.role === 'own' && offer.unitPrice)
    .flatMap(own => {
      const unit = own.unitPrice!;
      const rivals = channel.offers.filter(offer => offer.role === 'rival' && offer.currency === own.currency &&
        offer.unitPrice?.unit === unit.unit && offer.unitPrice.basis === unit.basis && samePackageCount(offer.name,own.name));
      if (!rivals.length) return [];
      const prices = rivals.map(offer => offer.unitPrice!.amount).sort((a,b) => a-b);
      const median = (prices[Math.floor((prices.length-1)/2)] + prices[Math.floor(prices.length/2)]) / 2;
      return [{channel,own,rivals,min:prices[0],max:prices[prices.length-1],median,
        percentAbove:median > 0 ? (unit.amount/median-1)*100 : 0}];
    }));
}

type Finding = { title: string; observation: string; action: string; url?: string };

export function auditFindings(details: QuickAuditDetails): Finding[] {
  if (!details.insights) return [];
  const best = unitBenchmarks(details).sort((a,b) => b.rivals.length-a.rivals.length)[0];
  const difference = best ? Math.round(Math.abs(best.percentAbove)) : 0;
  const price = best && best.rivals.length >= 2 ? {
    title:'Price position',
    observation:`On ${best.channel.label}, your unit price is ${difference ? `${difference}% ${best.percentAbove > 0 ? 'above' : 'below'}` : 'within 1% of'} the median of ${best.rivals.length} comparable offers.`,
    action:best.percentAbove > 5 ? 'Test the price gap after commission and fulfilment costs, or identify a benefit that justifies it.' :
      'Use the comparable unit prices to set the promotion floor after channel costs.',
    url:best.own.url,
  } : undefined;
  const reviews = details.insights.reviews;
  const repeated = [...reviews.rivals.sample.topics].filter(item => item.negative >= 2)
    .sort((a,b) => b.negative-a.negative || Number(b.topic !== 'Packaging')-Number(a.topic !== 'Packaging'))[0];
  const review = repeated ? {
    title:repeated.topic,
    observation:`Mentioned in ${repeated.negative} of ${reviews.rivals.sample.sampled} sampled competitor reviews with ${reviews.rivals.sample.negative} low-rated reviews in that sample.`,
    action: /packaging|leakage|seals/i.test(repeated.topic) ? 'Compare the closure and shipping protection against these reported failures.' :
      'Check whether this issue recurs for your product before prioritizing a change.',
    url:reviews.rivals.examples.find(item => item.topic === repeated.topic)?.url,
  } : undefined;
  const own = details.channels.flatMap(channel => channel.offers).find(offer => offer.role === 'own' && offer.auditContent?.description);
  const audited = details.channels.flatMap(channel => channel.offers).filter(offer => offer.role === 'rival' && offer.auditContent?.description);
  const rival = own && audited.find(offer => offer.auditContent?.ingredients && !own.auditContent?.ingredients);
  const visualRival = own?.auditContent?.photos ? audited.find(offer => (offer.auditContent?.photos ?? 0) >= own.auditContent!.photos! + 2) : undefined;
  const content = rival ? {title:'Ingredient visibility',
    observation:`${rival.name} lists ingredients in the source sample. Your sampled listing did not expose an ingredients field.`,
    action:'Check how the ingredients appear on your listing and test moving them higher on the page.',url:rival.url} :
    own && visualRival ? {title:'Listing images',
      observation:`${visualRival.name} exposes ${visualRival.auditContent!.photos} product images. Your sampled listing exposes ${own.auditContent!.photos}.`,
      action:'Review which images convey pack size, use and ingredients. Test an additional image only where it answers a buyer question.',url:visualRival.url} :
    audited.length ? {title:'Listing copy',observation:`${audited.length} direct rivals expose product descriptions. Their wording and attributes are in the comparison.`,
      action:'Check which listings make the format, pack size and use explicit. Use the linked pages to compare coverage.',
      url:audited[0].url} : undefined;
  const priority = details.focus === 'reviews' ? [review,content,price] : details.focus === 'pricing' ? [price,content,review] : [price,review,content];
  return priority.flatMap(item => item ? [item] : []);
}
