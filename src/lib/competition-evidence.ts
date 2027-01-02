import { canonicalUrl } from './arena-data';
import { amazonMarketplace, publicUrl } from './input-validation';
import { priceComparable } from './weekly-product-comparison';
import { isPriorCompetitionPeriod, type WeeklyObservation, type WeeklyReport } from './weekly-competition';

export const MIN_VERIFIED_RIVALS = 5;
export const MAX_VERIFIED_RIVALS = 8;

export type DemandEvidence =
  | { kind: 'rank'; position: number; scope: string; metric: 'bestselling' | 'favorited' | 'reviewed'; url: string }
  | { kind: 'sales'; units: number; period: string; atLeast: boolean; url: string };
export type Feedback = {
  sampled: number; positive: number; negative: number;
  focusedLowRatings?: boolean;
  examples?: { text: string; rating: number; topic: string }[];
  topics: { topic: string; positive: number; negative: number }[];
};
export type ReportCoverage = {
  selectedChannels: string[];
  channelsWithOffers: string[];
  candidates: number;
  relevant: number;
  verified: number;
};
type TrendListing = Pick<WeeklyObservation, 'name' | 'url' | 'demand' | 'releasedAt' | 'newRelease'>;
type Newcomer = { name: string; url: string; before: number; after: number; scope: string; sales?: true; atLeast?: true };
export type CompetitionEvidence = {
  coverage: ReportCoverage;
  ownOffers: WeeklyObservation[];
  previousOwnOffers?: WeeklyObservation[];
  productFeedback: Feedback;
  categoryFeedback: Feedback;
  brands: { name: string; count: number; channels: string[]; url: string }[];
  newcomers: Newcomer[];
  trendAvailable: boolean;
  trendListings?: TrendListing[];
  comparison?: { matchedRivals: number; unresolvedLaunches: number; ready: boolean };
};

export const TR_CHANNELS: Record<string, string> = {
  'trendyol.com': 'Trendyol', 'hepsiburada.com': 'Hepsiburada', 'n11.com': 'n11',
  'pazarama.com': 'Pazarama', 'boyner.com.tr': 'Boyner',
};

export function normalizedText(text: string) {
  return text.toLocaleLowerCase('tr').normalize('NFD').replace(/\p{M}/gu, '').replaceAll('ı', 'i')
    .replace(/\bblack mulberry\b/g, 'karadut').replace(/\bextract\b/g, 'ozu');
}

export function productChannel(url: string) {
  const host = new URL(url).hostname.replace(/^www\./, '');
  const amazon = amazonMarketplace(url);
  return amazon ?? TR_CHANNELS[host] ?? (host === 'walmart.com' ? 'Walmart Marketplace' : host === 'allegro.pl' ? 'Allegro' : 'Website');
}

export function marketAcceptsListing(url: string, market: string, amazonHost?: string) {
  const host = new URL(url).hostname.replace(/^www\./, '');
  const amazon = amazonMarketplace(url);
  if (amazon) return amazon === amazonHost;
  if (TR_CHANNELS[host]) return market === 'TR';
  if (host === 'walmart.com') return market === 'US';
  if (host === 'allegro.pl') return market === 'PL';
  return true;
}

const stopwords = new Set('dogal naturel natural saf pure organik organic yogun katkısız katkisiz ev yapimi yerli soguk sikim konsantre konsantresi gr kg gram ml lt litre cc adet paket pack pcs ve and with for set'.split(' '));

export function productTerms(name: string, brand = '') {
  let clean = normalizedText(name);
  const brandName = normalizedText(brand).trim();
  if (brandName && clean.includes(brandName)) clean = clean.replace(brandName, ' ');
  clean = clean.replace(/\b(\d+)\s+w(?:atts?)?\b/g, '$1w');
  return [...new Set((clean.match(/\b\d+w\b|[a-z]+[a-z0-9]*/g) ?? []).filter(term => term.length > 1 && !stopwords.has(term)))];
}

