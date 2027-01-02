import { canonicalUrl } from './arena-data';
import type { AuditChannelOffer, AuditChannelSection, QuickAuditDetails } from '../types/audit';
import type { AuditObjective, AuditObjectiveSelection } from './audit-objectives';
import { auditTopicLabels, standalonePriceBands, unitBenchmarks } from './audit-findings';

type Translate = (english: string, turkish: string) => string;

export type AuditDecisionEvidence = {
  source: string;
  value: string;
  url?: string;
  observedAt?: string;
};

export type AuditDecisionFinding = {
  id: string;
  title: string;
  channel: string;
  product: string;
  observation: string;
  interpretation: string;
  hypothesis: string;
  confidence: 'supported' | 'indicative';
  evidence: AuditDecisionEvidence[];
};

export type AuditRoadmapStep = {
  findingId?: string;
  channel: string;
  action: string;
  metric: string;
  baseline: string;
  decision: string;
};

export type AuditDecisionPlan = AuditObjectiveSelection & {
  findings: AuditDecisionFinding[];
  evidenceGap?: { channel: string; detail: string };
  roadmap: { firstWeek: AuditRoadmapStep[]; firstMonth: AuditRoadmapStep[] };
};

type FindingKind = 'price' | 'reviews' | 'content' | 'demand' | 'profit';
type Candidate = AuditDecisionFinding & {
  kind: FindingKind;
  demandBasis?: 'rank' | 'sales';
  test: Omit<AuditRoadmapStep,'action' | 'channel' | 'findingId'> & { start: string; followUp: string };
};
type AuditScope = { tr: boolean; t: Translate; product: string; details: QuickAuditDetails; objective: AuditObjective };

const priority: Record<AuditObjective,FindingKind[]> = {
  revenue:['price','content','reviews','demand','profit'],
  margin:['profit','price','reviews','content','demand'],
  reviews:['reviews','content','demand','price','profit'],
  visibility:['demand','content','reviews','price','profit'],
  'market-entry':['demand','price','reviews','content','profit'],
};

function money(value: number, currency: string, tr: boolean) {
  return new Intl.NumberFormat(tr ? 'tr-TR' : 'en',{style:'currency',currency,maximumFractionDigits:2}).format(value);
}

function evidence(offer: Pick<AuditChannelOffer,'name' | 'url' | 'collectedAt'>, value: string, url = offer.url, observedAt = offer.collectedAt): AuditDecisionEvidence {
  return {source:offer.name,value,url,observedAt};
}

