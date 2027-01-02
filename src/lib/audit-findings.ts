import type { AuditChannelOffer, AuditChannelSection, QuickAuditDetails } from '../types/audit';
import { normalizedText, samePackageCount } from './competition-evidence';
import type { UnitPrice } from './audit-insights';

export const auditTopicLabels: Record<string,string> = {
  'Taste and texture':'Tat ve kıvam',Packaging:'Ambalaj',Delivery:'Teslimat','Value and price':'Fiyat ve değer',
  'Quality and performance':'Kalite ve performans',Authenticity:'Orijinallik','Children’s acceptance':'Çocukların beğenisi',
  'Size and quantity':'Boyut ve miktar',Ingredients:'İçindekiler',Leakage:'Sızıntı',
  'Damaged packaging':'Hasarlı ambalaj','Seals and freshness':'Kapak, mühür ve tazelik',
};

export const turkishAuditFit = {direct:'Doğrudan rakip',near:'Yakın alternatif',related:'Diğer aday',repeat:'Başka kanalda aynı ürün'};
export const turkishAuditReasons = {
  'published-sales':'Ürün türü eşleşiyor ve yayımlanmış satış adedi var.',
  'relevant-category':'Ürün türü eşleşiyor ve ilgili kategoride yayımlanmış çok satan sırası var.',
  'category-mismatch':'Yayımlanmış sıra farklı veya çok geniş bir kategoriye ait.',
  'no-demand':'Satış adedi veya ilgili kategoride çok satan sırası doğrulanamadı.',
  'different-form':'Ürün ilgili ancak formu veya kullanım biçimi farklı.',
  incomplete:'Talep kanıtı var ancak teklif veya yorum alanları doğrulanamadı.',
  'selection-limit':'Aday koşulları sağladı, gösterilecek farklı rakip sayısının dışında kaldı.',
  'same-offer':'Eşleşen ürün başka bir kanalda zaten sayıldı.',
  'identity-unverified':'İlanın ayrı bir rakip ürüne ait olduğu doğrulanamadı.',
};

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
  'not-checked':'Traffic lookup skipped at the report’s domain limit',
};

type PricedOffer = AuditChannelOffer & { unitPrice: UnitPrice; currency: string };
export type PriceBand = {
  channel: AuditChannelSection;
  basis: UnitPrice['basis'];
  unit: UnitPrice['unit'];
  currency: string;
  packCount: number;
  offers: PricedOffer[];
  min: number;
  max: number;
  median: number;
};
type Benchmark = { own: PricedOffer; band: PriceBand; percentAbove: number };

function pricedOffer(offer: AuditChannelOffer): offer is PricedOffer {
  return !!offer.currency && !!offer.unitPrice && Number.isFinite(offer.unitPrice.amount) && offer.unitPrice.amount > 0;
}

function priceBand(channel: AuditChannelSection, offers: PricedOffer[]): PriceBand {
  const [first] = offers;
  const prices = offers.map(offer => offer.unitPrice.amount).sort((a,b) => a-b);
  return {channel,offers,currency:first.currency,basis:first.unitPrice.basis,unit:first.unitPrice.unit,
    packCount:first.unitPrice.packCount ?? 1,min:prices[0],max:prices[prices.length-1],
    median:(prices[Math.floor((prices.length-1)/2)] + prices[Math.floor(prices.length/2)]) / 2};
}

function rivalPrices(channel: AuditChannelSection, focus: QuickAuditDetails['focus']) {
  const offers = new Map<string,PricedOffer>();
  for (const offer of channel.offers) {
    if (!pricedOffer(offer) || offer.role === 'own' ||
      (offer.role !== 'rival' && offer.fit !== 'repeat' && (focus !== 'pricing' || !offer.comparableProduct))) continue;
    const key = [offer.brand ? normalizedText(offer.brand) : offer.url,normalizedText(offer.name),offer.unitPrice.packCount].join('|');
    if (!offers.has(key)) offers.set(key,offer);
  }
  return [...offers.values()];
}

