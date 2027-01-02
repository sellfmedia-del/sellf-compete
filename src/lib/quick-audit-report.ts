import { auditDemand, auditFit, auditReviewGroup, auditTarget, auditUnitPrice, type TrafficCheck } from './audit-insights';
import { canonicalUrl } from './arena-data';
import { channelOptions, type ChannelSelection } from './channel-selection';
import { sameRivalOffer, type ChannelReportEvidence, type ChannelSourceResult } from './channel-report-evidence';
import { combineFeedback, hasComparableProductName, hasMarketEvidence, normalizedText, productChannel, sameVariant } from './competition-evidence';
import { profitScenario, type ProfitInput, type QuickAuditFocus } from './quick-audit';
import type { WeeklyObservation } from './weekly-competition';
import type { AuditChannelOffer, AuditChannelSection, QuickAuditDetails } from '../types/audit';

function offerChannel(item: WeeklyObservation) {
  return productChannel(item.url).toLowerCase().replaceAll(' ','-');
}

function showOffer(item: WeeklyObservation, role: AuditChannelOffer['role']): AuditChannelOffer {
  const {name,url,price,currency,availability,rating,reviewCount,reviewCountKind,feedback,demand,promotions,marketplacePricing,
    netContent,collectedAt,auditContent,listingTraffic,brand} = item;
  return {name,url,price,currency,availability,rating,reviewCount,reviewCountKind,feedback,demand,promotions,marketplacePricing,netContent,
    collectedAt,auditContent,listingTraffic,brand,role};
}

type AuditEvidence = {
  terms: string[];
  traffic: TrafficCheck[];
  contentBudget: boolean;
  contentReadFailed: boolean;
};

function channelIssues(source: ChannelSourceResult | undefined): AuditChannelSection['issues'] {
  const attempts = source?.attempts ?? [];
  const issues: AuditChannelSection['issues'] = [];
  if (attempts.some(a => ['request-failed','invalid-response','cancelled','unconfigured'].includes(a.status))) issues.push('request-failed');
  if (source?.status === 'budget' || attempts.some(a => a.status === 'budget')) issues.push('budget');
  if (!source?.offers && attempts.some(a => ['no-comparable-offers','empty'].includes(a.status))) issues.push('no-match');
  if (!issues.length && (!source || source.status === 'unavailable')) issues.push('unverified');
  return issues;
}