function priceFindings({details,tr,t,product,objective}: AuditScope): Candidate[] {
  const margin = objective === 'margin';
  const benchmarks = unitBenchmarks(details).filter(({band}) => band.offers.length >= 2);
  const unitName = (unit: string) => unit === 'item' ? t('piece','adet') : unit;
  const compared = benchmarks.map(({own,band,percentAbove}) => {
    const unit = unitName(band.unit);
    const label = (value: number) => `${money(value,band.currency,tr)} / ${unit}`;
    const difference = Math.round(Math.abs(percentAbove));
    const direction = percentAbove > 0 ? t('above','üzerinde') : t('below','altında');
    const basis = band.basis === 'standard' ? t('standard prices','standart fiyat') : t('observed prices','gözlenen fiyat');
    const observation = t(
      `${own.name}: ${label(own.unitPrice.amount)}. Median of ${band.offers.length} comparable offers: ${label(band.median)} (${basis}).`,
      `${own.name}: ${label(own.unitPrice.amount)}. ${band.offers.length} karşılaştırılabilir teklifin medyanı: ${label(band.median)} (${basis}).`
    );
    return {
      kind:'price' as const,id:`price-${band.channel.channel}`,title:t('Unit price position','Birim fiyat konumu'),
      channel:band.channel.channel,product:own.name,observation,
      interpretation:difference ? t(`Your observed offer is ${difference}% ${direction} this comparable benchmark.`,
        `Gözlenen teklifiniz karşılaştırılabilir medyanın %${difference} ${direction}.`) :
        t('Your offer is within 1% of this comparable benchmark.','Teklifiniz karşılaştırılabilir medyandan %1’den az ayrılıyor.'),
      hypothesis:margin ? t('A controlled price or offer change may improve contribution per order at an acceptable order volume.',
        'Kontrollü fiyat veya teklif değişikliği, sipariş hacmi kabul edilebilir aralıkta kalırken sipariş başına katkıyı artırabilir.') :
        t('A controlled price or offer test may improve net sales while preserving contribution per order.',
          'Kontrollü bir fiyat veya teklif denemesi sipariş başına katkıyı koruyarak net satışları artırabilir.'),
      confidence:band.offers.length >= 3 ? 'supported' as const : 'indicative' as const,
      evidence:[evidence(own,label(own.unitPrice.amount)),...band.offers.map(offer => evidence(offer,label(offer.unitPrice.amount)))],
      test:{
        start:margin ? t('Reconcile commission, fulfilment and campaign costs per order. Set an order-volume guardrail before testing one price or offer variable.',
          'Sipariş başına komisyon, gönderim ve kampanya maliyetlerini mutabakatla doğrulayın. Tek bir fiyat veya teklif değişkenini test etmeden önce sipariş hacmi alt sınırını belirleyin.') :
          t('Record net sales, listing conversion and contribution per order. Use actual costs to set a contribution floor before testing one offer variable.',
            'Net satışları, ilan dönüşümünü ve sipariş başına katkıyı kaydedin. Tek bir teklif değişkenini test etmeden önce gerçek maliyetlerle katkı alt sınırı belirleyin.'),
        followUp:t('Compare equivalent periods and keep the tested offer only if the decision rule is met.',
          'Eşdeğer dönemleri karşılaştırın ve karar koşulu sağlanırsa denenen teklifi sürdürün.'),
        metric:margin ? t('Contribution per order and order volume','Sipariş başına katkı ve sipariş hacmi') :
          t('Net sales and contribution per order','Net satış ve sipariş başına katkı'),
        baseline:t('The public unit price is recorded. Use your own matched-period conversion and cost data as the baseline.',
          'Herkese açık birim fiyat kaydedildi. Başlangıç için kendi eşdeğer dönem dönüşüm ve maliyet verinizi kullanın.'),
        decision:margin ? t('Keep the change if contribution per order improves and order volume stays at or above your minimum.',
          'Sipariş başına katkı artar ve sipariş hacmi alt sınırın altında kalmazsa değişikliği sürdürün.') :
          t('Keep the offer if net sales improve and contribution stays at or above your floor.',
            'Net satış artar ve katkı alt sınırın altında kalmazsa teklifi sürdürün.'),
      },
    };
  });
  const bands = standalonePriceBands(details,benchmarks,objective === 'market-entry').filter(band => band.offers.length >= 2);
  return [...compared,...bands.map(band => {
    const label = (value: number) => `${money(value,band.currency,tr)} / ${unitName(band.unit)}`;
    const basis = band.basis === 'standard' ? t('standard prices','standart fiyat') : t('observed prices','gözlenen fiyat');
    return {
      kind:'price' as const,id:`price-${band.channel.channel}`,title:t('Comparable price band','Karşılaştırılabilir fiyat aralığı'),
      channel:band.channel.channel,product,confidence:'indicative' as const,
      observation:t(`${band.offers.length} comparable offers span ${label(band.min)} to ${label(band.max)} (${basis}).`,
        `${band.offers.length} karşılaştırılabilir teklif ${label(band.min)} ile ${label(band.max)} arasında (${basis}).`),
      interpretation:t('The observed range gives a pricing reference for this pack and channel.',
        'Gözlenen aralık bu paket ve kanal için bir fiyat referansı sunuyor.'),
      hypothesis:t('A launch or test price inside the comparable range may be feasible after channel costs.',
        'Kanal maliyetleri dahil edildiğinde karşılaştırılabilir aralıkta bir lansman veya deneme fiyatı mümkün olabilir.'),
      evidence:band.offers.map(offer => evidence(offer,label(offer.unitPrice.amount))),
      test:{
        start:t('Enter your product, channel and shipping costs in the existing profitability calculator. Choose a candidate price above your minimum contribution.',
          'Ürün, kanal ve gönderim maliyetlerini mevcut kârlılık hesaplayıcısına girin. Asgari katkıyı karşılayan aday bir fiyat seçin.'),
        followUp:t('Test the candidate price on a limited listing or launch and compare net sales and contribution.',
          'Aday fiyatı sınırlı bir ilanda veya lansmanda test edip net satış ve katkıyı karşılaştırın.'),
        metric:t('Net sales and contribution per order at the candidate price','Aday fiyatta net satış ve sipariş başına katkı'),
        baseline:t('Comparable public price range above. Confirm your costs and record the initial pilot period.',
          'Yukarıdaki herkese açık fiyat aralığı. Kendi maliyetlerinizi doğrulayıp ilk deneme dönemini kaydedin.'),
        decision:t('Expand only if demand and contribution meet the thresholds you set before the test.',
          'Talep ve katkı, testten önce belirlediğiniz eşikleri karşılıyorsa kapsamı genişletin.'),
      },
    };
  })];
}

