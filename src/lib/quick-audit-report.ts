import { canonicalUrl } from './arena-data';
import { channelOptions, type ChannelSelection } from './channel-selection';
import { sameRivalOffer, type ChannelReportEvidence, type ChannelSourceResult } from './channel-report-evidence';
import { hasMarketEvidence, productChannel } from './competition-evidence';
import { profitScenario, type ProfitInput, type QuickAuditFocus } from './quick-audit';
import type { WeeklyObservation } from './weekly-competition';
import type { AuditChannelOffer, AuditChannelSection, QuickAuditDetails } from '../types/audit';

function offerChannel(item: WeeklyObservation) {
  return productChannel(item.url).toLowerCase().replaceAll(' ','-');
}

function showOffer(item: WeeklyObservation, role: AuditChannelOffer['role']): AuditChannelOffer {
  const {name,url,price,currency,availability,rating,reviewCount,reviewCountKind,feedback,demand,promotions,marketplacePricing,netContent} = item;
  return {name,url,price,currency,availability,rating,reviewCount,reviewCountKind,feedback,demand,promotions,marketplacePricing,netContent,role};
}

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
  profit?: ProfitInput): QuickAuditDetails {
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
  const channels = selection.channels.map(channel => {
    const source = evidence?.sources.find(item => item.channel === channel);
    const channelOffers = [...observations.values()].filter(item => offerChannel(item) === channel && (!item.currency || item.currency === currency) &&
      (item.price !== null || item.rating !== null || !!item.availability || !!item.promotions?.length || !!item.feedback?.sampled || hasMarketEvidence(item)));
    const offers = channelOffers.map(item => {
      const isOwn = ownUrls.has(canonicalUrl(item.url));
      const rival = rivalFor(item);
      const verified = !!rival && hasMarketEvidence(item);
      return {offer:showOffer(item,isOwn ? 'own' : verified ? 'rival' : 'context'),priority:isOwn ? 3 : verified ? 2 : rival ? 1 : 0};
    }).sort((left,right) => right.priority-left.priority).slice(0,12).map(item => item.offer);
    return {channel,label:labels.get(channel) ?? channel,status:source?.status ?? 'unavailable' as const,fields:source?.fields,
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
  return {selection,focus,currency,sku,distinctRivals:rivals.length,channels,comparisons,reservedUsd,...(profit ? {productCost:profit.productCost} : {})};
}