export function quickAuditDetails(selection: ChannelSelection, focus: QuickAuditFocus, currency: string, reservedUsd: number,
  evidence?: ChannelReportEvidence, rivals: WeeklyObservation[] = [], own: WeeklyObservation[] = [], sku?: string,
  profit?: ProfitInput, analysis?: AuditEvidence): QuickAuditDetails {
  const options = channelOptions(selection.market);
  const labels = new Map([...options.online,...options.offline].map(item => [item.id,item.label]));
  const ownUrls = new Set(own.map(item => canonicalUrl(item.url)));
  const observations = new Map<string,WeeklyObservation>();
  for (const offer of [...own,...rivals,...(evidence?.auditOffers ?? [])]) {
    const key = canonicalUrl(offer.url);
    if (key && !observations.has(key)) observations.set(key,offer);
  }
  const rivalFor = (item: WeeklyObservation) => rivals.find(rival => canonicalUrl(rival.url) === canonicalUrl(item.url) ||
    (offerChannel(rival) !== offerChannel(item) && sameRivalOffer(rival,item)));
  const ownReference = own.find(item => item.brand);
  const ownBrand = ownReference?.brand;
  const verifiedOwn = [...own];
  if (analysis && ownReference && ownBrand) {
    for (const [key,item] of observations) {
      if (!ownUrls.has(key) && sameVariant(ownReference,item,analysis.terms,ownBrand)) {
        ownUrls.add(key);
        verifiedOwn.push(item);
      }
    }
  }
  const scope = analysis ? auditTarget(analysis.terms,verifiedOwn) : undefined;
  const primary = new Set(rivals.map(item => canonicalUrl(item.url)));
  const channels = selection.channels.map(channel => {
    const source = evidence?.sources.find(item => item.channel === channel);
    const channelOffers = [...observations.values()].filter(item => offerChannel(item) === channel && (!item.currency || item.currency === currency) &&
      (item.price !== null || item.rating !== null || !!item.availability || !!item.promotions?.length || !!item.feedback?.sampled || hasMarketEvidence(item)));
    const offers = channelOffers.map(item => {
      const key = canonicalUrl(item.url);
      const isOwn = ownUrls.has(key);
      const rival = rivalFor(item);
      const verified = scope ? primary.has(key) : !!rival && hasMarketEvidence(item);
      const offer = showOffer(item,isOwn ? 'own' : verified ? 'rival' : 'context');
      if (scope) {
        offer.unitPrice = auditUnitPrice(item);
        offer.verifiedDemand = auditDemand(item,scope);
        if (!isOwn) {
          const assessment = auditFit(item,scope);
          const duplicate = !verified && !!rival;
          const sameBrand = ownBrand && normalizedText(item.brand ?? '') === normalizedText(ownBrand);
          offer.fit = verified ? 'direct' : duplicate ? 'repeat' : sameBrand || assessment.fit === 'direct' ? 'related' : assessment.fit;
          offer.reason = verified ? assessment.reason : duplicate ? 'same-offer' : sameBrand ? 'identity-unverified' :
            assessment.fit === 'direct' ? (!item.feedback?.sampled || item.price === null || !item.availability ||
              item.rating === null || item.reviewCount === null || !item.promotions ? 'incomplete' : 'selection-limit') : assessment.reason;
          if (duplicate) offer.relatedTo = rival.name;
        }
      }
      return {offer,priority:isOwn ? 5 : verified ? 4 : rival ? 3 : offer.fit === 'near' ? 2 : 1};
    }).sort((left,right) => right.priority-left.priority).slice(0,12).map(item => item.offer);
    const contentOffers = offers.filter(item => item.role !== 'context');
    const channelDomains = new Set(offers.map(item => new URL(item.url).hostname.toLowerCase().replace(/^www\./,'')));
    const traffic = analysis?.traffic.filter(item => channelDomains.has(item.domain));
    return {channel,label:labels.get(channel) ?? channel,status:source?.status ?? 'unavailable' as const,fields:source?.fields,
      ...(analysis ? {traffic,contentCoverage:{checked:contentOffers.length,
        verified:contentOffers.filter(offer => !!offer.auditContent).length,
        ...(channel === 'trendyol' && analysis.contentBudget ? {budget:true} : {}),
        ...(channel === 'trendyol' && analysis.contentReadFailed ? {requestFailed:true} : {})}} : {}),
      offers,places:(evidence?.locations ?? []).filter(place => place.sourceChannel === channel).slice(0,12),
      issues:profit ? [] : channelIssues(source),...(profit ? {profit:profitScenario(profit,channel)} : {})};
  });
  const groups = focus === 'competition' ? rivals : [...observations.values()].filter(item => !ownUrls.has(canonicalUrl(item.url)));
  const grouped = new Set<string>();
  const comparisons = groups.flatMap(item => {
    const matches = channels.flatMap(channel => channel.offers.filter(offer => {
      const key = canonicalUrl(offer.url);
      const candidate = observations.get(key);
      return !grouped.has(key) && offer.role !== 'own' && candidate &&
        (key === canonicalUrl(item.url) || (offerChannel(item) !== channel.channel && sameRivalOffer(item,candidate)));
    }).slice(0,1).map(offer => ({channel:channel.label,offer})));
    if (matches.length < 2) return [];
    matches.forEach(({offer}) => grouped.add(canonicalUrl(offer.url)));
    return [{name:item.name,offers:matches}];
  });
  const ownOnChannels = channels.flatMap(channel => {
    const offer = channel.offers.find(candidate => candidate.role === 'own');
    return offer ? [{channel:channel.label,offer}] : [];
  });
  if (ownOnChannels.length > 1) comparisons.unshift({name:ownOnChannels[0].offer.name,offers:ownOnChannels});
  const productReviews = [...verifiedOwn].filter(item => item.feedback?.sampled).sort((a,b) => (b.feedback?.sampled ?? 0)-(a.feedback?.sampled ?? 0)).slice(0,1);
  const categoryPool = new Map<string,WeeklyObservation>();
  if (scope) for (const item of [...rivals,...observations.values()]) {
    const key = canonicalUrl(item.url);
    if (ownUrls.has(key) || (ownBrand && normalizedText(item.brand ?? '') === normalizedText(ownBrand)) ||
      !item.feedback?.sampled || !hasComparableProductName(item.name,scope.terms)) continue;
    const duplicate = [...categoryPool.values()].find(other => canonicalUrl(other.url) === key || sameRivalOffer(other,item));
    if (!duplicate) categoryPool.set(key,item);
  }
  const category = [...categoryPool.values()];
  const insights = analysis ? {terms:analysis.terms,reviews:{product:auditReviewGroup(productReviews,combineFeedback(productReviews)),
    rivals:auditReviewGroup(rivals,combineFeedback(rivals)),category:auditReviewGroup(category,combineFeedback(category))}} : undefined;
  return {selection,focus,currency,sku,insights,distinctRivals:rivals.length,channels,comparisons,reservedUsd,...(profit ? {productCost:profit.productCost} : {})};
}