export function unitBenchmarks(details: QuickAuditDetails): Benchmark[] {
  return details.channels.flatMap(channel => {
    const owned = new Map<string,PricedOffer>();
    for (const offer of channel.offers) {
      if (offer.role !== 'own' || !pricedOffer(offer)) continue;
      const unit = offer.unitPrice;
      const key = [offer.currency,unit.unit,unit.basis,unit.packCount ?? offer.name].join('|');
      if (!owned.has(key)) owned.set(key,offer);
    }
    const rivalsInChannel = rivalPrices(channel,details.focus);
    return [...owned.values()].flatMap(own => {
      const unit = own.unitPrice;
      const rivals = rivalsInChannel.filter(offer => offer.currency === own.currency &&
        offer.unitPrice.unit === unit.unit && offer.unitPrice.basis === unit.basis &&
        (unit.packCount === undefined || offer.unitPrice.packCount === undefined ? samePackageCount(offer.name,own.name) :
          unit.packCount === offer.unitPrice.packCount));
      if (!rivals.length) return [];
      const band = priceBand(channel,rivals);
      return [{own,band,percentAbove:(unit.amount/band.median-1)*100}];
    });
  });
}

export function standalonePriceBands(details: QuickAuditDetails, benchmarks = unitBenchmarks(details), includeCompetition = false): PriceBand[] {
  if (details.focus !== 'pricing' && !(includeCompetition && details.focus === 'competition')) return [];
  const compared = new Set(benchmarks.flatMap(({band}) => band.offers.map(offer => offer.url)));
  return details.channels.flatMap(channel => {
    const groups = new Map<string,PricedOffer[]>();
    for (const offer of rivalPrices(channel,details.focus)) {
      if (compared.has(offer.url)) continue;
      const {unitPrice} = offer;
      const key = [offer.currency,unitPrice.basis,unitPrice.unit,unitPrice.packCount ?? 1].join('|');
      const group = groups.get(key) ?? [];
      group.push(offer);
      groups.set(key,group);
    }
    return [...groups.values()].map(group => priceBand(channel,group));
  });
}

type Finding = { title: string; observation: string; action: string; url?: string };