export function hasComparableProductName(name: string, terms: string[]) {
  const chargerTerms = new Set(['sarj', 'chargeur', 'caricatore', 'ladegerat', 'carregador', 'ladowarka']);
  const term = (word: string) => chargerTerms.has(word) ? 'charger' : word;
  const words = productTerms(name).map(term);
  const available = new Set(words);
  const conflictingForms = ['pekmez', 'surup', 'surubu', 'syrup', 'macun', 'toz', 'powder', 'kurusu', 'candy', 'recel'];
  if (terms.length === 2 && terms[1] === 'ozu') {
    if (words[words.indexOf(terms[0]) + 1] !== 'ozu') return false;
    if (/\d\s*(?:kg|g|gr|gram|ml|l)\b[^+]*\+\s*[^+]*\d\s*(?:kg|g|gr|gram|ml|l)\b/i.test(name)) return false;
  }
  return terms.length > 0 && terms.every(word => available.has(term(word))) &&
    !conflictingForms.some(form => available.has(form) && !terms.includes(form));
}

function declaredPackCount(name: string): number | null | undefined {
  const label = normalizedText(name);
  if (/\d\s*(?:kg|gr|gram|g|ml|lt)\b\s*\+\s*\d/.test(label)) return null;
  const words = {iki:2,uc:3,dort:4,cift:2,two:2,three:3,four:4,double:2};
  const word = label.match(/\b(iki|uc|dort|cift|two|three|four|double)[\s-]+(?:sise|kavanoz|paket|adet|pack|bottles?|jars?)\b/)?.[1];
  const counts = [
    label.match(/\b([2-9]|[1-9]\d+)\s*(?:['’-]\s*)?(?:li|lu|adet|sise|kavanoz|paket|pack|bottles?|jars?|pieces?|pcs)\b/)?.[1],
    label.match(/\b([2-9]|[1-9]\d*)\s*[x×*]\s*\d/)?.[1],
    label.match(/\d\s*(?:kg|gr|g|ml|lt)\s*[x×*]\s*([2-9]|[1-9]\d+)\b/)?.[1],
    label.match(/\b(?:pack of|set of|lot de|paquete de)\s*([2-9]|[1-9]\d+)\b/)?.[1],
    word ? words[word as keyof typeof words] : undefined,
  ].flatMap(value => value ? [Number(value)] : []);
  const [count] = counts;
  return counts.some(value => value !== count) ? null : count;
}

export function hasMultipackLabel(name: string) {
  return declaredPackCount(name) !== undefined;
}

export function samePackageCount(name: string, other: string) {
  const count = declaredPackCount(name);
  return count !== null && count === declaredPackCount(other);
}

export function packFromLabel(name: string): WeeklyObservation['netContent'] {
  const label = normalizedText(name);
  const measures = [...label.matchAll(/\b(\d{1,5}(?:[.,]\d{1,2})?)\s*(kg|gr|gram|g|ml|cc|lt|litre|l)\b/g)];
  if (!measures.length || hasMultipackLabel(name) || measures.length > 1 && /[+×*]/.test(label)) return undefined;
  const sizes = measures.map(([, value, raw]) => ({
    amount:Number(value.replace(',', '.')) * (['kg','lt','litre','l'].includes(raw) ? 1000 : 1),
    unit:['kg','gr','gram','g'].includes(raw) ? 'g' as const : 'ml' as const,
  }));
  const [size] = sizes;
  return Number.isFinite(size.amount) && size.amount > 0 &&
    sizes.every(item => item.amount === size.amount && item.unit === size.unit) ? size : undefined;
}

function publicInteger(value: string) {
  const number = Number(value.replace(/[.,\s]/g, ''));
  return Number.isSafeInteger(number) && number > 0 ? number : null;
}

function amazonMonthlyBadge(text: string, url: string): DemandEvidence | undefined {
  const host = amazonMarketplace(url);
  if (!host) return;
  const patterns: Record<string, RegExp> = {
    'amazon.com.tr': /^gecen ay ([\d.,\s]+?)(?:\s*(b|bin))?\s+adetten fazla satin alindi$/,
    'amazon.de': /^([\d.,\s]+)\+\s+gekauft mal im letzten monat$/,
    'amazon.fr': /^plus de ([\d.,\s]+?)(?:\s*(k))?\s+achetes au cours du mois dernier$/,
    'amazon.es': /^([\d.,\s]+)\+\s+comprados el mes pasado$/,
    'amazon.nl': /^([\d.,\s]+)\+\s+gekocht in de afgelopen maand$/,
  };
  const match = (host === 'amazon.com.be' ? patterns['amazon.fr'].exec(text) ?? patterns['amazon.nl'].exec(text) :
    patterns[host]?.exec(text));
  if (!match) return;
  const units = match[2] ? Math.round(Number(match[1].replaceAll('.', '').replace(',', '.')) * 1000) : publicInteger(match[1]);
  if (units && Number.isSafeInteger(units) && units > 0) return { kind:'sales',units,atLeast:true,period:'Past month',url };
}

// Input is product-scoped publisher text. Generic card order, stock, reviews and favorites are not sales counts.
export function demandFromText(text: string, url: string): DemandEvidence | undefined {
  if (productChannel(url) === 'Website') return undefined;
  const clean = normalizedText(text).replace(/\s+/g, ' ').trim();
  const ranked = clean.match(/^(en cok satan(?:lar)?|en cok satilan(?:lar)?|en cok favorilenen|en cok degerlendirilen)\s+([^#]{3,85}?)\s*#\s*(\d{1,6})\b/i);
  if (ranked && !/^(urun|marka|satici|bu|tamamen)\b/.test(ranked[2].trim())) {
    const position = publicInteger(ranked[3]);
    if (position) return { kind: 'rank', position, scope: ranked[2].trim(), metric: ranked[1].includes('favori') ? 'favorited' : ranked[1].includes('deger') ? 'reviewed' : 'bestselling', url };
  }
  const enRank = clean.match(/^(?:best sellers rank:?\s*)?#\s*([\d,]+)\s+in\s+([^#()]{3,95}?)(?:\s*\(|$)/i);
  if (enRank && amazonMarketplace(url)) {
    const position = publicInteger(enRank[1]);
    if (position) return { kind: 'rank', position, scope: enRank[2].trim(), metric: 'bestselling', url };
  }
  if (productChannel(url) === 'Walmart Marketplace') {
    // A product-scoped publisher badge may contain subscription or promotion copy after the count.
    const badge = clean.match(/^([\d,.]+)([km])?\s*(\+)? bought since yesterday(?=\s|[,!.]|$)/i);
    const scale = badge?.[2] === 'k' ? 1000 : badge?.[2] === 'm' ? 1_000_000 : 1;
    const units = badge && (scale === 1 ? publicInteger(badge[1]) : Number(badge[1].replaceAll(',', '')) * scale);
    if (badge && units && Number.isSafeInteger(units)) {
      return { kind:'sales', units, atLeast:!!badge[3], period:'Since yesterday', url };
    }
  }
  const localized = amazonMonthlyBadge(clean,url);
  if (localized) return localized;
  const english = clean.match(/^([\d,.]+)([kKmM])?\s*(\+)?\s+bought in (?:the )?past (month|week)\b/);
  const turkish = clean.match(/^son\s+(\d{1,3})\s+gunde\s+([\d.]+)\s*(\+)?\s*(?:adet\s+)?(?:satildi|satin alindi)\b/);
  const trendyol = productChannel(url) === 'Trendyol' && clean.match(/^(?:son )?(\d{1,3}) gunde ([\d.]+(?:,\d{1,2})?)\s*(b|bin)?\s*(\+)?\s+urun satildi[!.]?$/);
  if (trendyol) {
    const [, days, count, thousands, lowerBound] = trendyol;
    const units = thousands ? Number(count.replaceAll('.', '').replace(',', '.')) * 1000 : publicInteger(count);
    if (units && Number.isSafeInteger(units) && Number(days) > 0) return {
      kind: 'sales', units, period: `Past ${days} days`, atLeast: !!lowerBound, url,
    };
  }
  if (english) {
    const factor = english[2] === 'k' ? 1000 : english[2] === 'm' ? 1_000_000 : 1;
    const units = factor === 1 ? publicInteger(english[1]) : Number(english[1].replace(',', '')) * factor;
    if (units && Number.isSafeInteger(units)) return {
      kind: 'sales', units, period: english[4] === 'month' ? 'Past month' : 'Past week', atLeast: !!english[3], url,
    };
  }
  if (turkish) {
    const units = publicInteger(turkish[2]);
    if (units && Number(turkish[1]) > 0) return { kind: 'sales', units, period: `Past ${turkish[1]} days`, atLeast: !!turkish[3], url };
  }
}

export function hasMarketEvidence(item: WeeklyObservation) {
  const channel = productChannel(item.url);
  return channel !== 'Website' && (item.demand?.some(evidence => {
    const source = publicUrl(evidence.url);
    if (!source?.startsWith('https:') || productChannel(source) !== channel) return false;
    if (evidence.kind === 'sales') return Number.isSafeInteger(evidence.units) && evidence.units > 0 && !!evidence.period.trim();
    return evidence.metric === 'bestselling' && Number.isSafeInteger(evidence.position) && evidence.position > 0 && !!evidence.scope.trim();
  }) ?? false);
}

const topics = [
  ['Taste and texture', /taste|flavo[u]?r|texture|lezzet|tat|tad[ıi]|k[ıi]vam|smak|konsystencj/iu],
  ['Packaging', /packag|ambalaj|paket|s[ıi]z[ıi]nt[ıi]|kavanoz|k[ıi]r[ıi]lm[ıi][şs]|d[öo]k[üu]l|opakowani/iu],
  ['Delivery', /deliver|shipping|kargo|teslim(?:at| edildi)|sipari[şs].{0,30}gelmedi|dostaw|przesyłk/iu],
  ['Value and price', /price|value|fiyat|pahal[ıi]|ucuz|\bcen(?:a|y|ie|ę)\b|opłacaln/iu],
  ['Quality and performance', /quality|kalite|performans|etki|dayan[ıi]k|bozuk|jakoś[cć]|wykonani|trwałoś|zepsu|wydajnoś/iu],
  ['Authenticity', /authentic|counterfeit|or[iı]jinal|orjinal|sahte/iu],
  ['Children’s acceptance', /(?:[çc]ocuk|k[ıi]z[ıi]m|o[ğg]lum).{0,36}(?:sev|be[ğg]en|i[çc]m|yem|kullan)|(?:child|kids?).{0,24}(?:lik|lov|eat|drink)/iu],
  ['Size and quantity', /size|miktar|kucuk|k[üu][çc][üu]k|boyut|gramaj/iu],
  ['Ingredients', /ingredient|i[çc]erik|şeker|seker|katk[ıi]/iu],
] as const;

const auditReviewTopics = [
  ['Leakage', /siz(dir|inti)|ak(mis|iyor|mis)|dokul|leak|spil/],
  ['Damaged packaging', /kirik|kirilmis|catlak|ezik|parcalan|broken|damaged|cracked/],
  ['Seals and freshness', /(?:kapa[kgi]|muhur|seal).{0,20}(?:acik|open|gevsek|loose)|bayat|stale/],
] as const;

export function feedbackFromReviews(reviews: { text: string; rating: number }[], audit = false): Feedback {
  const valid = [...new Map(reviews.filter(row => row.text.trim().length >= 6 && Number.isFinite(row.rating) && row.rating >= 1 && row.rating <= 5)
    .map(row => [normalizedText(row.text).trim(), row])).values()].slice(0, 40);
  const positive = valid.filter(row => row.rating >= 4);
  const negative = valid.filter(row => row.rating <= 2);
  const extraTopics = audit ? [...auditReviewTopics, ...topics] : topics;
  const matches = (pattern: RegExp, value: string) => pattern.test(value) || pattern.test(normalizedText(value));
  const examples = audit ? [positive,negative].flatMap(group => group.flatMap(review => {
    const match = extraTopics.find(([,pattern]) => matches(pattern,review.text));
    if (!match) return [];
    const [topic,pattern] = match;
    const clean = review.text.replace(/<[^>]*>/g,' ').replace(/https?:\/\/\S+|[\w.+-]+@[\w.-]+|(?:\+?\d[\d ().-]{7,}\d)|@\w+/g,' ').trim();
    const words = clean.split(/\s+/);
    const start = words.findIndex((word,index) => matches(pattern,[word,...words.slice(index+1,index+3)].join(' ')));
    if (start === -1) return [];
    const from = Math.max(start-3,0);
    const snippet = words.slice(from,from+12).join(' ').slice(0,110).trim();
    return snippet.length >= 6 ? [{text:(from ? '…' : '') + snippet + (words.length-from > 12 || snippet.length === 110 ? '…' : ''),
      rating:review.rating,topic}] : [];
  }).slice(0,2)) : [];
  return {
    ...(examples.length ? {examples} : {}),
    sampled: valid.length, positive: positive.length, negative: negative.length,
    topics: extraTopics.map(([topic, pattern]) => ({
      topic, positive: positive.filter(review => (audit ? matches(pattern,review.text) : pattern.test(review.text))).length,
      negative: negative.filter(review => (audit ? matches(pattern,review.text) : pattern.test(review.text))).length,
    })).filter(topic => topic.positive || topic.negative),
  };
}

export function combineFeedback(list: WeeklyObservation[]): Feedback {
  const sampled = list.map(item => item.feedback).filter((item): item is Feedback => !!item?.sampled);
  return {
    sampled: sampled.reduce((n, item) => n + item.sampled, 0),
    positive: sampled.reduce((n, item) => n + item.positive, 0),
    negative: sampled.reduce((n, item) => n + item.negative, 0),
    ...(sampled.some(item => item.focusedLowRatings) ? { focusedLowRatings:true } : {}),
    topics: [...auditReviewTopics,...topics].flatMap(([topic]) => {
      const counts = sampled.flatMap(item => item.topics.filter(value => value.topic === topic));
      const positive = counts.reduce((n, value) => n + value.positive, 0);
      const negative = counts.reduce((n, value) => n + value.negative, 0);
      return positive || negative ? [{ topic, positive, negative }] : [];
    }),
  };
}

export function hasReviewThemes(feedback: Feedback) {
  return feedback.topics.some(topic => topic.positive > 0) && feedback.topics.some(topic => topic.negative > 0);
}

function fullOffer(item: WeeklyObservation, currency: string | null) {
  return item.price !== null && item.currency === currency && !!currency && !!item.availability && item.rating !== null &&
    item.reviewCount !== null && Array.isArray(item.promotions);
}

export function sameVariant(main: Pick<WeeklyObservation,'name'|'gtin'|'netContent'>,
  item: WeeklyObservation, terms: string[], brand: string) {
  const referenceMultipack = hasMultipackLabel(main.name);
  if (!samePackageCount(main.name,item.name)) return false;
  if (item.gtin && main.gtin) return item.gtin === main.gtin;
  const owner = normalizedText(brand);
  if (referenceMultipack || !owner || normalizedText(item.brand ?? '') !== owner || !main.netContent || !item.netContent) return false;
  return main.netContent.amount === item.netContent.amount && main.netContent.unit === item.netContent.unit &&
    hasComparableProductName(item.name, terms);
}

export function selectCompetition(main: WeeklyObservation | null, list: WeeklyObservation[], brand: string, terms: string[], channels: string[], ideaCurrency = 'TRY',
  qualifies: (item: WeeklyObservation) => boolean = hasMarketEvidence) {
  const owned = new Map<string, WeeklyObservation>(main ? [[productChannel(main.url), main]] : []);
  const currency = main ? main.currency : ideaCurrency;
  const selected = new Map<string, WeeklyObservation>();
  let relevant = 0;
  for (const item of list) {
    if (canonicalUrl(item.url) === canonicalUrl(main?.url)) continue;
    const channel = productChannel(item.url);
    if (channel !== 'Website' && channels.length && !channels.includes(channel)) continue;
    if (!item.brand || !hasComparableProductName(item.name, terms)) continue;
    if (main && sameVariant(main, item, terms, brand)) {
      if (!owned.has(channel) && fullOffer(item, currency)) owned.set(channel, item);
      continue;
    }
    const itemBrand = normalizedText(item.brand);
    if (itemBrand === normalizedText(brand) || itemBrand === normalizedText(main?.brand ?? brand)) continue;
    if (main?.netContent && item.netContent && main.netContent.unit !== item.netContent.unit &&
      [main.netContent.unit, item.netContent.unit].includes('item')) continue;
    relevant++;
    if (!fullOffer(item, currency) || !qualifies(item)) continue;
    const identity = [itemBrand, productTerms(item.name, item.brand).sort().join(' ')].join('|');
    if (!selected.has(identity) && ![...selected.values()].some(old => old.gtin && item.gtin === old.gtin)) selected.set(identity, item);
  }
  const matches = [...selected.values()];
  const firstPerChannel = new Map<string, WeeklyObservation>();
  for (const item of matches) {
    const channel = productChannel(item.url);
    if (!firstPerChannel.has(channel)) firstPerChannel.set(channel, item);
  }
  const competitors = [...new Set([...firstPerChannel.values(), ...matches])].slice(0, MAX_VERIFIED_RIVALS);
  return {
    competitors, ownOffers: [...owned.values()],
    trendListings: matches.slice(0, 40).map(({ name, url, demand, releasedAt, newRelease }) => ({ name, url, demand, releasedAt, newRelease })),
    coverage: {
      selectedChannels: channels, channelsWithOffers: [...new Set([...competitors, ...owned.values()].map(item => productChannel(item.url)))],
      candidates: list.length, relevant, verified: competitors.length,
    },
  };
}

function compareDemand(item: TrendListing, prior: TrendListing | undefined) {
  const movements: { change: Newcomer; fast: boolean }[] = [];
  for (const evidence of item.demand ?? []) {
    const source = canonicalUrl(evidence.url);
    if (!source) continue;
    for (const older of prior?.demand ?? []) {
      if (canonicalUrl(older.url) !== source) continue;
      if (evidence.kind === 'rank' && older.kind === 'rank' && evidence.metric === 'bestselling' && older.metric === 'bestselling' &&
        normalizedText(older.scope) === normalizedText(evidence.scope)) {
        movements.push({ change:{ name:item.name,url:item.url,before:older.position,after:evidence.position,scope:evidence.scope },
          fast:older.position - evidence.position >= Math.max(5, older.position * 0.25) });
      }
      if (evidence.kind === 'sales' && older.kind === 'sales' && normalizedText(older.period) === normalizedText(evidence.period)) {
        // A published minimum is comparable as a badge. An earlier minimum cannot prove how much sales grew.
        const fast = !older.atLeast && evidence.units - older.units >= Math.max(5, older.units * 0.25);
        movements.push({ change:{ name:item.name,url:item.url,before:older.units,after:evidence.units,
          scope:evidence.period,sales:true,...(evidence.atLeast ? { atLeast:true } : {}) }, fast });
      }
    }
  }
  return movements;
}

export function buildCompetitionEvidence(current: ReturnType<typeof selectCompetition>, previous?: WeeklyReport | null, now = Date.now()): CompetitionEvidence {
  const { competitors, ownOffers, coverage, trendListings } = current;
  const comparableWindow = !!previous?.competition && isPriorCompetitionPeriod(previous.observedAt, now);
  const previousRivals = new Map(previous?.competitors.map(item => [canonicalUrl(item.url), item]));
  const previousTrend = new Map((previous?.competition?.trendListings ?? previous?.competitors)?.map(item => [canonicalUrl(item.url), item]));
  const newcomers: Newcomer[] = [];
  let trendAvailable = false;
  let unresolvedLaunches = 0;
  const comparablePrices = new Set(competitors.filter(item => priceComparable(item, previousRivals.get(canonicalUrl(item.url))))
    .map(item => canonicalUrl(item.url)));
  let matchedRivals = 0;
  const tracked = ownOffers[0];
  const trackedPrice = comparableWindow && !!tracked && canonicalUrl(tracked.url) === canonicalUrl(previous?.product.url) && priceComparable(tracked, previous?.product);
  if (comparableWindow) {
    for (const item of trendListings) {
      const key = canonicalUrl(item.url);
      const signals = compareDemand(item, previousTrend.get(key));
      if (signals.length) {
        trendAvailable = true;
        if (comparablePrices.has(key)) matchedRivals++;
      }
      const fast = signals.find(signal => signal.fast);
      if (!fast) continue;
      const launch = Date.parse(item.releasedAt ?? '');
      const recent = Number.isFinite(launch) && launch <= now ? now - launch <= 60 * 86_400_000 : item.newRelease;
      if (recent === true) newcomers.push(fast.change);
      if (recent === undefined) unresolvedLaunches++;
    }
  }
  const brands = new Map<string, { name: string; count: number; channels: string[]; url: string }>();
  for (const item of competitors) {
    if (!item.brand) continue;
    const key = normalizedText(item.brand);
    const record = brands.get(key) ?? { name: item.brand, count: 0, channels: [], url: item.url };
    record.count++;
    record.channels = [...new Set([...record.channels, productChannel(item.url)])];
    brands.set(key, record);
  }
  return {
    coverage, ownOffers, previousOwnOffers: comparableWindow ? previous.competition?.ownOffers : undefined,
    productFeedback: combineFeedback(ownOffers), categoryFeedback: combineFeedback(competitors),
    brands: [...brands.values()].sort((a, b) => b.count - a.count), newcomers, trendAvailable, trendListings,
    comparison: { matchedRivals, unresolvedLaunches, ready: trackedPrice && matchedRivals >= MIN_VERIFIED_RIVALS && unresolvedLaunches === 0 },
  };
}