function reviewFinding(channel: AuditChannelSection, {tr,t,product}: AuditScope): Candidate | undefined {
  const own = channel.offers.filter(offer => offer.role === 'own' && offer.feedback?.sampled).slice(0,1);
  const others = channel.offers.filter(offer => (offer.role === 'rival' || offer.comparableProduct) && offer.feedback?.sampled);
  const branches = channel.places.filter(place => place.relationshipVerified && place.feedback?.sampled).map(place => ({
    name:place.name,url:place.reviewSourceUrl ?? place.url,collectedAt:place.observedAt,feedback:place.feedback,
  }));
  const sample = own.length && own[0].feedback!.topics.some(topic => topic.negative >= 2) ? own : others.length ? others : branches;
  const topics = new Map<string,number>();
  for (const offer of sample) for (const topic of offer.feedback!.topics) {
    if (topic.negative > 0) topics.set(topic.topic,(topics.get(topic.topic) ?? 0)+topic.negative);
  }
  const [topic] = [...topics].sort((left,right) => right[1]-left[1]);
  if (!topic || topic[1] < 2) return undefined;
  const [key,count] = topic;
  const title = tr ? auditTopicLabels[key] ?? key : key;
  const affected = sample.filter(offer => offer.feedback!.topics.some(item => item.topic === key && item.negative));
  const total = sample.reduce((sum,offer) => sum+offer.feedback!.sampled,0);
  const ownSample = sample === own;
  const branchSample = sample === branches;
  const languageScope = ownSample ? t('your listing','kendi ilanınızdan') : branchSample ?
    t('verified locations','doğrulanmış şubelerden') : t('comparable listings','karşılaştırılabilir ilanlardan');
  const packaging = /packaging|leakage|seals/i.test(key);
  return {
    kind:'reviews',id:`reviews-${channel.channel}`,title:t(`Repeated review theme: ${title}`,`Tekrarlayan yorum konusu: ${title}`),
    channel:channel.channel,product:branchSample ? t('Verified locations','Doğrulanmış şubeler') : ownSample ? own[0].name : product,confidence:'indicative',
    observation:t(`${count} low-rated reviews mention this theme in a sample of ${total} written reviews from ${languageScope}.`,
      `${languageScope} alınan ${total} yazılı yorum örneğinin ${count} düşük puanlı yorumunda bu konu geçiyor.`),
    interpretation:branchSample ? t('These reviews describe the branch experience. The sample does not establish a product-specific issue.',
      'Bu yorumlar şube deneyimini anlatıyor. Örneklem, ürün özelinde bir sorun olduğunu doğrulamıyor.') :
      t('A recurring issue worth checking. The sample may include deliberately selected low-rated reviews.',
        'Tekrar eden bu konu kontrol edilmeye değer. Örneklem özellikle düşük puanlı yorumları içerebilir.'),
    hypothesis:branchSample ? t('Addressing the repeated issue at the affected branch may reduce related complaints.',
      'Tekrarlayan konunun ilgili şubede giderilmesi, bu konudaki şikâyetleri azaltabilir.') : packaging ? t('Improving seals or shipment protection may reduce packaging complaints.',
      'Kapak, mühür veya gönderim korumasını iyileştirmek ambalaj şikâyetlerini azaltabilir.') :
      t('Addressing the cause of this theme in your product or listing may reduce related complaints.',
        'Bu konunun nedenini ürününüzde veya ilanınızda gidermek ilgili şikâyetleri azaltabilir.'),
    evidence:affected.map(offer => evidence(offer,t(
      `${offer.feedback!.topics.find(item => item.topic === key)!.negative} low-rated mentions across ${offer.feedback!.sampled} sampled reviews`,
      `${offer.feedback!.sampled} yorum örneğinde ${offer.feedback!.topics.find(item => item.topic === key)!.negative} düşük puanlı değinme`
    ))),
    test:branchSample ? {
      start:t('Check recent branch reviews and complaints to confirm one recurring service issue, then test one change at the affected branch.',
        'Son şube yorumlarını ve şikâyetlerini inceleyerek tekrar eden bir hizmet sorununu doğrulayın. İlgili şubede tek bir değişikliği test edin.'),
      followUp:t('Compare equivalent periods using new written reviews for the same branch.',
        'Aynı şubenin yeni yazılı yorumlarıyla eşdeğer dönemleri karşılaştırın.'),
      metric:t(`Share of new branch reviews mentioning ${title.toLowerCase()}`,`Yeni şube yorumlarında “${title}” konusunun oranı`),
      baseline:t('Record consecutive written reviews for this branch before changing its service.',
        'Hizmeti değiştirmeden önce bu şubenin ardışık yazılı yorumlarını kaydedin.'),
      decision:t('Keep the change if the share of related complaints falls in comparable review samples.',
        'Karşılaştırılabilir yorum örneklerinde ilgili şikâyetlerin payı düşerse değişikliği sürdürün.'),
    } : {
      start:packaging ? t('Review your own orders for the same complaint, then trial one seal or packing change on a small batch.',
        'Kendi siparişlerinizde aynı şikâyeti kontrol edin ve küçük bir partide tek bir kapak veya ambalaj değişikliğini deneyin.') :
        t('Read recent reviews and returns on your own listing, then fix one repeated cause in a small batch or listing change.',
          'Kendi ilanınızın son yorumlarını ve iadeleri inceleyip tekrarlayan tek bir nedeni küçük bir partide veya ilan değişikliğinde giderin.'),
      followUp:t('Compare new written reviews and returns for affected orders with the baseline using the same counting rule.',
        'Etkilenen siparişlerin yeni yazılı yorumlarını ve iadelerini aynı sayım kuralıyla başlangıç dönemiyle karşılaştırın.'),
      metric:t(`Share of new written reviews that mention ${title.toLowerCase()}`,`Yeni yazılı yorumlarda “${title}” konusunun oranı`),
      baseline:t('Take consecutive reviews in your own listing before the change. The audit sample is directional.',
        'Değişiklikten önce kendi ilanınızdaki ardışık yorumları ölçün. Audit örneklemi yön gösterir.'),
      decision:t('Keep the change if complaint share declines in comparable samples and related returns do not rise.',
        'Karşılaştırılabilir örneklerde şikâyet oranı düşer ve ilgili iadeler artmazsa değişikliği sürdürün.'),
    },
  };
}