export function auditFindings(details: QuickAuditDetails): Finding[] {
  if (!details.insights) return [];
  const best = unitBenchmarks(details).sort((a,b) => b.band.offers.length-a.band.offers.length)[0];
  const tr = details.locale === 'tr';
  const difference = best ? Math.round(Math.abs(best.percentAbove)) : 0;
  const price = best && best.band.offers.length >= 2 ? {
    title:tr ? 'Fiyat konumu' : 'Price position',
    observation:tr ? `${best.band.channel.label} kanalındaki birim fiyatınız ${best.band.offers.length} karşılaştırılabilir teklifin medyanının ${difference ? `%${difference} ${best.percentAbove > 0 ? 'üzerinde' : 'altında'}` : '%1 yakınında'}.` :`On ${best.band.channel.label}, your unit price is ${difference ? `${difference}% ${best.percentAbove > 0 ? 'above' : 'below'}` : 'within 1% of'} the median of ${best.band.offers.length} comparable offers.`,
    action:tr ? (best.percentAbove > 5 ? 'Fiyat farkını komisyon ve gönderim maliyetleriyle birlikte değerlendirin. Bu farkı karşılayan ürün avantajlarını kontrol edin.' :
      'Kanal maliyetlerini de hesaba katarak kampanya için en düşük fiyatı belirleyin.') : best.percentAbove > 5 ? 'Test the price gap after commission and fulfilment costs, or identify a benefit that justifies it.' :
      'Use the comparable unit prices to set the promotion floor after channel costs.',
    url:best.own.url,
  } : undefined;
  const reviews = details.insights.reviews;
  const reviewGroup = details.focus === 'reviews' && !reviews.rivals.sample.sampled ? reviews.category : reviews.rivals;
  const repeated = [...reviewGroup.sample.topics].filter(item => item.negative >= 2)
    .sort((a,b) => b.negative-a.negative || Number(b.topic !== 'Packaging')-Number(a.topic !== 'Packaging'))[0];
  const review = repeated ? {
    title:tr ? auditTopicLabels[repeated.topic] ?? repeated.topic : repeated.topic,
    observation:tr ? `Bu tema ${reviewGroup.listings} ilandan örneklenen ${reviewGroup.sample.sampled} yorumun ${repeated.negative} düşük puanlı yorumunda geçiyor.` :`Mentioned in ${repeated.negative} of ${reviewGroup.sample.sampled} sampled reviews from ${reviewGroup.listings} ${reviewGroup.listings === 1 ? 'listing' : 'listings'}, including ${reviewGroup.sample.negative} low-rated reviews.`,
    action:tr ? (/packaging|leakage|seals/i.test(repeated.topic) ? 'Kapak ve taşıma ambalajının bu sorunları önleyip önlemediğini kontrol edin.' :
      'Değişikliği önceliklendirmeden önce aynı sorunun kendi ürününüzde tekrarlanıp tekrarlanmadığını inceleyin.') :
      /packaging|leakage|seals/i.test(repeated.topic) ? 'Compare the closure and shipping protection against these reported failures.' :
      'Check whether this issue recurs for your product before prioritizing a change.',
    url:reviewGroup.examples.find(item => item.topic === repeated.topic && item.rating <= 2)?.url,
  } : undefined;
  const own = details.channels.flatMap(channel => channel.offers).find(offer => offer.role === 'own' && offer.auditContent?.description);
  const audited = details.channels.flatMap(channel => channel.offers).filter(offer => offer.role === 'rival' && offer.auditContent?.description);
  const rival = own && audited.find(offer => offer.auditContent?.ingredients && !own.auditContent?.ingredients);
  const visualRival = own?.auditContent?.photos ? audited.find(offer => (offer.auditContent?.photos ?? 0) >= own.auditContent!.photos! + 2) : undefined;
  const content = rival ? {title:tr ? 'İçindekiler bilgisi' : 'Ingredient visibility',
    observation:tr ? `${rival.name} içindekileri yayımlıyor. Sizin örneklenen ilanınızda bu alan doğrulanamadı.` : `${rival.name} lists ingredients in the source sample. Your sampled listing did not expose an ingredients field.`,
    action:tr ? 'İçindekiler bilgisinin ilanda nerede göründüğünü kontrol edip daha yukarıda göstermeyi test edin.' : 'Check how the ingredients appear on your listing and test moving them higher on the page.',url:rival.url} :
    own && visualRival ? {title:tr ? 'İlan görselleri' : 'Listing images',
      observation:tr ? `${visualRival.name} ilanında ${visualRival.auditContent!.photos}, sizin örneklenen ilanınızda ${own.auditContent!.photos} ürün görseli bulundu.` : `${visualRival.name} exposes ${visualRival.auditContent!.photos} product images. Your sampled listing exposes ${own.auditContent!.photos}.`,
      action:tr ? 'Hangi görsellerin paket boyutunu, kullanımı ve içeriği gösterdiğini kontrol edin. Müşteri sorularını yanıtlayan ek görselleri test edin.' : 'Review which images convey pack size, use and ingredients. Test an additional image only where it answers a buyer question.',url:visualRival.url} :
    audited.length ? {title:tr ? 'Ürün açıklamaları' : 'Listing copy',observation:tr ? `${audited.length} doğrudan rakibin ürün açıklaması doğrulandı. Karşılaştırmada metin ve özellikleri inceleyebilirsiniz.` : `${audited.length} direct rivals expose product descriptions. Their wording and attributes are in the comparison.`,
      action:tr ? 'Ürün biçimini, paket boyutunu ve kullanımını hangi ilanların açıkça belirttiğini kaynak sayfalarda karşılaştırın.' : 'Check which listings make the format, pack size and use explicit. Use the linked pages to compare coverage.',
      url:audited[0].url} : undefined;
  const priority = details.focus === 'reviews' ? [review,content,price] : details.focus === 'pricing' ? [price,content,review] : [price,review,content];
  return priority.flatMap(item => item ? [item] : []);
}