function demandFinding(channel: AuditChannelSection, {t,product,objective}: AuditScope): Candidate | undefined {
  type Signal = NonNullable<AuditChannelOffer['verifiedDemand']>[number];
  const byScope = new Map<string,{offer:AuditChannelOffer; signal:Signal}[]>();
  for (const offer of channel.offers) {
    if (offer.role !== 'own' && offer.role !== 'rival') continue;
    for (const signal of offer.verifiedDemand ?? []) {
      if (signal.kind === 'rank' && signal.metric !== 'bestselling') continue;
      const sourceKey = canonicalUrl(signal.url);
      const listingKey = canonicalUrl(offer.url);
      const scope = signal.kind === 'rank' ? `rank:${signal.scope}:${sourceKey === listingKey ? 'listing' : sourceKey}` : `sales:${signal.period}`;
      const day = offer.collectedAt?.slice(0,10) ?? '';
      const key = `${scope}|${day}`;
      const group = byScope.get(key) ?? [];
      if (!group.some(item => item.offer.url === offer.url)) group.push({offer,signal});
      byScope.set(key,group);
    }
  }
  const desired = objective === 'visibility' ? 'rank' : objective === 'market-entry' ? 'sales' : undefined;
  const [group] = [...byScope.values()].filter(items => items.some(item => item.offer.role === 'rival'))
    .sort((a,b) => Number(b[0].signal.kind === desired)-Number(a[0].signal.kind === desired) ||
      b.length-a.length || Number(b.some(item => item.offer.role === 'own'))-Number(a.some(item => item.offer.role === 'own')));
  if (!group?.length) return undefined;
  const first = group[0].signal;
  const rank = first.kind === 'rank';
  const scope = first.kind === 'rank' ? first.scope : first.period;
  const label = (signal: Signal) => signal.kind === 'rank' ? `#${signal.position} · ${signal.scope}` :
    `${signal.units}${signal.atLeast ? '+' : ''} ${t('units','adet')} · ${signal.period}`;
  const own = group.find(item => item.offer.role === 'own');
  return {
    kind:'demand',demandBasis:first.kind,id:`demand-${channel.channel}`,title:rank ? t('Published category rank','Yayımlanan kategori sırası') : t('Published sales evidence','Yayımlanan satış kanıtı'),
    channel:channel.channel,product:own?.offer.name ?? product,confidence:group.length >= 3 ? 'supported' : 'indicative',
    observation:t(
      `${group.length} comparable listings have publisher evidence for ${scope}.${own ? ` Your listing: ${label(own.signal)}.` : ''}`,
      `${scope} kapsamında ${group.length} karşılaştırılabilir ilanın yayıncı kanıtı var.${own ? ` Sizin ilanınız: ${label(own.signal)}.` : ''}`
    ),
    interpretation:rank ? t('This is placement in the publisher’s category at observation time.',
      'Bu ölçüm, gözlem anında yayıncının ilgili kategorisindeki konumu gösteriyor.') :
      t('These counts apply to the listed products and period. They do not measure total category sales.',
        'Adetler belirtilen ürünleri ve dönemi kapsıyor. Kategorinin toplam satışını ölçmüyor.'),
    hypothesis:t('A more relevant listing or targeted pilot could improve visibility or validate demand in this channel.',
      'Kategoriyle daha uyumlu bir ilan veya hedefli bir pilot, bu kanalda görünürlüğü artırabilir ya da talebi sınayabilir.'),
    evidence:group.map(({offer,signal}) => evidence(offer,label(signal),signal.url)),
    test:{
      start:rank ? t('Inspect the cited listings in the same category. Record your listing impressions and published position, then choose one listing change or a small launch test.',
        'Aynı kategorideki kaynak ilanları inceleyin. İlan gösterimlerinizi ve yayımlanan sırayı kaydedip tek bir ilan değişikliği veya küçük bir lansman testi seçin.') :
        t('Record your own orders and listing visits over a fixed period, then choose one offer change or a small launch test.',
          'Sabit bir dönemde kendi siparişlerinizi ve ilan ziyaretlerinizi kaydedip tek bir teklif değişikliği veya küçük bir lansman testi seçin.'),
      followUp:t('Review the same category and listing at a comparable time and compare your impressions and orders across equivalent periods.',
        'Aynı kategori ve ilanı karşılaştırılabilir zamanda yeniden kontrol edin. Eşdeğer dönemlerde gösterim ve siparişleri karşılaştırın.'),
      metric:rank ? t('Listing impressions and orders, with published category rank as context','İlan gösterimleri ve siparişler, bağlam için yayımlanan kategori sırası') :
        t('Orders and listing visits in equivalent periods','Eşdeğer dönemlerde sipariş ve ilan ziyaretleri'),
      baseline:own ? label(own.signal) : t('Record the listing baseline before the test. Competitor evidence is shown above.',
        'Testten önce ilanınıza ait başlangıç ölçümünü kaydedin. Rakip kanıtları yukarıda.'),
      decision:t('Continue if impressions and orders improve together within the pilot budget. If only rank changes, collect another comparable observation.',
        'Gösterim ve siparişler pilot bütçesi içinde birlikte artarsa devam edin. Yalnız sıra değişirse yeni bir karşılaştırılabilir ölçüm alın.'),
    },
  };
}

function contentFinding(channel: AuditChannelSection, {t,product}: AuditScope): Candidate | undefined {
  const ownCopy = channel.offers.find(offer => offer.role === 'own' && offer.auditContent?.description);
  const rivalCopy = channel.offers.find(offer => offer.role === 'rival' && offer.auditContent?.ingredients);
  if (ownCopy?.auditContent && rivalCopy?.auditContent && !ownCopy.auditContent.ingredients) return {
    kind:'content',id:`content-${channel.channel}`,title:t('Ingredients information','İçindekiler bilgisi'),
    channel:channel.channel,product:ownCopy.name || product,confidence:'indicative',
    observation:t(`${rivalCopy.name} lists ingredients. The collected listing copy for ${ownCopy.name} did not expose that field.`,
      `${rivalCopy.name} içindekiler bilgisini yayımlıyor. ${ownCopy.name} için okunan ilan metninde bu alan doğrulanamadı.`),
    interpretation:t('Check the live listing to confirm how easy it is for buyers to find this information.',
      'Alıcıların bu bilgiyi ne kadar kolay bulabildiğini canlı ilanda kontrol edin.'),
    hypothesis:t('Making the verified ingredients easier to find may answer recurring buyer questions.',
      'Doğrulanmış içindekiler bilgisini daha görünür sunmak tekrarlanan müşteri sorularını azaltabilir.'),
    evidence:[
      evidence(ownCopy,t('Ingredients field not verified in the sampled copy','Örneklenen metinde içindekiler alanı doğrulanamadı'),
        ownCopy.auditContent.url,ownCopy.auditContent.observedAt),
      evidence(rivalCopy,rivalCopy.auditContent.ingredients!,rivalCopy.auditContent.url,rivalCopy.auditContent.observedAt),
    ],
    test:{
      start:t('Check the live product page and confirm the ingredient list against your product information. Record conversion before testing one placement change.',
        'Canlı ürün sayfasını kontrol edip içindekileri ürün bilgilerinizle doğrulayın. Tek bir yerleşim değişikliğini test etmeden önce dönüşümü kaydedin.'),
      followUp:t('Compare conversion and ingredient questions across equivalent periods.',
        'Eşdeğer dönemlerde dönüşümü ve içindekilerle ilgili soru sayısını karşılaştırın.'),
      metric:t('Listing conversion and ingredient questions','İlan dönüşümü ve içindekilerle ilgili sorular'),
      baseline:t('Record current conversion and relevant questions on your listing before the change.',
        'Değişiklikten önce ilanınızdaki mevcut dönüşümü ve ilgili soruları kaydedin.'),
      decision:t('Keep the placement if buyers ask fewer related questions and conversion holds or improves.',
        'İlgili sorular azalır ve dönüşüm korunur veya iyileşirse yerleşimi sürdürün.'),
    },
  };
  const own = channel.offers.find(offer => offer.role === 'own' && (offer.auditContent?.photos ?? 0) > 0);
  const ownPhotos = own?.auditContent?.photos ?? 0;
  const rival = channel.offers.find(offer => offer.role === 'rival' && (offer.auditContent?.photos ?? 0) >= ownPhotos+2);
  if (!own?.auditContent || !rival?.auditContent) return undefined;
  const photoLabel = (photos: number) => t(`${photos} observed product images`,`${photos} gözlenen ürün görseli`);
  return {
    kind:'content',id:`content-${channel.channel}`,title:t('Product listing images','Ürün ilanı görselleri'),
    channel:channel.channel,product:own.name || product,confidence:'supported',
    observation:t(`${own.name}: ${photoLabel(ownPhotos)}. ${rival.name}: ${photoLabel(rival.auditContent.photos!)}.`,
      `${own.name}: ${photoLabel(ownPhotos)}. ${rival.name}: ${photoLabel(rival.auditContent.photos!)}.`),
    interpretation:t('The product pages have different observed image counts. Which customer questions they answer should be checked on the source pages.',
      'Ürün sayfalarında gözlenen görsel sayıları farklı. Hangi müşteri sorularını yanıtladıklarını kaynak sayfalardan kontrol edin.'),
    hypothesis:t('An image that clarifies pack size or how to use the product may improve conversion.',
      'Paket boyutunu veya kullanımı açıklayan bir görsel dönüşümü iyileştirebilir.'),
    evidence:[evidence(own,photoLabel(ownPhotos),own.auditContent.url,own.auditContent.observedAt),
      evidence(rival,photoLabel(rival.auditContent.photos!),rival.auditContent.url,rival.auditContent.observedAt)],
    test:{
      start:t('Record current conversion and launch one image change that answers a specific buyer question.',
        'Mevcut dönüşümü kaydedip tek bir müşteri sorusunu yanıtlayan görsel değişikliğini test edin.'),
      followUp:t('Compare conversion across matched periods while controlling for price, stock and campaigns.',
        'Fiyat, stok ve kampanyaları kontrol ederek eşdeğer dönemlerde dönüşümü karşılaştırın.'),
      metric:t('Product page conversion rate','Ürün sayfası dönüşüm oranı'),
      baseline:t('Record the current conversion rate for equivalent traffic before changing the listing.',
        'İlanı değiştirmeden önce eşdeğer trafikte mevcut dönüşüm oranını kaydedin.'),
      decision:t('Keep the image change if conversion improves without higher related return rates.',
        'İlgili iade oranı artmadan dönüşüm iyileşirse görsel değişikliğini sürdürün.'),
    },
  };
}

function profitFinding(channel: AuditChannelSection, {t,tr,details,product}: AuditScope): Candidate | undefined {
  const calc = channel.profit;
  if (!calc || calc.contribution === null || calc.margin === null || calc.breakEven === null) return undefined;
  const {contribution,margin,breakEven} = calc;
  const value = (number: number) => money(number,details.currency,tr);
  const observation = t(
    `Entered figures imply ${value(contribution)} contribution per unit, ${margin.toFixed(1)}% contribution margin and a ${value(breakEven)} break-even price before tax.`,
    `Girilen değerlerle birim katkı ${value(contribution)}, katkı marjı %${margin.toFixed(1)} ve vergi öncesi başabaş fiyatı ${value(breakEven)}.`);
  return {
    kind:'profit',id:`profit-${channel.channel}`,title:t('Contribution after channel costs','Kanal maliyetleri sonrası katkı'),
    channel:channel.channel,product,observation,confidence:'indicative',
    interpretation:t('This calculation uses the supplied costs and commission. Realized contribution can differ once other costs apply.',
      'Hesaplama girilen maliyetleri ve komisyonu kullanıyor. Diğer maliyetler oluştuğunda gerçekleşen katkı farklı olabilir.'),
    hypothesis:t('A price or fulfilment change could improve realized contribution after reconciling actual orders.',
      'Gerçek sipariş maliyetleriyle karşılaştırıldıktan sonra fiyat veya gönderim değişikliği gerçekleşen katkıyı iyileştirebilir.'),
    evidence:[{source:t('Figures entered in Quick Audit','Quick Audit’e girilen değerler'),value:observation}],
    test:{
      start:t('Reconcile product, commission, freight and packaging against recent orders. Include other actual costs before setting a margin floor.',
        'Ürün, komisyon, gönderim ve ambalaj maliyetini son siparişlerle karşılaştırın. Katkı alt sınırı belirlemeden önce diğer gerçek maliyetleri ekleyin.'),
      followUp:t('Compare realized contribution per order after one controlled price or fulfilment change.',
        'Tek bir kontrollü fiyat veya gönderim değişikliğinden sonra gerçekleşen sipariş başına katkıyı karşılaştırın.'),
      metric:t('Realized contribution per order','Gerçekleşen sipariş başına katkı'),
      baseline:observation,
      decision:t('Keep the change if realized contribution improves and order volume stays within your acceptable range.',
        'Gerçekleşen katkı iyileşir ve sipariş hacmi kabul edilebilir aralıkta kalırsa değişikliği sürdürün.'),
    },
  };
}

function baselineRoadmap(choice: AuditObjectiveSelection, channel: string, t: Translate): AuditDecisionPlan['roadmap'] {
  const metrics: Record<AuditObjective,string> = {
    revenue:t('Net sales and listing conversion','Net satış ve ilan dönüşümü'),
    margin:t('Realized contribution per order','Gerçekleşen sipariş başına katkı'),
    reviews:t('Recurring complaints in new written reviews','Yeni yazılı yorumlarda tekrarlayan şikâyetler'),
    visibility:t('Listing impressions and published category rank','İlan gösterimleri ve yayımlanan kategori sırası'),
    'market-entry':t('Pilot orders and contribution per order','Pilot siparişleri ve sipariş başına katkı'),
  };
  const baseline = t('No comparable baseline was verified for the chosen objective.',
    'Seçilen amaç için karşılaştırılabilir başlangıç ölçümü doğrulanamadı.');
  const metric = metrics[choice.objective];
  return {
    firstWeek:[{channel,metric,baseline,action:t('Record this metric for the exact product and channel. Check the source coverage for missing evidence.',
      'Bu metriği aynı ürün ve kanal için kaydedin. Eksik kanıtları kaynak kapsamından kontrol edin.'),
      decision:t('Set a test threshold after collecting a comparable baseline.',
        'Karşılaştırılabilir başlangıç ölçümünü aldıktan sonra bir test eşiği belirleyin.')}],
    firstMonth:[{channel,metric,baseline,action:t('Repeat the measurement in a comparable period and choose one limited test supported by the new evidence.',
      'Ölçümü karşılaştırılabilir dönemde tekrarlayıp yeni kanıtın desteklediği sınırlı tek bir deneme seçin.'),
      decision:t('Expand the test only after the metric meets the threshold you set in advance.',
        'Test kapsamını yalnızca metrik önceden belirlediğiniz eşiği sağladığında genişletin.')}],
  };
}

export function buildAuditDecisionPlan(details: QuickAuditDetails, choice: AuditObjectiveSelection, product: string): AuditDecisionPlan {
  const tr = details.locale === 'tr';
  const t: Translate = (english,turkish) => tr ? turkish : english;
  const scope = {details,product,tr,t,objective:choice.objective};
  const candidates = [...priceFindings(scope),...details.channels.flatMap(channel =>
    [reviewFinding(channel,scope),demandFinding(channel,scope),contentFinding(channel,scope),profitFinding(channel,scope)]
      .filter(item => item !== undefined))];
  const order = priority[choice.objective];
  const score = (item: Candidate) => order.indexOf(item.kind)*3 - Number(item.channel === choice.priorityChannel)*2 -
    Number(item.confidence === 'supported');
  const distinct = new Map<FindingKind,Candidate>();
  for (const item of candidates.sort((left,right) => score(left)-score(right))) {
    if (!distinct.has(item.kind)) distinct.set(item.kind,item);
  }
  const selected = [...distinct.values()].slice(0,3);
  const findings = selected.map(({id,title,channel,product,observation,interpretation,hypothesis,confidence,evidence}) =>
    ({id,title,channel,product,observation,interpretation,hypothesis,confidence,evidence}));
  const supportsObjective = (item: Candidate) => {
    switch (choice.objective) {
      case 'revenue': return item.kind === 'price' || item.kind === 'content';
      case 'margin': return item.kind === 'profit' || item.kind === 'price';
      case 'reviews': return item.kind === 'reviews';
      case 'visibility': return item.demandBasis === 'rank';
      case 'market-entry': return item.kind === 'demand' || item.kind === 'price';
    }
  };
  const hasObjectiveEvidence = selected.some(item => supportsObjective(item) &&
    (!choice.priorityChannel || choice.priorityChannel === item.channel));
  const channel = choice.priorityChannel ?? selected[0]?.channel ?? details.channels[0]?.channel ?? '';
  const baseline = baselineRoadmap(choice,channel,t);
  const firstWeek = hasObjectiveEvidence ? [] : [...baseline.firstWeek];
  const firstMonth = hasObjectiveEvidence ? [] : [...baseline.firstMonth];
  const testedChannels = new Set<string>();
  for (const item of selected) {
    const step = {findingId:item.id,channel:item.channel,metric:item.test.metric,baseline:item.test.baseline,decision:item.test.decision};
    if (!hasObjectiveEvidence || testedChannels.has(item.channel)) {
      firstMonth.push({...step,action:t('After the preceding measurement or test, consider this separate next test. ',
        'Önceki ölçüm veya deneme tamamlanınca bu ayrı denemeyi değerlendirin. ')+item.test.start});
    } else {
      firstWeek.push({...step,action:item.test.start});
      firstMonth.push({...step,action:item.test.followUp});
      testedChannels.add(item.channel);
    }
  }
  const evidenceGap = !hasObjectiveEvidence ? {channel,detail:t('The report has no verified finding that directly supports this objective in the selected scope. Start by recording a baseline.',
    'Seçilen kapsamda bu amacı doğrudan destekleyen bir bulgu doğrulanamadı. Önce başlangıç ölçümünü kaydedin.')} : undefined;
  return {...choice,findings,...(evidenceGap ? {evidenceGap} : {}),roadmap:{firstWeek,firstMonth}};
}
