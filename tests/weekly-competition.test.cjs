/* eslint-disable @typescript-eslint/no-require-imports -- Use the native test harness for isolated product samples. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(
  fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } },
).outputText, filename);

const { readWeeklyProduct, isPublicProductAddress } = require('../src/lib/weekly-product-source.ts');
const { buildWeeklyReport, weeklySections } = require('../src/lib/weekly-competition.ts');
const listing = 'https://shop.example.test/linen';
const html = offer => '<script type="application/ld+json">' + JSON.stringify({
  '@context':'https://schema.org',
  '@graph': [
    {'@type':'WebSite'},
    {'@type':'Product',name:'Linen cover',sku:'LC-1',url:listing,
      offers:{'@type':'Offer',price:'24.50',priceCurrency:'GBP',availability:'https://schema.org/InStock',...offer},
      aggregateRating:{ratingValue:'4.7',reviewCount:'42'},
      review:[{reviewBody:'Good packaging'},{reviewBody:'Excellent packaging and delivery'}]},
  ],
}) + '</script>';

test('weekly observations report only published structured fields for the intended product', () => {
  const url = new URL(listing);
  const item = readWeeklyProduct(html(),url,'LC-1');
  assert.deepEqual(item, {
    name:'Linen cover',url:listing,price:24.5,currency:'GBP',availability:'in stock',rating:4.7,reviewCount:42,reviewCountKind:'reviews',themes:['Packaging'],
  });
  assert.equal(readWeeklyProduct(html(),url,'other-sku'),null);
  assert.equal(readWeeklyProduct('A category page with £24.50',url),null);
  assert.equal(readWeeklyProduct(html({price:'not published',priceCurrency:'GBP'}),url).price,null);
  assert.equal(isPublicProductAddress('127.0.0.1'),false);
  assert.equal(isPublicProductAddress('169.254.169.254'),false);
  assert.equal(isPublicProductAddress('invalid'),false);
  assert.equal(isPublicProductAddress('93.184.215.14'),true);
});

test('weekly prices compare matching observations and currencies without guessing unavailable values', () => {
  const oldest = readWeeklyProduct(html(),new URL(listing));
  const previous = buildWeeklyReport('GB',oldest,[]);
  const product = {...oldest,price:23,availability:'out of stock',reviewCount:43};
  const sameMarket = buildWeeklyReport('GB',product,[],previous);
  assert.deepEqual(sameMarket.changes,[{
    name:product.name,price:{previous:24.5,current:23,currency:'GBP'},
    availability:{previous:'in stock',current:'out of stock'},reviewCount:1,
  }]);
  assert.ok(sameMarket.actions[0].includes('replenishment'));
  assert.equal(buildWeeklyReport('US',product,[],previous).changes.length,0);
  assert.equal(buildWeeklyReport('GB',{...oldest,currency:'USD'},[],previous).changes.length,0);
  assert.equal(buildWeeklyReport('GB',{...oldest,price:null},[],previous).changes.length,0);
  assert.equal(weeklySections(['reviews']),true);
  assert.equal(weeklySections(['reviews','reviews']),false);
  assert.equal(weeklySections([]),false);
});

test('weekly comparisons use a published default variant and skip ambiguous bundles', () => {
  const offer = (id,price) => ({'@type':'Offer',url:listing+'?vid='+id,price,priceCurrency:'TRY'});
  const product = {'@type':'Product',name:'Linen cover',sku:'LC-1',productId:'single',offers:[offer('bundle','480'),offer('single','310')]};
  const page = data => '<script type="application/ld+json">' + JSON.stringify(data) + '</script>';
  assert.equal(readWeeklyProduct(page(product), new URL(listing), 'LC-1').price,310);
  assert.equal(readWeeklyProduct(page(product), new URL(listing+'?vid=bundle')).price,480);
  assert.equal(readWeeklyProduct(page({...product,productId:null}), new URL(listing)),null);
});

test('weekly observations read the matching storefront variant promotion and net quantity', () => {
  const url = new URL(listing);
  const offer = (id, price) => ({ url:listing+'?vid='+id, price, priceCurrency:'TRY', availability:'https://schema.org/InStock' });
  const product = {
    '@type':'Product', name:'Fruit extract', sku:'FRUIT-1', productId:'single',
    offers:[offer('bundle','492'),offer('single','313')],
    aggregateRating:{ ratingValue:4.91, reviewCount:116 },
  };
  const attribute = (name, value) => ({ productAttribute:{ name }, value });
  const variants = [
    { id:'bundle', sku:'FRUIT-2', isActive:true, attributes:[attribute('Net Miktar','2 x 670 gr')],
      prices:[{ currencyCode:'TRY', sellPrice:518, discountPrice:492 }] },
    { id:'single', sku:'FRUIT-1', isActive:true, variantValues:[{ name:'1 Adet' }],
      prices:[{ currencyCode:'TRY', sellPrice:489, discountPrice:313 }] },
  ];
  const page = rows => '<script type="application/ld+json">' + JSON.stringify(product) + '</script>' +
    '<script id="__NEXT_DATA__" type="application/json">' + JSON.stringify({ props:{ pageProps:{ pageSpecificData:{
      attributes:[attribute('Net Miktar','<b>670 gr</b>'),attribute('The Net Amount','670 gr')], variants:rows,
    } } } }) + '</script>';
  const own = readWeeklyProduct(page(variants),url,'FRUIT-1');
  assert.equal(own.price,313);
  assert.equal(own.rating,4.91);
  assert.deepEqual(own.promotions,['Published list price: 489 TRY']);
  assert.deepEqual(own.netContent,{ amount:670,unit:'g' });

  const bundle = readWeeklyProduct(page(variants),new URL(listing+'?vid=bundle'));
  assert.equal(bundle.price,492);
  assert.equal(bundle.promotions,undefined);
  assert.equal(bundle.netContent,undefined);

  const stale = structuredClone(variants);
  stale[1].prices[0].discountPrice = 320;
  assert.equal(readWeeklyProduct(page(stale),url,'FRUIT-1').promotions,undefined);
});

function withMocks(relative, mocks) {
  const Module = require('node:module');
  const filename = require('node:path').resolve(__dirname, relative);
  const mod = new Module(filename, module);
  mod.filename = filename;
  mod.paths = module.paths;
  const requireOriginal = mod.require.bind(mod);
  mod.require = key => Object.hasOwn(mocks,key) ? mocks[key] : requireOriginal(key.startsWith('@/') ? require('node:path').resolve(__dirname, '..', key.slice(2)) : key);
  require.extensions['.ts'](mod,filename);
  return mod.exports;
}

test('shared report channel choices retain the agreed countries and clear incompatible selections', () => {
  const { channelOptions, changeChannelMarket, defaultChannelSelection, readChannelSelection } = require('../src/lib/channel-selection.ts');
  assert.deepEqual(channelOptions('TR').online.map(option => option.id),
    ['website', 'trendyol', 'hepsiburada', 'amazon.com.tr', 'pazarama', 'n11', 'boyner']);
  assert.deepEqual(channelOptions('US').online.map(option => option.id), ['website', 'amazon.com', 'walmart-marketplace']);
  assert.deepEqual(channelOptions('DE').online.map(option => option.id), ['website', 'amazon.de']);
  assert.deepEqual(channelOptions('PL').online.map(option => option.id), ['website', 'allegro']);
  assert.deepEqual(channelOptions('US').offline.map(option => option.id), ['physical-store', 'franchise', 'dealer', 'retail-partner']);
  const brand = { market: 'Turkey', marketplaces: ['Amazon TR', 'Trendyol'], sellsOnWebsite: true,
    salesModel: 'both', locations: ['İstanbul · Flagship'] };
  const initial = defaultChannelSelection(brand);
  assert.deepEqual(initial, { market: 'TR', channels: ['website', 'amazon.com.tr', 'trendyol', 'physical-store'],
    locations: ['İstanbul · Flagship'] });
  assert.deepEqual(readChannelSelection(initial, brand), initial);
  const changed = changeChannelMarket(initial, 'US');
  assert.deepEqual(changed, { market: 'US', channels: ['website', 'physical-store'], locations: [] });
  assert.equal(readChannelSelection(changed), null);
  assert.ok(readChannelSelection({ ...changed, locations: ['New York'] }, brand));
  assert.equal(readChannelSelection({ ...changed, locations: ['İstanbul'] }, brand), null);
  assert.equal(readChannelSelection({ ...initial, locations: ['İstanbul · Unsaved branch'] }, brand), null);
  assert.equal(readChannelSelection({ market:'GB', channels:['amazon.de'], locations:[] }), null);
});

test('channel preferences save independently by owned brand and catalog product', async () => {
  const workspace = '11111111-1111-4111-8111-111111111111';
  const owner = '33333333-3333-4333-8333-333333333333';
  const other = '44444444-4444-4444-8444-444444444444';
  const catalog = require('../src/lib/product-hub.ts');
  const product = { name:'Linen cover', sku:'LC-1', url:listing };
  const itemKey = catalog.catalogItems([product])[0].key;
  const values = new Map();
  class AccessError extends Error {
    constructor(message, status, code) { super(message); this.status = status; this.code = code; }
  }
  const keyFor = ({ brand_id, use_case, product_key }) => JSON.stringify([brand_id, use_case, product_key]);
  const admin = { from(table) {
    assert.equal(table, 'compete_channel_preferences');
    return { select: () => ({ match: key => ({
      maybeSingle: async () => ({ data: values.has(keyFor(key)) ? { selection: values.get(keyFor(key)) } : null }),
    }) }), upsert: async (row, options) => {
      assert.equal(options.onConflict, 'brand_id,use_case,product_key');
      values.set(keyFor(row), row.selection);
      return { error: null };
    } };
  } };
  const { GET, PUT } = withMocks('../src/app/api/channel-preferences/route.ts', {
    '@/src/lib/brand-workspace': require('../src/lib/brand-workspace.ts'),
    '@/src/lib/channel-selection': require('../src/lib/channel-selection.ts'),
    '@/src/lib/product-hub': catalog,
    '@/src/lib/server-access': {
      AccessError, adminClient: () => admin,
      authenticatedClient: async request => {
        if (!request.headers.has('authorization')) throw new AccessError('Sign in.', 401, 'UNAUTHORIZED');
        return { user: { id: request.headers.get('authorization') } };
      },
    },
    '@/src/lib/brand-workspace-server': { ownedBrand: async (_admin, user, brand) => {
      if (user !== owner || brand !== workspace) throw new AccessError('Brand not found.', 404, 'BRAND_NOT_FOUND');
      return { details: { market:'United Kingdom', locations:['London · Flagship'], products:[product] } };
    } },
  });
  const url = 'https://sellf.example.test/api/channel-preferences';
  const put = (input, user = owner) => PUT(new Request(url, { method:'PUT',
    headers:{ authorization:user, 'Content-Type':'application/json' }, body:JSON.stringify({ brandId:workspace, ...input }) }));
  const get = useCase => GET(new Request(url + '?' + new URLSearchParams({ brandId: workspace, useCase, productKey: itemKey }),
    { headers: { authorization: owner } }));
  const weekly = { market:'GB', channels:['amazon.co.uk', 'physical-store'], locations:['London · Flagship'] };
  const arena = { market:'US', channels:['walmart-marketplace'], locations:[] };
  assert.deepEqual(await (await get('products')).json(), { selection:null });
  assert.equal((await put({ useCase:'products', productKey:itemKey, selection:weekly }, other)).status, 404);
  assert.equal((await PUT(new Request(url, { method:'PUT', body:'{}' }))).status, 401);
  assert.equal((await put({ useCase:'products', productKey:'unrelated-product', selection:weekly })).status, 404);
  assert.equal((await put({ useCase:'products', productKey:itemKey, selection:{ ...weekly, locations:['London · Unknown'] } })).status, 422);
  assert.equal((await put({ useCase:'arena', productKey:itemKey, selection:arena })).status, 200);
  assert.equal((await put({ useCase:'products', productKey:itemKey, selection:weekly })).status, 200);
  assert.deepEqual(await (await get('products')).json(), { selection:weekly });
  assert.deepEqual(await (await get('arena')).json(), { selection:arena });
});

function verifiedFixture() {
  const sample = readWeeklyProduct(html(), new URL(listing));
  const { feedbackFromReviews } = require('../src/lib/competition-evidence.ts');
  const feedback = feedbackFromReviews([{ text: 'Good packaging and quality', rating: 5 }, { text: 'Poor delivery and damaged packaging', rating: 1 }]);
  const own = { ...sample, name: 'Example linen cover', brand: 'Example', feedback, promotions: [] };
  const rivals = Array.from({ length: 5 }, (_, index) => {
    const url = `https://www.amazon.co.uk/dp/B00000000${index + 1}`;
    return { ...own, name: `Brand ${index + 1} linen cover`, url, brand: `Brand ${index + 1}`,
      demand: [{ kind: 'rank', metric: 'bestselling', position: index + 4, url, scope: 'Linen covers' }] };
  });
  return { own, rivals };
}

test('a weekly batch skips stopped watches and makes at most one basic search for each eligible reservation', async t => {
  const original = global.fetch;
  const key = process.env.TAVILY_API_KEY;
  process.env.TAVILY_API_KEY = 'isolated-test';
  t.after(() => {
    global.fetch = original;
    if (key === undefined) delete process.env.TAVILY_API_KEY;
    else process.env.TAVILY_API_KEY = key;
  });
  const { own, rivals } = verifiedFixture();
  let calls = 0;
  global.fetch = async (url, options) => {
    assert.equal(url,'https://api.tavily.com/search');
    const input = JSON.parse(options.body);
    assert.equal(input.search_depth,'basic');
    assert.equal(input.auto_parameters,false);
    assert.equal(input.include_raw_content,'markdown');
    assert.equal(input.country,'united kingdom');
    calls++;
    return Response.json({ results: rivals.map(({ url }) => ({ url })) });
  };
  const { refreshWeeklyReports } = withMocks('../src/lib/weekly-competition-server.ts', {
    './weekly-product-source': { observeWeeklyProduct: async url => (url === listing ? own : rivals.find(item => item.url === url) ?? null) },
  });
  const job={brand_id:'brand',product_url:listing,week_start:'2026-12-28',claim_id:'confirmed',brand_name:'Example',market:'GB',
    categories:['Linen'],product:{name:'Linen cover',sku:'LC-1'},previous_report:null};
  const reports=[];
  const admin={from: table => ({ select: () => table === 'compete_channel_preferences'
    ? { eq: () => ({ in: async () => ({ data: [] }) }) }
    : { in: async () => ({ data: [{ id: 'brand', details: { marketplaces: ['amazon.co.uk'] } }] }) } }),
    rpc:async (name,args)=>{
    if (name==='compete_weekly_claim') return {data:[job,{...job,claim_id:'stopped'}]};
    if (name==='compete_weekly_run_allowed') return {data:args.p_claim==='confirmed'};
    assert.equal(name,'compete_weekly_finish');
    reports.push(args.p_report);
    return {data:args.p_report ? 'ready' : 'failed'};
  }};
  assert.deepEqual(await refreshWeeklyReports(admin),{attempted:2,ready:1,incomplete:1,persistErrors:0});
  assert.equal(calls,1);
  assert.equal(reports.find(Boolean).competitors.length,5);
  assert.equal(reports.find(Boolean).phase,'observation');
});

test('the weekly job uses a prior-day manual observation for the same brand and SKU and saves without charging', async t => {
  const {own,rivals} = verifiedFixture();
  const {buildCompetitionEvidence,selectCompetition} = require('../src/lib/competition-evidence.ts');
  const {ReportBudget,WEEKLY_ATTEMPT_USD} = require('../src/lib/report-budget.ts');
  const {refreshWeeklyReports} = withMocks('../src/lib/weekly-competition-server.ts',{
    './weekly-product-source':{observeWeeklyProduct:async url => url === listing ? own : rivals.find(item => item.url === url)},
  });
  const priorTime = new Date(Date.now() - 26 * 3_600_000);
  const competition = buildCompetitionEvidence(selectCompetition(own,rivals,'Example',['linen','cover'],[]));
  const prior = {...buildWeeklyReport('GB',own,rivals,null,priorTime),competition,sku:'LC-1'};
  const product = {name:'Linen cover',sku:'LC-1',url:listing};
  const job = {brand_id:'brand',claim_id:'weekly',week_start:'2026-12-28',product_url:listing,brand_name:'Example',market:'GB',categories:[],product,previous_report:null};
  let report;
  const methods = [];
  const historyFilters = [];
  const history = {
    select: () => history,eq: (column,value) => {historyFilters.push([column,value]);return history;},
    gte: () => history,order: () => history,limit: () => history,
    then: resolve => resolve({data:[{report:{...prior,observedAt:new Date().toISOString()}},{report:{...prior,sku:'other'}},{report:prior}]}),
  };
  const admin = {from: table => {
    if (table === 'compete_on_demand_product_reports') return history;
    if (table === 'compete_channel_preferences') return {select: () => ({eq: () => ({in:async () => ({data:[]})})})};
    assert.equal(table,'compete_brands');
    return {select: () => ({in:async () => ({data:[{id:'brand',details:{products:[product]}}]})})};
  },rpc:async (name,args) => {
    methods.push(name);
    if (name === 'compete_weekly_claim') return {data:[job]};
    if (name === 'compete_weekly_run_allowed') return {data:true};
    assert.equal(name,'compete_weekly_finish');
    report = args.p_report;
    return {data:report ? 'ready' : 'failed'};
  }};
  const fetch = global.fetch;
  const tavily = process.env.TAVILY_API_KEY;
  process.env.TAVILY_API_KEY = 'isolated-test';
  global.fetch = async url => {
    assert.equal(url,'https://api.tavily.com/search');
    return Response.json({results:rivals.map(({url}) => ({url}))});
  };
  t.after(() => {global.fetch = fetch; if (tavily === undefined) delete process.env.TAVILY_API_KEY; else process.env.TAVILY_API_KEY = tavily;});
  assert.deepEqual(await refreshWeeklyReports(admin),{attempted:1,ready:1,incomplete:0,persistErrors:0});
  assert.deepEqual(historyFilters,[['brand_id','brand'],['product_url',listing],['status','ready'],['sku','LC-1']]);
  assert.deepEqual(methods,['compete_weekly_claim','compete_weekly_run_allowed','compete_weekly_finish']);
  assert.equal(report.previousAt,prior.observedAt);
  assert.equal(report.competitors.length,5);
  const budget = new ReportBudget(WEEKLY_ATTEMPT_USD);
  assert.equal(budget.reserve(0.02) && budget.reserve(0.01),true);
  assert.equal(budget.reserve(0.001),false);
});

test('the scheduled worker cannot start in Preview, without its secret or before activation', async t => {
  const previous = {secret:process.env.CRON_SECRET,enabled:process.env.WEEKLY_REPORTS_ENABLED};
  process.env.CRON_SECRET='fixture';
  delete process.env.WEEKLY_REPORTS_ENABLED;
  t.after(()=>{
    for(const [name,value] of [['CRON_SECRET',previous.secret],['WEEKLY_REPORTS_ENABLED',previous.enabled]]) {
      if(value===undefined) delete process.env[name];
      else process.env[name]=value;
    }
  });
  let preview=true, ran=0;
  const {POST}=withMocks('../src/app/api/cron/weekly-competition/route.ts',{
    '@/src/lib/preview-safety':{previewIsReadOnly:()=>preview},
    '@/src/lib/server-access':{adminClient:()=>({})},
    '@/src/lib/weekly-competition-server':{refreshWeeklyReports:async()=>{ran++;return {attempted:0};}},
  });
  const request = token => new Request('https://example.test/api/cron/weekly-competition',{method:'POST',headers:{Authorization:'Bearer '+token}});
  assert.equal((await POST(request('fixture'))).status,403);
  preview=false;
  assert.equal((await POST(request('other'))).status,401);
  assert.equal((await (await POST(request('fixture'))).json()).status,'disabled');
  assert.equal(ran,0);
  process.env.WEEKLY_REPORTS_ENABLED='1';
  assert.equal((await POST(request('fixture'))).status,200);
  assert.equal(ran,1);
});

test('category movement compares the same rival URLs, market, currency and declared quantity', () => {
  const own = readWeeklyProduct(html(), new URL(listing));
  const rival = (id, price, extra = {}) => ({ ...own, name: id, url: 'https://rival.example.test/' + id, price, ...extra });
  const prior = { ...buildWeeklyReport('GB', own, [rival('a', 20), rival('b', 30), rival('missing', 1)]), observedAt: '2026-12-14T06:00:00Z', sku: 'LC-1' };
  const current = { ...buildWeeklyReport('GB', own, [
    rival('b', 28, { url: 'https://rival.example.test/b?utm_campaign=preview', availability: 'out of stock' }),
    rival('a', 18), rival('new', 99),
  ], prior), sku: 'LC-1' };
  const { compareWeeklyProduct } = require('../src/lib/weekly-product-comparison.ts');
  const result = compareWeeklyProduct(current, prior);
  assert.equal(result.category.matched, 2);
  assert.deepEqual(result.category.price, { before: 25, after: 23, currency: 'GBP' });
  assert.deepEqual(result.category.stock, { before: 2, after: 1, count: 2 });
  assert.deepEqual(result.missingRivals.map(item => item.name), ['missing']);
  assert.equal(result.rivals[2].before, undefined);
  assert.equal(compareWeeklyProduct({ ...current, market: 'US' }, prior).category.price, null);
  assert.equal(compareWeeklyProduct({ ...current, sku: 'LC-2' }, prior).category.price, null);
  assert.equal(compareWeeklyProduct({ ...current, competitors: [rival('a', 18), rival('b', 28, { currency: 'USD' })] }, prior).category.price, null);
  assert.equal(compareWeeklyProduct({ ...current, competitors: [rival('a', 18), rival('b', 28, { netContent: { amount: 200, unit: 'g' } })] }, prior).category.price, null);
});

test('category price and written review changes use the same verified listings', () => {
  const item = readWeeklyProduct(html(),new URL(listing));
  const product = {...item,netContent:{amount:500,unit:'g'}};
  const offer = (name,price,amount,sampled,positive,negative,unit='g') => ({
    ...item,url:`https://store.example.test/${name}`,name,price,netContent:{amount,unit},reviewCount:3000,
    feedback:{sampled,positive,negative,topics:[]},
  });
  const before = buildWeeklyReport('GB',product,[
    offer('a',12,250,5,4,1),offer('b',16,500,4,2,2),offer('filtered',20,500,40,30,10),
    offer('by-volume',6,500,0,0,0,'ml'),
  ]);
  const after = buildWeeklyReport('GB',product,[
    offer('a',11,250,3,2,1),offer('b',18,500,4,3,1),offer('new',5,100,30,25,5),
    offer('by-volume',2,500,0,0,0,'ml'),
  ],before);
  const { compareWeeklyProduct } = require('../src/lib/weekly-product-comparison.ts');
  const { category } = compareWeeklyProduct(after,before);
  assert.deepEqual(category.unitPrice,{before:40,after:40,currency:'GBP',unit:'kg',count:2});
  assert.deepEqual(category.reviews,{before:{sampled:9,positive:6,negative:3},after:{sampled:7,positive:5,negative:2},count:2});
});

test('Trendyol compares the same offer at its standard price and keeps discounts separate', () => {
  const { readTrendyolListings } = require('../src/lib/marketplace-competition-source.ts');
  const { priceComparable } = require('../src/lib/weekly-product-comparison.ts');
  const row = {recordType:'product',productId:'764503470',storefront:'TR',currency:'TRY',inStock:true,isSponsored:false,
    url:'https://www.trendyol.com/mamma-emada/karadut-ozu-330gr-p-764503470',name:'Karadut Özü 330 g',brand:'Mamma Emada',
    sellerId:'476929',listingId:'32c57331e44894bbf575b1bd0d3870c3',itemNumber:1008875361,rating:4.76,ratingCount:784,
    promotions:[],hasCoupon:false};
  const first = readTrendyolListings([{...row,sellingPrice:489,price:489,plusPrice:489}])[0];
  const next = readTrendyolListings([{...row,sellingPrice:489,price:391.2,plusPrice:391.2,appPrice:376.2,appPriceCode:'HELLO40'}])[0];
  assert.equal(first.price,489);
  assert.equal(next.price,489);
  assert.deepEqual(next.marketplacePricing,{
    sellerId:'476929',listingId:row.listingId,itemNumber:'1008875361',standard:489,
    displayed:391.2,membership:391.2,app:376.2,appCode:'HELLO40',
  });
  assert.equal(priceComparable(next,first),true);
  assert.equal(priceComparable(next,{...first,marketplacePricing:undefined}),false);
  for (const [field,value] of [['sellerId','111'],['listingId','new-listing'],['itemNumber','222']]) {
    const changed = {...first,marketplacePricing:{...first.marketplacePricing,[field]:value}};
    assert.equal(priceComparable(next,changed),false);
  }
  assert.deepEqual(buildWeeklyReport('TR',next,[],buildWeeklyReport('TR',first,[])).changes,[]);
});

test('Trendyol does not add a coupon from a seller or variant it cannot match', () => {
  const { mergeMarketplaceObservations, readPublishedMarketplaceBlock } = require('../src/lib/marketplace-competition-source.ts');
  const known = {url:'https://www.trendyol.com/brand/karadut-ozu-p-123',name:'Karadut Özü 670 g',price:489,currency:'TRY',
    availability:'in stock',promotions:['Verified seller coupon'],marketplacePricing:{
      sellerId:'100',listingId:'listing-100',itemNumber:'500',standard:489,
    }};
  const anonymous = {...known,price:399,availability:'out of stock',marketplacePricing:undefined,promotions:['Anonymous coupon']};
  assert.deepEqual(mergeMarketplaceObservations([known,anonymous]),[known]);
  assert.deepEqual(mergeMarketplaceObservations([anonymous,known]),[known]);
  for (const change of [{sellerId:'200',listingId:'listing-200'},{itemNumber:'501'}]) {
    const other = {...anonymous,marketplacePricing:{...known.marketplacePricing,...change}};
    assert.deepEqual(mergeMarketplaceObservations([known,other]),[known]);
  }
  const scraped = readPublishedMarketplaceBlock('# Karadut Özü 670 g\nSepette %20 indirim',known);
  assert.deepEqual(scraped.promotions,known.promotions);
});

test('a prior Trendyol seller keeps its own price when the category selects a different seller', () => {
  const { preferTrackedTrendyolOffers } = require('../src/lib/marketplace-competition-source.ts');
  const category = 'https://www.trendyol.com/gurme-ve-organik-urunler-x-c103996?sst=BEST_SELLER';
  const old = {url:'https://www.trendyol.com/brand/karadut-ozu-p-123',name:'Karadut Özü 670 g',price:489,currency:'TRY',
    netContent:{amount:670,unit:'g'},promotions:['Old coupon'],marketplacePricing:{
      sellerId:'100',listingId:'listing-100',itemNumber:'500',standard:489,
    },demand:[{kind:'rank',metric:'bestselling',position:8,scope:'Gurme',url:category}]};
  const exact = {...old,price:495,availability:'out of stock',promotions:['New verified coupon'],
    marketplacePricing:{...old.marketplacePricing,standard:495},demand:[]};
  const ranked = {...old,price:399,availability:'in stock',promotions:['Different seller coupon'],
    marketplacePricing:{...old.marketplacePricing,sellerId:'200',listingId:'listing-200',standard:399},
    demand:[{...old.demand[0],position:9},{kind:'sales',units:100,period:'Last 7 days',url:old.url}]};
  const [selected] = preferTrackedTrendyolOffers([ranked],[exact],[old]);
  assert.deepEqual(selected,{...exact,demand:[ranked.demand[0]]});
  const differentVariant = {...ranked,marketplacePricing:{...ranked.marketplacePricing,itemNumber:'501'}};
  assert.deepEqual(preferTrackedTrendyolOffers([differentVariant],[exact],[old]),[exact]);
  assert.deepEqual(preferTrackedTrendyolOffers([ranked],[],[old]),[ranked]);
});

test('repeated net weight can match one package while conflicting barcodes and multipacks never match it', () => {
  const { packFromLabel, sameVariant, selectCompetition } = require('../src/lib/competition-evidence.ts');
  const name = 'Zühre Ana Karadut Özü 670 Gr, Konsantre Karadut İçecek 670gr';
  const own = {...readWeeklyProduct(html(),new URL(listing)),name:'Karadut Özü 670 g',brand:'Zühre Ana',currency:'TRY',
    gtin:'8690000000001',netContent:{amount:670,unit:'g'},promotions:[]};
  const amazon = {...own,url:'https://www.amazon.com.tr/dp/B0CWVDJKH9',gtin:undefined,name,price:540,netContent:packFromLabel(name)};
  assert.deepEqual(amazon.netContent,own.netContent);
  assert.deepEqual(selectCompetition(own,[amazon],'Zühre Ana',['karadut','ozu'],['amazon.com.tr']).ownOffers,[own,amazon]);
  assert.equal(sameVariant(own,{...amazon,gtin:'8690000000002'},['karadut','ozu'],'Zühre Ana'),false);
  for (const label of ['2 şişe 670 g','670gr x2','2×670 g','2’li 670 g','iki şişe 670 g','670 g + 670 g','pack of 2 670 g']) {
    const multipack = {...amazon,name:'Zühre Ana Karadut Özü '+label,gtin:own.gtin};
    assert.equal(packFromLabel(multipack.name),undefined,label);
    assert.equal(sameVariant(own,multipack,['karadut','ozu'],'Zühre Ana'),false,label);
  }
  const two = {...own,name:'Zühre Ana Karadut Özü 2 şişe 670 g'};
  const three = {...amazon,name:'Zühre Ana Karadut Özü 3 şişe 670 g',gtin:own.gtin};
  assert.equal(sameVariant(two,three,['karadut','ozu'],'Zühre Ana'),false);
});

test('unit prices can use explicitly declared net contents and ignore shipping weight', () => {
  const structured = product => '<script type="application/ld+json">' + JSON.stringify({
    '@type': 'Product', name: 'Sample', offers: { price: '12', priceCurrency: 'GBP' }, ...product,
  }) + '</script>';
  assert.deepEqual(readWeeklyProduct(structured({
    additionalProperty: [{ name: 'Net weight', value: { value: '0.25', unitCode: 'KGM' } }],
  }), new URL(listing)).netContent, { amount: 250, unit: 'g' });
  assert.equal(readWeeklyProduct(structured({ weight: { value: 330, unitCode: 'GRM' } }), new URL(listing)).netContent, undefined);
});

test('catalog groups the same SKU across channels without attaching unrelated Arena history', () => {
  const { arenaCatalogMatches, catalogItems } = require('../src/lib/product-hub.ts');
  const alternative = 'https://www.amazon.co.uk/dp/B000123456';
  const variant = listing + '?variant=blue';
  const products = [
    { name: 'Linen', sku: 'LC-1', url: listing },
    { name: 'Linen', sku: 'LC-1', url: alternative },
    { name: 'Linen', sku: 'LC-1', url: listing + '?utm_source=feed' },
    { name: 'Linen blue', sku: 'LC-2', url: variant, imageUrl: 'https://shop.example.test/blue.png' },
  ];
  const brand = (id, market, products) => ({ id, selectable: true, tier: 'pro', details: { market, products } });
  const arena = (id, product_link, updated_at = '2026-12-21') => ({ id, product_link, updated_at, platform: 'website' });
  const brands = [brand('one', 'United Kingdom', products)];
  const catalog = catalogItems(products);
  assert.equal(catalog.length, 2);
  assert.equal(catalog[0].urls.length, 3);
  assert.equal(catalog[1].product.imageUrl, products[3].imageUrl);
  const records = [arena('old', listing + '?utm_source=arena', '2026-12-01'), arena('new', alternative), arena('variant', variant),
    arena('other', listing + '?variant=red')];
  const grouped = arenaCatalogMatches(brands, records);
  assert.deepEqual(grouped.linked[0].records.map(item => item.id), ['new', 'old']);
  assert.equal(grouped.linked[1].records[0].id, 'variant');
  assert.equal(grouped.unassigned[0][0].id, 'other');
  const ambiguous = arenaCatalogMatches([...brands, brand('two', 'United Kingdom', [products[0]])], records);
  assert.ok(ambiguous.unassigned.flat().some(item => item.id === 'old'));
  const wrongCountry = arenaCatalogMatches([brand('three', 'United States', products)], [records[1]]);
  assert.equal(wrongCountry.linked.length, 0);
  const shared = catalogItems([products[0], { ...products[0], sku: 'LC-3' }]);
  assert.equal(shared.length, 2);
  assert.ok(shared.every(item => item.sharedListing && !item.urls.length));
});

test('weekly runner rechecks existing rival offers ahead of discovery within the same request cap', async t => {
  const original = global.fetch;
  const key = process.env.TAVILY_API_KEY;
  process.env.TAVILY_API_KEY = 'isolated-test';
  t.after(() => {
    global.fetch = original;
    if (key === undefined) delete process.env.TAVILY_API_KEY;
    else process.env.TAVILY_API_KEY = key;
  });
  const { own, rivals } = verifiedFixture();
  const known = rivals.slice(0, 2);
  const checked = [];
  let searchCalls = 0;
  global.fetch = async () => {
    searchCalls++;
    return Response.json({ results: [...rivals.slice(2), known[1]].map(({ url }) => ({ url })) });
  };
  const { collectWeeklyReport } = withMocks('../src/lib/weekly-competition-server.ts', {
    './weekly-product-source': { observeWeeklyProduct: async url => {
      checked.push(url);
      return url === listing ? own : rivals.find(item => item.url === url) ?? null;
    } },
  });
  const previous = buildWeeklyReport('GB', own, known);
  const report = await collectWeeklyReport({ product_url: listing, brand_name: 'Example', market: 'GB',
    categories: ['Linen'], product: { name: own.name, sku: 'LC-1' }, previous_report: previous });
  assert.equal(searchCalls, 1);
  assert.equal(checked.length, 6);
  assert.deepEqual(checked.slice(1, 3), known.map(item => item.url));
  assert.deepEqual(report.competitors.slice(0, 2).map(item => item.url), known.map(item => item.url));
});

test('product history requires brand ownership and Pro access and includes stopped tracking', async () => {
  const { catalogItems } = require('../src/lib/product-hub.ts');
  const brandId = '22222222-2222-4222-8222-222222222222';
  const products = [{ name: 'Linen', url: listing, sku: 'LC-1' }];
  const [item] = catalogItems(products);
  let owns = false;
  let active = false;
  let reads = 0;
  const rows = Array.from({ length: 13 }, (_, index) => ({ week_start: `2026-12-${String(31 - index).padStart(2, '0')}`, product_url: listing, status: 'ready' }));
  const query = {
    select: () => query,
    eq: (field, value) => { assert.deepEqual([field, value], ['brand_id', brandId]); return query; },
    in: (field, value) => { assert.deepEqual([field, value], ['product_url', [listing]]); return query; },
    order: () => query,
    range: (start, end) => {
      assert.equal(end - start, 12);
      reads++;
      return { data: start === 0 ? rows : rows.slice(-1) };
    },
  };
  const admin = {
    rpc: async (name, args) => {
      if (name === 'compete_product_report_history') {
        assert.deepEqual(args, { p_brand_id: brandId, p_user_id: 'owner', p_urls: [listing], p_offset: args.p_offset });
        return { error: { code: 'PGRST202' } };
      }
      assert.equal(name, 'compete_weekly_pro');
      assert.deepEqual(args, { p_brand_id: brandId });
      return { data: active };
    },
    from: name => {
      assert.equal(name, 'compete_weekly_reports');
      return query;
    },
  };
  class AccessError extends Error {
    constructor(message, status, code) { super(message); this.status = status; this.code = code; }
  }
  const { GET } = withMocks('../src/app/api/weekly-competition/route.ts', {
    '@/src/lib/brand-workspace': require('../src/lib/brand-workspace.ts'),
    '@/src/lib/server-access': { authenticatedClient: async () => ({ user: { id: 'owner' } }), adminClient: () => admin, AccessError },
    '@/src/lib/brand-workspace-server': { ownedBrand: async (db, user, id) => {
      assert.equal(db, admin);
      assert.equal(user, 'owner');
      assert.equal(id, brandId);
      if (!owns) throw new AccessError('Brand not found.', 404, 'BRAND_NOT_FOUND');
      return { details: { products } };
    } },
    '@/src/lib/product-hub': require('../src/lib/product-hub.ts'),
    '@/src/lib/weekly-competition-server': { readWeeklyState: () => { throw new Error('History is independent of tracking settings.'); } },
    '@/src/lib/weekly-competition': require('../src/lib/weekly-competition.ts'),
    '@/src/lib/input-validation': require('../src/lib/input-validation.ts'),
  });
  const fetchHistory = (offset = '0') => GET(new Request('https://example.test/api/weekly-competition?' +
    new URLSearchParams({ brandId, product: item.key, offset })));
  assert.equal((await fetchHistory()).status, 404);
  owns = true;
  assert.equal((await fetchHistory()).status, 403);
  assert.equal(reads, 0);
  active = true;
  const first = await (await fetchHistory()).json();
  assert.equal(first.reports.length, 12);
  assert.equal(first.next, 12);
  const last = await (await fetchHistory('12')).json();
  assert.deepEqual(last.reports, rows.slice(-1));
  assert.equal(last.next, null);
});

test('on-demand API only starts a claimed tracked report and verifies the existing single-credit checkout price', async t => {
  const { catalogItems } = require('../src/lib/product-hub.ts');
  const { verifiesCheckout } = require('../src/lib/checkout-authorization.ts');
  const { CREDIT_PRICE_ID } = require('../src/lib/payment-policy.ts');
  const brand = '22222222-2222-4222-8222-222222222222';
  const requestId = '33333333-3333-4333-8333-333333333333';
  const own = '44444444-4444-4444-8444-444444444444';
  const products = [{ name: 'Linen', url: listing, sku: 'LC-1' }];
  const [item] = catalogItems(products);
  const secret = process.env.PADDLE_WEBHOOK_SECRET;
  process.env.PADDLE_WEBHOOK_SECRET = 'test-report-checkout';
  t.after(() => {
    if (secret === undefined) delete process.env.PADDLE_WEBHOOK_SECRET;
    else process.env.PADDLE_WEBHOOK_SECRET = secret;
  });
  let tracksProduct = false;
  let status = 'no_credit';
  let calls = 0;
  let priceAmount = '190';
  let report = null;
  let baseline;
  const admin = {
    from: table => {
      if (table === 'compete_channel_preferences') return { select: () => ({ match: () => ({ maybeSingle: async () => ({ data:null }) }) }) };
      assert.equal(table, 'compete_weekly_settings');
      return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { tracked: tracksProduct ? [listing] : [] } }) }) }) };
    },
    rpc: async (name, args) => {
      if (name === 'compete_weekly_pro') return { data: true };
      if (name === 'compete_on_demand_request') {
        assert.deepEqual(args, { p_user_id: own, p_brand_id: brand, p_url: listing, p_sku: item.product.sku, p_request_id: requestId, p_market: 'GB' });
        return { data: { state: status, job: { product_url: listing, product: item.product, previous_report: baseline } } };
      }
      assert.equal(name, 'compete_on_demand_finish');
      assert.equal(args.p_report, report);
      assert.equal(args.p_request_id, requestId);
      return { data: report?.phase === 'observation' ? 'observation' : report ? 'ready' : 'failed' };
    },
  };
  class AccessError extends Error {
    constructor(message, status, code) { super(message); this.status = status; this.code = code; }
  }
  const { POST } = withMocks('../src/app/api/product-reports/route.ts', {
    '@/src/lib/audit-markets': require('../src/lib/audit-markets.ts'),
    '@/src/lib/brand-workspace': require('../src/lib/brand-workspace.ts'),
    '@/src/lib/server-access': {
      authenticatedClient: async () => ({ user: { id: own, email_confirmed_at: 'confirmed', email: 'owner@example.test' } }),
      adminClient: () => admin, AccessError,
    },
    '@/src/lib/brand-workspace-server': { ownedBrand: async () => ({ details: { products, market: 'GB' } }) },
    '@/src/lib/checkout-authorization': require('../src/lib/checkout-authorization.ts'),
    '@/src/lib/product-hub': require('../src/lib/product-hub.ts'),
    '@/src/lib/payment-policy': require('../src/lib/payment-policy.ts'),
    '@/src/lib/input-validation': require('../src/lib/input-validation.ts'),
    '@/src/lib/weekly-competition': require('../src/lib/weekly-competition.ts'),
    '@/src/lib/paddle-subscription': { paddleClient: () => ({ prices: { get: async priceId => {
      assert.equal(priceId, CREDIT_PRICE_ID);
      return { id: priceId, status: 'active', billingCycle: null, unitPrice: { amount: priceAmount, currencyCode: 'USD' } };
    } } }) },
    '@/src/lib/weekly-competition-server': { collectWeeklyReport: async job => {
      assert.equal(job.product_url, listing);
      assert.equal(job.previous_report, baseline);
      calls++;
      return report;
    } },
  });
  const post = action => POST(new Request('https://example.test/api/product-reports', {
    method: 'POST', body: JSON.stringify({ action, brandId: brand, product: item.key, requestId }),
  }));
  assert.equal((await post('run')).status, 403);
  tracksProduct = true;
  assert.equal((await post('run')).status, 402);
  status = 'running';
  assert.equal((await post('run')).status, 202);
  status = 'ready';
  assert.equal((await post('run')).status, 200);
  assert.equal(calls, 0);
  status = 'claimed';
  assert.equal((await post('run')).status, 422);
  report = { product: { name: 'Linen' }, phase:'observation' };
  const first = await post('run');
  assert.equal(first.status, 200);
  assert.deepEqual(await first.json(), { status: 'observation' });
  report = { product: { name: 'Linen' }, phase:'report' };
  assert.equal((await post('run')).status, 200);
  assert.equal(calls, 3);
  baseline = { market: 'GB', competition: {}, observedAt: new Date(Date.now() - 86_400_000).toISOString() };
  assert.equal((await post('run')).status, 200);
  assert.equal(calls, 4);
  status = 'observed_today';
  assert.deepEqual(await (await post('run')).json(), { status: 'observed_today' });
  status = 'observation_limit';
  assert.equal((await post('run')).status, 429);

  const checkout = await post('checkout');
  assert.equal(checkout.status, 200);
  const config = await checkout.json();
  assert.equal(config.priceId, CREDIT_PRICE_ID);
  assert.ok(verifiesCheckout(config.customData, 'credit', new Date().toISOString(), 'test-report-checkout'));
  priceAmount = '191';
  assert.equal((await post('checkout')).status, 503);
});

test('rival qualification rejects unrelated products, unsupported rank and duplicate offers', () => {
  const { selectCompetition, demandFromText, productTerms } = require('../src/lib/competition-evidence.ts');
  const { own: base } = verifiedFixture();
  const own = { ...base, name: 'Zühre Ana Karadut Özü 670 gr', brand: 'Zühre Ana', currency: 'TRY',
    netContent: { amount: 670, unit: 'g' }, gtin: '1234567890123' };
  const rival = (id, name, brand, label) => {
    const url = `https://www.trendyol.com/${brand.toLowerCase().replaceAll(' ', '-')}/test-p-${id}`;
    const evidence = demandFromText(label, url);
    return { ...own, gtin: undefined, name, brand, url, demand: evidence ? [evidence] : [] };
  };
  const valid = rival(5, 'Example Karadut Özü 640 gr', 'Example', 'En Çok Satan Meyve Özleri #5');
  const duplicate = { ...valid, url: 'https://www.hepsiburada.com/example-karadut-ozu-p-HBCV000040002' };
  const cake = rival(6, 'Tereyağlı Beypazarı Kurusu', 'Bakery', 'En Çok Satan Atıştırmalıklar #4');
  const favorite = rival(7, 'Other Karadut Özü', 'Other', 'En Çok Favorilenen Meyve Özleri #2');
  const queryRank = rival(8, 'Other Karadut Özü', 'Other', 'En Çok Satan 5. Ürün');
  const stock = rival(9, 'Third Karadut Özü', 'Third', 'Stokta 100 adetten fazla');
  const sales = rival(10, 'Fourth Karadut Özü', 'Fourth', 'Son 30 günde 100+ adet satıldı');
  const alternate = { ...own, url: 'https://www.trendyol.com/zuhre-ana/product-p-123', price: 315 };
  const chosen = selectCompetition(own, [cake, favorite, queryRank, stock, valid, duplicate, sales, alternate],
    own.brand, productTerms(own.name, own.brand), ['Trendyol', 'Hepsiburada']);
  assert.deepEqual(chosen.competitors.map(item => item.name), [valid.name, sales.name]);
  assert.equal(chosen.ownOffers.length, 2);
  assert.deepEqual(sales.demand[0], { kind:'sales', units:100, period:'Past 30 days', atLeast:true, url:sales.url });
  assert.ok(!chosen.coverage.channelsWithOffers.includes('Hepsiburada'));
});

test('a fifth candidate without sales evidence cannot produce a chargeable report', async t => {
  const previousFetch = global.fetch;
  const key = process.env.TAVILY_API_KEY;
  const apify = process.env.APIFY_API_TOKEN;
  process.env.TAVILY_API_KEY = 'fixture';
  delete process.env.APIFY_API_TOKEN;
  t.after(() => {
    global.fetch = previousFetch;
    if (key === undefined) delete process.env.TAVILY_API_KEY;
    else process.env.TAVILY_API_KEY = key;
    if (apify !== undefined) process.env.APIFY_API_TOKEN = apify;
  });
  const { own, rivals } = verifiedFixture();
  rivals[4].demand = [];
  const { buildCompetitionEvidence, selectCompetition } = require('../src/lib/competition-evidence.ts');
  const previous = { ...buildWeeklyReport('GB', own, rivals),
    competition:buildCompetitionEvidence(selectCompetition(own,rivals,'Example',['linen','cover'],['amazon.co.uk'])),
    observedAt:new Date(Date.now() - 86_400_000).toISOString() };
  global.fetch = async () => Response.json({ results: rivals.map(item => ({ url: item.url })) });
  const { collectWeeklyReport } = withMocks('../src/lib/weekly-competition-server.ts', {
    './weekly-product-source': { observeWeeklyProduct: async url => url === listing ? own : rivals.find(item => item.url === url) },
  });
  await assert.rejects(collectWeeklyReport({
    product_url: listing, brand_name: 'Example', market: 'GB', marketplaces: ['amazon.co.uk'],
    product: { name: own.name, sku: 'LC-1' }, previous_report:previous,
  }, true), /Only 4 of 5 required rivals/);
});

test('a report needs measured history, verified promotion coverage and both review polarities', async t => {
  const initial = global.fetch;
  const key = process.env.TAVILY_API_KEY;
  process.env.TAVILY_API_KEY = 'fixture';
  t.after(() => {
    global.fetch = initial;
    if (key === undefined) delete process.env.TAVILY_API_KEY;
    else process.env.TAVILY_API_KEY = key;
  });
  const { own, rivals } = verifiedFixture();
  const { collectWeeklyReport } = withMocks('../src/lib/weekly-competition-server.ts', {
    './weekly-product-source': { observeWeeklyProduct: async url => url === listing ? own : rivals.find(item => item.url === url) },
  });
  global.fetch = async () => Response.json({results:rivals.map(({url}) => ({url}))});
  const job = {product_url:listing, brand_name:'Example', market:'GB', marketplaces:['amazon.co.uk'],
    product:{name:own.name,sku:'LC-1'}, previous_report:null};
  const observation = await collectWeeklyReport(job, true);
  assert.equal(observation.phase, 'observation');
  assert.equal(observation.competition.brands.length, 5);
  const sameDay = await collectWeeklyReport({ ...job, previous_report: observation });
  assert.equal(sameDay.phase, 'observation');
  assert.equal(sameDay.previousAt, null);
  assert.deepEqual(sameDay.changes, []);
  assert.equal(sameDay.competition.comparison.matchedRivals, 0);
  await assert.rejects(collectWeeklyReport({ ...job, previous_report: observation }, true), /different day/);
  observation.observedAt = new Date(Date.now() - 86_400_000).toISOString();
  const followUp = { ...job, previous_report:structuredClone(observation) };
  own.price = 25;
  const complete = await collectWeeklyReport(followUp, true);
  assert.equal(complete.phase, 'report');
  assert.equal(complete.competition.comparison.ready, true);
  assert.equal(complete.competition.comparison.matchedRivals, 5);
  assert.deepEqual(complete.changes[0].price, {previous:24.5,current:25,currency:'GBP'});
  const originalScope = rivals[4].demand[0].scope;
  rivals[4].demand[0].scope = 'Different category';
  await assert.rejects(collectWeeklyReport(followUp, true), /history for your product and at least 5 rival products/);
  rivals[4].demand[0].scope = originalScope;

  const firstFeedback = own.feedback;
  own.feedback = { sampled:8, positive:8, negative:0, topics:[{topic:'Packaging',positive:8,negative:0}] };
  await assert.rejects(collectWeeklyReport(followUp, true), /Positive and negative review themes/);
  own.feedback = firstFeedback;
  delete rivals[4].promotions;
  await assert.rejects(collectWeeklyReport(followUp, true), /Only 4 of 5 required rivals/);
});

test('My Products, Arena and Quick Audit use the same scoped source and five-rival evidence', async () => {
  const { own,rivals } = verifiedFixture();
  const selection = {market:'GB',channels:['amazon.co.uk'],locations:[]};
  const target = {brand:'Example',product:{name:own.name,sku:'LC-1',url:own.url},urls:[own.url]};
  const common = require('../src/lib/verified-channel-sources.ts');
  const calls = [];
  const weekly = withMocks('../src/lib/weekly-competition-server.ts',{
    './weekly-product-source': {observeWeeklyProduct:async url => url === own.url ? own : null},
    './verified-channel-sources': {...common,collectChannelSources:async request => {
      calls.push(request.selection);
      assert.ok(request.budget.reserve(.025));
      return { offers:rivals,report:{selection:request.selection,locations:[],reservedUsd:request.budget.reserved,
        sources:[{channel:'amazon.co.uk',status:'observed',offers:rivals.length,verified:rivals.length}]} };
    }},
  });
  const { runTrendyolArena,runTrendyolAudit } = withMocks('../src/lib/services/trendyol-reports.ts',{
    '../weekly-competition-server':weekly,
  });
  const product = await weekly.collectWeeklyReport({product_url:own.url,brand_name:target.brand,product:target.product,
    market:selection.market,categories:[],selection,previous_report:null});
  const arena = await runTrendyolArena(own.url,'Linen covers',[],[],{},target,selection,'amazon');
  const audit = await runTrendyolAudit(own.url,'product','','Turkish',target,selection);
  assert.equal(product.phase,'observation');
  assert.deepEqual(calls,[selection,selection,selection]);
  assert.deepEqual(product.competitors.map(row => row.url),arena.competitor_products.map(row => row.source_url));
  assert.deepEqual(product.competitors.map(row => row.url),audit.topSellers.map(row => row.source_url));
  assert.ok(arena.competitor_products.every(row => row.demand?.length && row.average_rating));
  assert.ok(audit.topSellers.every(row => row.demand?.length));
});

test('comparison days follow the Istanbul calendar across the UTC and local date boundaries', () => {
  const { isPriorCompetitionPeriod } = require('../src/lib/weekly-competition.ts');
  assert.equal(isPriorCompetitionPeriod('2026-12-25T22:00:00Z', Date.parse('2026-12-26T02:00:00Z')), false);
  assert.equal(isPriorCompetitionPeriod('2026-12-25T20:59:00Z', Date.parse('2026-12-25T21:01:00Z')), true);
  assert.equal(isPriorCompetitionPeriod('2026-12-25T22:00:00Z', Date.parse('2026-12-25T21:59:00Z')), false);
});

test('weekly Trendyol and web discovery fit one scheduled reservation', async t => {
  const previous = { fetch:global.fetch, tavily:process.env.TAVILY_API_KEY, actor:process.env.APIFY_API_TOKEN };
  process.env.TAVILY_API_KEY = 'fixture';
  process.env.APIFY_API_TOKEN = 'fixture';
  t.after(() => {
    global.fetch = previous.fetch;
    for (const [key, old] of [['TAVILY_API_KEY', previous.tavily], ['APIFY_API_TOKEN', previous.actor]]) {
      if (old === undefined) delete process.env[key];
      else process.env[key] = old;
    }
  });
  const calls = [];
  global.fetch = async (url, options) => {
    calls.push([new URL(url), JSON.parse(options.body)]);
    return Response.json(url.startsWith('https://api.apify.com') ? [] : { results: [] });
  };
  const { collectWeeklyReport } = withMocks('../src/lib/weekly-competition-server.ts', {
    './weekly-product-source': { observeWeeklyProduct: async () => ({ ...verifiedFixture().own, currency:'TRY' }) },
  });
  await assert.rejects(collectWeeklyReport({
    product_url: listing, brand_name: 'Example', market: 'TR', marketplaces: ['Trendyol'],
    product: { name:'Example Karadut Özü 670 gr', sku:'K-1' },
  }), /Only 0 of 5 required rivals/);
  assert.equal(calls[0][0].hostname, 'api.tavily.com', 'fallback begins before the actor can time out');
  assert.deepEqual(calls.map(([url]) => url.hostname).sort(), ['api.apify.com', 'api.apify.com', 'api.tavily.com']);
  const [actor] = calls.find(([url, input]) => url.hostname === 'api.apify.com' && input.includeReviews);
  const [, search] = calls.find(([url]) => url.hostname === 'api.tavily.com');
  assert.equal(actor.searchParams.get('maxTotalChargeUsd'), '0.0196');
  assert.equal(search.search_depth, 'basic');
  assert.equal(search.auto_parameters, false);
  assert.ok(Number(actor.searchParams.get('maxTotalChargeUsd')) + 0.0084 < 0.03);
});

test('the product gets low-rated reviews separately from rivals within both report budgets', async t => {
  const previous = { fetch:global.fetch, tavily:process.env.TAVILY_API_KEY, actor:process.env.APIFY_API_TOKEN };
  process.env.TAVILY_API_KEY = 'fixture';
  process.env.APIFY_API_TOKEN = 'fixture';
  t.after(() => {
    global.fetch = previous.fetch;
    for (const [key, old] of [['TAVILY_API_KEY', previous.tavily], ['APIFY_API_TOKEN', previous.actor]]) {
      if (old === undefined) delete process.env[key];
      else process.env[key] = old;
    }
  });
  const category = 'https://www.trendyol.com/gurme-ve-organik-urunler-x-c103996';
  const own = 'https://www.trendyol.com/example/karadut-ozu-670-gr-p-123';
  const ownId = '123';
  const rivalIds = Array.from({ length:8 }, (_, index) => String(201 + index));
  const ids = [ownId, ...rivalIds];
  const offerUrl = id => id === ownId ? own : `https://www.trendyol.com/brand-${id}/karadut-ozu-670-gr-p-${id}`;
  const caps = [];
  const reviewCalls = [];
  const productCalls = [];
  let scrapedAt = new Date().toISOString();
  let newDefaultSeller = false;
  const offer = (productId, fields = {}) => {
    const index = ids.indexOf(productId);
    return {
      recordType:'product',storefront:'TR',isSponsored:false,productId,name:'Karadut Özü 670 gr',
      brand:productId === ownId ? 'Example' : `Brand ${index}`,url:offerUrl(productId),categoryName:'Gurme',
      currency:'TRY',price:350 + index,sellingPrice:350 + index,rating:4.7,reviewCount:24,
      sellerId:productId,listingId:`listing-${productId}`,itemNumber:productId,inStock:true,hasCoupon:false,promotions:[],
      scrapedAt,...fields,
    };
  };
  global.fetch = async (input, options) => {
    const url = new URL(input);
    const body = JSON.parse(options.body);
    if (url.hostname === 'api.tavily.com') {
      caps.push(0.008);
      return Response.json({results:[{url:category,raw_content:`[Karadut Özü](${own})`}]});
    }
    assert.equal(url.hostname,'api.apify.com');
    caps.push(Number(url.searchParams.get('maxTotalChargeUsd')));
    if (body.reviewsOnly) {
      reviewCalls.push(body);
      assert.equal(body.maxResults, body.productIds.length);
      // The provider delivered only one rival complaint before its batch stopped.
      const lowRating = body.reviewRatings?.[0] === '1';
      const returned = lowRating ? body.productIds.slice(0, 1) : body.productIds;
      return Response.json(returned.map(productId => ({ recordType:'review', storefront:'TR', productId,
        productUrl:offerUrl(productId), rating:lowRating ? 1 : 5,
        comment:lowRating ? 'Tadı çok bozuk geldi' : 'Lezzeti çok güzeldi' })));
    }
    productCalls.push(body);
    if (body.startUrls?.length && body.startUrls.every(link => new URL(link).searchParams.has('merchantId'))) {
      return Response.json(body.startUrls.map(link => {
        const seller = new URL(link).searchParams.get('merchantId');
        const current = seller === rivalIds[0] ? {price:355,sellingPrice:355,promotions:[{name:'Verified seller coupon'}]} : {};
        return offer(seller,{...current,sourceType:'productUrl',requestedOfferMatched:true});
      }));
    }
    if (body.sort !== 'bestSeller') return Response.json([]);
    return Response.json(ids.slice(0,body.maxResults === 16 ? 6 : 9).map((productId,index) => offer(productId,{
      sourceType:'categoryUrl',sourceInput:category,position:index + 1,
      ...(newDefaultSeller && productId === rivalIds[0] ? {
        price:300,sellingPrice:300,sellerId:'999',listingId:'listing-999',promotions:[{name:'Different seller coupon'}],
      } : {}),
    })));
  };
  const { collectWeeklyReport, refreshWeeklyReports } = withMocks('../src/lib/weekly-competition-server.ts', {
    './weekly-product-source': { observeWeeklyProduct: async () => null },
  });
  const job = {product_url:own,brand_name:'Example',market:'TR',marketplaces:['Trendyol'],
    product:{name:'Example Karadut Özü 670 gr',sku:'K-1'},previous_report:null};
  const observation = await collectWeeklyReport(job);
  assert.equal(observation.phase, 'observation');
  assert.equal(observation.competitors.length, 5);
  assert.equal(observation.competition.productFeedback.negative, 1);
  assert.equal(observation.competition.categoryFeedback.negative, 2);
  assert.deepEqual(reviewCalls.filter(input => input.reviewRatings?.[0] === '1').map(input => input.productIds), [[ownId], [rivalIds[0]], [rivalIds[1]]]);
  assert.deepEqual(caps.sort((a,b) => a-b), [0.0004,0.0004,0.00045,0.00045,0.0009,0.0011,0.008,0.0183]);
  assert.ok(caps.reduce((a,b) => a+b,0) <= 0.03 + Number.EPSILON);
  assert.ok(caps.reduce((a,b) => a+b,0) * 20 * 2 <= 2);
  caps.length = 0;
  reviewCalls.length = 0;
  const prior = { market: 'TR', observedAt: new Date(Date.now() - 86_400_000).toISOString(), product: observation.product, competitors: [],
    competition: { ownOffers: [] } };
  await assert.rejects(collectWeeklyReport({ ...job, marketplaces: ['Trendyol','Hepsiburada'], previous_report: prior }, true),
    /history for your product and at least 5 rival products/);
  assert.deepEqual(reviewCalls.filter(input => input.reviewRatings?.[0] === '1').map(input => input.productIds), [[ownId], rivalIds]);
  assert.deepEqual(caps.sort((a,b) => a-b), [0.0004,0.001,0.008,0.008,0.009,0.015,0.038]);
  assert.ok(caps.reduce((a,b) => a+b,0) <= 0.60);
  caps.length = 0;
  productCalls.length = 0;
  newDefaultSeller = true;
  const tracked = await collectWeeklyReport({...job,previous_report:{...observation,observedAt:prior.observedAt}},true);
  const trackedOffer = tracked.competitors.find(item => item.url === offerUrl(rivalIds[0]));
  assert.equal(tracked.phase,'report');
  assert.equal(tracked.competition.comparison.matchedRivals,5);
  assert.equal(trackedOffer.marketplacePricing.sellerId,rivalIds[0]);
  assert.equal(trackedOffer.price,355);
  assert.deepEqual(trackedOffer.promotions,['Verified seller coupon']);
  assert.equal(trackedOffer.demand[0].position,2);
  assert.ok(productCalls[0].startUrls.every(link=>new URL(link).searchParams.has('itemNumber')));
  assert.ok(caps.reduce((a,b) => a+b,0) <= 0.11);
  newDefaultSeller = false;
  caps.length = 0;
  productCalls.length = 0;
  const trackedUrl = 'https://example.test/products/karadut-ozu';
  const brandId = 'pilot';
  const trackedJob = { ...job, brand_id:brandId, product_url:trackedUrl, product:{...job.product,url:trackedUrl},
    claim_id:'verified-claim', week_start:'2026-12-28' };
  let saved;
  let authorizedArenaRead = false;
  const admin = {
    from(table) {
      if (table === 'compete_brands') return {select:()=>({ in:async()=>({data:[{
        id:brandId, user_id:'owner',details:{market:'TR',marketplaces:['Trendyol'],products:[trackedJob.product]},
      }]}) })};
      if (table === 'compete_channel_preferences') return {select:()=>({ eq:()=>({ in:async()=>({data:[]}) }) })};
      if (table === 'compete_on_demand_product_reports') {
        const history = {select:()=>history,eq:()=>history,gte:()=>history,order:()=>history,limit:()=>history,
          then:resolve=>resolve({data:[]})};
        return history;
      }
      assert.equal(table,'user_products');
      const filters = [];
      const chain = {
        eq:(field,value)=>{filters.push([field,value]);return chain;},
        in:(field,values)=>{assert.deepEqual([field,values],['product_link',[trackedUrl]]);return chain;},
        order:()=>chain,
        limit:async()=>{
          assert.deepEqual(filters,[['user_id','owner'],['platform','trendyol']]);
          authorizedArenaRead = true;
          const demand = [{ kind:'rank', metric:'bestselling', position:8, scope:'Gurme',
            url:category + '?sst=BEST_SELLER' }];
          return {data:[
            { product_link:trackedUrl,version:'2',product:{ name:'Karadut Özü 350 gr',source_url:offerUrl('999'),
              data_status:'observed',observed_at:scrapedAt,demand } },
            { product_link:trackedUrl,version:'2',product:{ name:'Karadut Özü 670 gr',source_url:own,
              data_status:'observed',observed_at:scrapedAt,demand } },
          ]};
        },
      };
      return {select:()=>chain};
    },
    async rpc(name,args) {
      if (name === 'compete_weekly_claim') return {data:[trackedJob]};
      if (name === 'compete_weekly_run_allowed') return {data:true};
      assert.equal(name,'compete_weekly_finish');
      saved = args.p_report;
      return {data:saved ? 'ready' : 'failed'};
    },
  };
  assert.deepEqual(await refreshWeeklyReports(admin),{attempted:1,ready:1,incomplete:0,persistErrors:0});
  assert.ok(authorizedArenaRead);
  assert.equal(saved.product.url,own);
  assert.equal(saved.competitors.length,5);
  assert.equal(saved.competition.coverage.verified,5);
  assert.ok(productCalls.some(input=>input.productIds?.[0] === ownId && !input.searchQueries));
  const ranked = productCalls.find(input=>input.sort === 'bestSeller');
  assert.deepEqual(ranked.startUrls,[category]);
  assert.deepEqual(ranked.includeKeywords,['karadut ozu']);
  assert.ok(caps.reduce((a,b) => a+b,0) <= 0.03 + Number.EPSILON);
  scrapedAt = prior.observedAt;
  await assert.rejects(collectWeeklyReport(job), /product price, availability/);
});

test('category sale ranks require the explicitly sorted Trendyol category and reviews join on the product ID', () => {
  const { demandFromText, hasComparableProductName } = require('../src/lib/competition-evidence.ts');
  const { readTrendyolListings } = require('../src/lib/marketplace-competition-source.ts');
  const category = 'https://www.trendyol.com/gurme-ve-organik-urunler-x-c103996';
  const url = 'https://www.trendyol.com/havran-kocaseyit/karadut-ozu-1350-g-p-198702202';
  const row = { recordType:'product', storefront:'TR', sourceType:'categoryUrl', sourceInput:category, isSponsored:false,
    productId:'198702202', name:'Karadut Özü 1350 g', brand:'HAVRAN KOCASEYİT', url:url+'?merchantId=451570',
    categoryName:'Gurme & Organik Ürünler', position:10, currency:'TRY', price:869, rating:4.66, ratingCount:10157,
    inStock:true, promotions:[{name:'2. Ürün 1 TL'}], orderCountText:'200+', categoryRankings:[{name:'mostFavourite',rank:7}] };
  const review = {recordType:'review', storefront:'TR', productId:'198702202', productUrl:url, rating:5, comment:'Tadı ve ambalajı güzeldi'};
  const output = readTrendyolListings([row, review, { ...review, rating:1, productId:'123' }], category);
  assert.deepEqual(output[0].demand, [{ kind:'rank', metric:'bestselling', scope:'gurme ve organik urunler · Best-selling sort',
    position:10, url:category+'?sst=BEST_SELLER' }]);
  assert.equal(output[0].feedback.sampled,1);
  assert.equal(output[0].feedback.negative,0);
  assert.equal(output[0].url,url);
  assert.equal(output[0].reviewCountKind,'ratings');
  assert.deepEqual(readTrendyolListings([row])[0].demand,[]);
  assert.deepEqual(readTrendyolListings([{...row, sourceType:'search'}], category)[0].demand,[]);
  const { mergeMarketplaceObservations } = require('../src/lib/marketplace-competition-source.ts');
  const [unknown] = readTrendyolListings([{...row,promotions:undefined}], category);
  assert.equal(mergeMarketplaceObservations([unknown,{...unknown}])[0].promotions,undefined);
  assert.deepEqual(readTrendyolListings([{...row,promotions:[],hasCoupon:false}], category)[0].promotions,[]);
  assert.deepEqual(demandFromText('3 günde 1,2B+ ürün satıldı!',url), {
    kind:'sales', units:1200, period:'Past 3 days', atLeast:true, url,
  });
  assert.equal(demandFromText('3 günde 1,2B+ kişi favoriledi!',url),undefined);
  assert.equal(hasComparableProductName('Karadut & Karamürver & Ahududu Özü', ['karadut','ozu']), false);
});

test('Trendyol discovery selects a linked category containing the tracked and comparable listings', () => {
  const { rankTrendyolCategories } = require('../src/lib/weekly-competition-server.ts');
  const store = 'https://www.trendyol.com';
  const tracked = `${store}/zuhre-ana/karadut-ozu-670-gr-p-712245449`;
  const general = `${store}/gida-ve-icecek-x-c103946`;
  const exact = `${store}/gurme-ve-organik-urunler-x-c103996`;
  const rival = `${store}/havran-kocaseyit/karadut-ozu-1350-g-p-198702202`;
  const mixed = `${store}/another/karadut-ve-karamurver-ozu-p-121`;
  const ranked = rankTrendyolCategories([
    { url:general, raw:rival }, { url:exact, raw:`[Your product](${tracked}) [Rival](${rival}) [Repeat](${rival}) [Bundle](${mixed})` },
    { url:`${store}/cakil-tasi-x-c103`,raw:mixed },
  ], ['karadut','ozu'], [tracked]);
  assert.deepEqual(ranked, [{ url:exact, includesOwned:true, listings:2 }, { url:general, includesOwned:false, listings:1 }]);
});

test('newcomers need release evidence and a real best-seller rank improvement in the same category', () => {
  const { buildCompetitionEvidence, selectCompetition } = require('../src/lib/competition-evidence.ts');
  const { own, rivals } = verifiedFixture();
  const current = rivals.map((item, index) => ({ ...item, newRelease: index < 3 }));
  const prior = rivals.map((item, index) => ({
    ...item, demand: [{ ...item.demand[0], position: index === 0 ? 24 : index === 1 ? 22 : index === 2 ? 7 : 25,
      scope: index === 1 ? 'Different category' : item.demand[0].scope }],
  }));
  const selection = list => selectCompetition(own, list, 'Example', ['linen','cover'], ['amazon.co.uk']);
  const previous = { ...buildWeeklyReport('GB', own, prior), competition: buildCompetitionEvidence(selection(prior)),
    observedAt: new Date(Date.now() - 7 * 86_400_000).toISOString() };
  const result = buildCompetitionEvidence(selection(current), previous);
  assert.equal(result.coverage.verified, 5);
  assert.equal(result.newcomers.length, 1);
  assert.deepEqual(result.newcomers[0], { name:current[0].name, url:current[0].url, before:24, after:4, scope:'Linen covers' });
  const uncertain = buildCompetitionEvidence(selection([{ ...current[0], newRelease:undefined }, ...current.slice(1)]), previous);
  assert.equal(uncertain.comparison.ready, false);
  assert.equal(uncertain.comparison.unresolvedLaunches, 1);
});

test('published sales minimums can be compared without proving a newcomer’s sales growth', () => {
  const { buildCompetitionEvidence,selectCompetition } = require('../src/lib/competition-evidence.ts');
  const { own,rivals } = verifiedFixture();
  const source = list => selectCompetition(own,list,'Example',['linen','cover'],['amazon.co.uk']);
  const prior = rivals.map(item => ({...item,demand:[{kind:'sales',period:'Past month',units:100,atLeast:true,url:item.url}]}));
  const previous = {...buildWeeklyReport('GB',own,prior),competition:buildCompetitionEvidence(source(prior)),
    observedAt:'2026-12-28T13:00:00Z'};
  const measured = prior.map(item => ({...item,newRelease:true,demand:[{...item.demand[0],units:250}]}));
  const result = buildCompetitionEvidence(source(measured),previous,Date.parse('2026-12-29T13:00:00Z'));
  assert.equal(result.comparison.matchedRivals,5);
  assert.equal(result.comparison.ready,true);
  assert.deepEqual(result.newcomers,[]);
});

test('Trendyol accepts two adjacent sales-rank lines with category scope on the product page', () => {
  const { readPublishedMarketplaceBlock } = require('../src/lib/marketplace-competition-source.ts');
  const { hasMarketEvidence } = require('../src/lib/competition-evidence.ts');
  const url = 'https://www.trendyol.com/ravla/karadut-ozu-340g-p-229422487';
  const item = { name:'Ravla Karadut Özü - 340g', url, demand:[], promotions:[] };
  const heading = '# Ravla Karadut Özü - 340g';
  const withScope = signal => ['Gurme ve Organik Ürünler kategorisinde', signal, heading, '400 TL', 'Sepete Ekle'].join('\n');
  const verified = readPublishedMarketplaceBlock(withScope('En Çok Satılan #5'), item);
  assert.deepEqual(verified.demand, [
    { kind:'rank', metric:'bestselling', position:5, scope:'gurme ve organik urunler', url },
  ]);
  assert.equal(hasMarketEvidence(readPublishedMarketplaceBlock(withScope('En Çok Favorilenen #7'), item)), false);
  assert.equal(hasMarketEvidence(readPublishedMarketplaceBlock('En Çok Satılan #5\n' + heading, item)), false);
});

test('Amazon sales badges verify locale-specific lower bounds from the product’s marketplace', () => {
  const { demandFromText } = require('../src/lib/competition-evidence.ts');
  const marketBadges = [
    ['amazon.com.tr','Geçen ay 1 B adetten fazla satın alındı',1000],
    ['amazon.de','400+ gekauft Mal im letzten Monat',400],
    ['amazon.nl','500+ gekocht in de afgelopen maand',500],
    ['amazon.com.be','Plus de 50 achetés au cours du mois dernier',50],
    ['amazon.fr','Plus de 100 achetés au cours du mois dernier',100],
    ['amazon.fr','Plus de 5 k achetés au cours du mois dernier',5000],
    ['amazon.es','200+ comprados el mes pasado',200],
  ];
  for (const [host,badge,units] of marketBadges) {
    const url = `https://www.${host}/dp/B0CF8X4H77`;
    assert.deepEqual(demandFromText(badge,url),{kind:'sales',units,atLeast:true,period:'Past month',url});
    assert.equal(demandFromText(badge,'https://www.n11.com/urun/charger-1001'),undefined);
  }
  assert.equal(demandFromText('500+ beoordelingen','https://www.amazon.nl/dp/B0CF8X4H77'),undefined);
});

test('selected sources preserve published category and sales evidence without treating search rank or buyers as units', () => {
  const { findAuditMarket } = require('../src/lib/audit-markets.ts');
  const { marketplaceSourceOffers } = require('../src/lib/verified-channel-sources.ts');
  const { hasMarketEvidence } = require('../src/lib/competition-evidence.ts');
  const observed = new Date('2026-12-28T13:00:00Z');
  const us = findAuditMarket('US');
  const listing = {
    url:'https://www.amazon.com/dp/B012345678', title:'USB Charger', brand:'Example',
    price:{ value:19, currency:'USD' }, inStock:true, stars:'4.3', reviewsCount:'1,500',
    position:1, isBestSeller:true, scrapedAt:observed.toISOString(),
  };
  const [searchResult] = marketplaceSourceOffers('amazon.com', us, [listing], observed);
  assert.equal(hasMarketEvidence(searchResult), false);
  const [ranked] = marketplaceSourceOffers('amazon.com', us, [{
    ...listing, bestsellerRanks:[{ rank:7, category:'USB Chargers', url:'https://www.amazon.com/gp/bestsellers/pc/' }],
  }], observed);
  assert.equal(hasMarketEvidence(ranked), true);
  assert.equal(ranked.demand[0].position, 7);
  assert.equal(ranked.reviewCount, 1500);
  assert.deepEqual(marketplaceSourceOffers('amazon.com', us, [{ ...listing, url:'https://www.amazon.de/dp/B012345678' }], observed), []);
  assert.deepEqual(marketplaceSourceOffers('amazon.com', us, [{ ...listing, scrapedAt:'2026-12-27T10:00:00Z' }], observed), []);

  const [allegro] = marketplaceSourceOffers('allegro', findAuditMarket('PL'), [{
    url:'https://allegro.pl/oferta/charger-123', title:'USB Charger', price:19, currency:'PLN',
    position:1, recentBuyers:500, recentBuyersScope:'product', popularityLabel:'500 osób kupiło ostatnio',
  }], observed);
  assert.equal(hasMarketEvidence(allegro), false);
  assert.equal(allegro.contextLabel, '500 osób kupiło ostatnio');
});

test('mixed-channel actors and failed attempts all use the same hard weekly reservation', async () => {
  const { findAuditMarket } = require('../src/lib/audit-markets.ts');
  const { ReportBudget } = require('../src/lib/report-budget.ts');
  const { collectChannelSources } = require('../src/lib/verified-channel-sources.ts');
  const originalFetch = global.fetch;
  const key = process.env.APIFY_API_TOKEN;
  const caps = [];
  process.env.APIFY_API_TOKEN = 'fixture';
  global.fetch = async url => {
    const target = new URL(url);
    caps.push(Number(target.searchParams.get('maxTotalChargeUsd')));
    return new Response(null, { status:503 });
  };
  try {
    const budget = new ReportBudget(.03);
    assert.equal(budget.reserve(.02), true);
    const selection = {market:'TR',channels:['trendyol','hepsiburada','pazarama','n11','physical-store'],locations:['İstanbul']};
    const result = await collectChannelSources({ selection, market:findAuditMarket('TR'), query:'karadut ozu',
      terms:['karadut','ozu'], links:[], weekly:true, observedAt:new Date('2026-12-28T13:00:00Z'),
      budget, signal:new AbortController().signal });
    assert.equal(caps.length, 1);
    assert.ok(.02 + caps[0] <= .03 && result.report.reservedUsd <= .03);
    assert.ok(result.report.sources.some(source => source.status === 'budget'));
    assert.equal(result.offers.length, 0);
  } finally {
    global.fetch = originalFetch;
    if (key === undefined) delete process.env.APIFY_API_TOKEN;
    else process.env.APIFY_API_TOKEN = key;
  }
});

test('Pazarama keeps category rank and enriches only exact ranked products when search fails', async () => {
  const { findAuditMarket } = require('../src/lib/audit-markets.ts');
  const { ReportBudget } = require('../src/lib/report-budget.ts');
  const { collectChannelSources } = require('../src/lib/verified-channel-sources.ts');
  const key = process.env.APIFY_API_TOKEN;
  const originalFetch = global.fetch;
  const category = 'https://www.pazarama.com/camasir-makinesi-deterjanlari-k-k11020';
  const first = 'https://www.pazarama.com/example-camasir-deterjani-p-8697713823051';
  const second = 'https://www.pazarama.com/another-camasir-deterjani-p-8697713839571';
  const observedAt = new Date('2026-12-29T07:19:00Z');
  const row = (url, brand) => ({ url, brand, name:`${brand} Çamaşır Deterjanı`, price:100,currency:'TRY',rating:4.5,reviewCount:20,
    inStock:true,scrapedAt:observedAt.toISOString() });
  process.env.APIFY_API_TOKEN = 'fixture';
  global.fetch = async (url, init) => {
    const payload = JSON.parse(init.body);
    assert.equal(new URL(url).searchParams.get('maxTotalChargeUsd') !== null,true);
    if (payload.searchQueries) return new Response(null,{status:503});
    if (payload.startUrls[0].url === category) {
      assert.equal(payload.sort,'cok-satanlar');
      assert.equal(payload.scrapeDetails,false);
      return Response.json([row(first,'Example'),row(second,'Another')].map(row => ({ ...row,source:'category',sourceQuery:category })));
    }
    assert.deepEqual(payload.startUrls,[{url:first},{url:second}]);
    return Response.json([
      { ...row(first,'Example'),source:'product',sourceQuery:first,reviews:[{ rating:5,text:'Temizleme kalitesi çok iyi' }] },
      { ...row(second,'Another'),source:'product',sourceQuery:first,reviews:[{ rating:1,text:'Hasarlı paket geldi' }] },
    ]);
  };
  try {
    const budget = new ReportBudget(.60);
    const result = await collectChannelSources({ selection:{ market:'TR',channels:['pazarama'],locations:[] },market:findAuditMarket('TR'),
      query:'çamaşır deterjanı',terms:['camasir','deterjani'],links:[],weekly:false,observedAt,
      priorRankUrls:[category],budget,signal:new AbortController().signal });
    assert.equal(result.offers[0].demand[0].position,1);
    assert.equal(result.offers[0].feedback.positive,1);
    assert.equal(result.offers[1].demand[0].position,2);
    assert.equal(result.offers[1].feedback,undefined);
    assert.equal(result.report.sources[0].attempts[0].status,'request-failed');
    assert.deepEqual(result.report.sources[0].attempts.slice(1).map(attempt=>attempt.status),['verified','verified']);
    assert.equal(budget.reserved,.040);
  } finally {
    global.fetch = originalFetch;
    if (key === undefined) delete process.env.APIFY_API_TOKEN;
    else process.env.APIFY_API_TOKEN = key;
  }
});

test('Amazon reviews must come from the selected marketplace and verified product', async () => {
  const { findAuditMarket } = require('../src/lib/audit-markets.ts');
  const { ReportBudget } = require('../src/lib/report-budget.ts');
  const { collectChannelSources } = require('../src/lib/verified-channel-sources.ts');
  const key = process.env.APIFY_API_TOKEN;
  const originalFetch = global.fetch;
  const asin = 'B012345678';
  process.env.APIFY_API_TOKEN = 'fixture';
  global.fetch = async (url) => {
    if (new URL(url).pathname.includes('amazon-reviews')) return Response.json([
      { asin,marketplace:'us',page_relation:'same',rating:5,text:'The charging quality is good' },
      { asin,marketplace:'us',page_relation:'variation_family',rating:1,text:'Charging quality is poor' },
      { asin,marketplace:'us',page_relation:'unknown',rating:1,text:'The charging speed is slow' },
      { asin,marketplace:'ca',page_relation:'same',rating:1,text:'The packaging was damaged' },
    ]);
    return Response.json([{ asin,title:'USB Charger',url:`https://www.amazon.com/dp/${asin}`,loadedCountryCode:'US',
      price:{value:25,currency:'USD'},inStock:true,brand:'Example',rating:4.5,reviewCount:20 }]);
  };
  try {
    const result = await collectChannelSources({ selection:{market:'US',channels:['amazon.com'],locations:[]},market:findAuditMarket('US'),
      query:'USB charger',terms:['usb','charger'],links:[],weekly:false,observedAt:new Date('2026-12-29T07:19:00Z'),
      budget:new ReportBudget(.60),signal:new AbortController().signal });
    assert.equal(result.offers[0].feedback.sampled,1);
    assert.equal(result.offers[0].feedback.positive,1);
    assert.equal(result.offers[0].feedback.negative,0);
  } finally {
    global.fetch = originalFetch;
    if (key === undefined) delete process.env.APIFY_API_TOKEN;
    else process.env.APIFY_API_TOKEN = key;
  }
});

test('Amazon Türkiye uses one bounded review request and separates a failed source from a verified sample', async t => {
  const {findAuditMarket} = require('../src/lib/audit-markets.ts');
  const {ReportBudget} = require('../src/lib/report-budget.ts');
  const {collectChannelSources} = require('../src/lib/verified-channel-sources.ts');
  const {measureChannelFields} = require('../src/lib/channel-report-evidence.ts');
  const asin = 'B0CWVDJKH9';
  const url = `https://www.amazon.com.tr/dp/${asin}`;
  const product = {asin,url,title:'Karadut Özü 670 g',brand:'Pilot',price:540,currency:'TRY',
    inStock:true,rating:4.5,reviewCount:20,variantAsins:[],monthlyPurchaseVolume:'Geçen ay 1 B adetten fazla satın alındı'};
  const review = {recordType:'review',asin,url,verifiedPurchase:true};
  const original = global.fetch;
  const key = process.env.APIFY_API_TOKEN;
  process.env.APIFY_API_TOKEN = 'fixture';
  t.after(() => {global.fetch = original; if (key === undefined) delete process.env.APIFY_API_TOKEN; else process.env.APIFY_API_TOKEN = key;});
  let reads = 0;
  let timeOut = false;
  global.fetch = async (address,init) => {
    const request = new URL(address);
    if (!request.pathname.includes('jaybird')) {
      assert.match(request.pathname,/junglee/);
      assert.equal(request.searchParams.get('maxTotalChargeUsd'),'0.01');
      assert.deepEqual(JSON.parse(init.body).categoryOrProductUrls,[{url}]);
      return Response.json([product]);
    }
    reads++;
    assert.equal(request.searchParams.get('maxTotalChargeUsd'),'0.009');
    assert.equal(request.searchParams.get('timeout'),'13');
    const body = JSON.parse(init.body);
    assert.deepEqual(body.productUrls,[url]);
    assert.equal(body.domain,'amazon.com.tr');
    if (timeOut) return new Response(null,{status:408});
    return Response.json([
      {...review,rating:5,text:'The taste and consistency are excellent'},
      {...review,rating:1,text:'The packaging was damaged on delivery'},
      {...review,variantAsin:'B012345678',rating:1,text:'Wrong variant must never enter the sample'},
      {...review,url:url.replace('.com.tr','.de'),rating:1,text:'Wrong market must never enter the sample'},
    ]);
  };
  const run = async () => {
    const budget = new ReportBudget(.03);
    const result = await collectChannelSources({selection:{market:'TR',channels:['amazon.com.tr'],locations:[]},market:findAuditMarket('TR'),
      query:'karadut özü',terms:['karadut','ozu'],links:[url],weekly:true,observedAt:new Date(),budget,signal:new AbortController().signal});
    assert.equal(budget.reserved,.019);
    measureChannelFields(result.report,result.offers);
    return result;
  };
  const result = await run();
  assert.equal(reads,1);
  assert.deepEqual([result.offers[0].feedback.positive,result.offers[0].feedback.negative],[1,1]);
  timeOut = true;
  const failed = await run();
  assert.equal(failed.report.sources[0].fields.find(field => field.field === 'critical-reviews').status,'request-failed');
  assert.equal(failed.report.sources[0].fields.find(field => field.field === 'price').status,'verified');
});

test('Quick Audit preserves Amazon Türkiye reviews from one listing when another listing times out', async t => {
  const {findAuditMarket} = require('../src/lib/audit-markets.ts');
  const {ReportBudget,QUICK_AUDIT_USD} = require('../src/lib/report-budget.ts');
  const {collectChannelSources} = require('../src/lib/verified-channel-sources.ts');
  const ids = ['B0CWVDJKH9','B012345678'];
  const listing = id => `https://www.amazon.com.tr/dp/${id}`;
  const products = ids.map((asin,index) => ({asin,url:listing(asin),title:'Karadut Özü 670 g',brand:`Pilot ${index}`,
    price:540,currency:'TRY',inStock:true,rating:4.5,reviewCount:20,variantAsins:[]}));
  const key = process.env.APIFY_API_TOKEN;
  const original = global.fetch;
  process.env.APIFY_API_TOKEN = 'fixture';
  t.after(() => {global.fetch = original; if (key === undefined) delete process.env.APIFY_API_TOKEN; else process.env.APIFY_API_TOKEN = key;});
  const reads = [];
  global.fetch = async (address,init) => {
    const request = new URL(address);
    if (!request.pathname.includes('jaybird')) return Response.json(products);
    const body = JSON.parse(init.body);
    assert.equal(request.searchParams.get('maxTotalChargeUsd'),'0.009');
    assert.equal(body.productUrls.length,1);
    const [url] = body.productUrls;
    reads.push(url);
    if (url === listing(ids[1])) return new Response(null,{status:408});
    return Response.json([{recordType:'review',asin:ids[0],url,verifiedPurchase:true,text:'The flavor and consistency are excellent',rating:5}]);
  };
  const budget = new ReportBudget(QUICK_AUDIT_USD);
  const result = await collectChannelSources({selection:{market:'TR',channels:['amazon.com.tr'],locations:[]},market:findAuditMarket('TR'),
    query:'karadut özü',terms:['karadut','ozu'],links:[listing(ids[0])],weekly:false,auditFocus:'reviews',observedAt:new Date(),budget,
    signal:new AbortController().signal});
  assert.deepEqual(reads,ids.map(listing));
  assert.equal(result.offers.find(item=>item.url===listing(ids[0])).feedback.positive,1);
  assert.equal(result.offers.find(item=>item.url===listing(ids[1])).feedback,undefined);
  const coverage = result.report.sources[0].fields.find(field=>field.field==='positive-reviews');
  assert.equal(coverage.status,'partial');
  assert.ok(coverage.issues.includes('request-failed'));
  assert.equal(budget.reserved,.122);
});

test('Walmart joins published sales, brand and both review samples by the exact variant within a weekly budget', async () => {
  const { findAuditMarket } = require('../src/lib/audit-markets.ts');
  const { ReportBudget } = require('../src/lib/report-budget.ts');
  const { collectChannelSources } = require('../src/lib/verified-channel-sources.ts');
  const key = process.env.APIFY_API_TOKEN;
  const originalFetch = global.fetch;
  const ids = ['1101','1102','1103','1104','1105'];
  const urlFor = id => `https://www.walmart.com/ip/dish-soap/${id}`;
  const salesBadge = '2K+ bought since yesterday';
  let needsDetail = false;
  let reviewReads = 0;
  const listing = (usItemId,hasSales) => ({ usItemId,url:urlFor(usItemId),name:'Dish Soap',price:10,currency:'USD',
    inStock:true,rating:4.5,reviewCount:50,badges:hasSales ? [salesBadge,'Rollback'] : ['Rollback'] });
  process.env.APIFY_API_TOKEN = 'fixture';
  global.fetch = async (url,init) => {
    const input = JSON.parse(init.body);
    if (new URL(url).pathname.includes('tortuga~walmart')) {
      if (!input.includeDetails) return Response.json(ids.map((id,index) => listing(id,!needsDetail || index < 4)));
      assert.deepEqual(input.startUrls,[{url:urlFor(ids[4])}]);
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(reviewReads,2);
      return Response.json([{...listing(ids[4],true),sourceUrl:urlFor(ids[4])}]);
    }
    reviewReads++;
    if (new URL(url).pathname.includes('s_actors~walmart')) {
      assert.deepEqual(input.products,ids);
      assert.equal(input.country,'US');
      assert.deepEqual(input.stars,[1,2]);
      return Response.json(ids.flatMap(id => {
        const exact = {country:'US',productId:id,variantId:id,productUrl:urlFor(id),rating:1,reviewText:'The bottle leaked in transit'};
        return [
          exact,
          {...exact,variantId:'9999',reviewText:'This different size arrived damaged'},
          {...exact,country:'CA',reviewText:'Another country had a different package'},
          {...exact,syndicatedFrom:'brand.example',reviewText:'This external review was duplicated'},
        ];
      }));
    }
    assert.deepEqual(input.startUrls,ids);
    assert.equal(input.includeReviewerNames,false);
    assert.deepEqual(input.stars,['4','5']);
    return Response.json(ids.flatMap(id => {
      const base = {status:'ok',country:'US',product_id:id,product_url:urlFor(id)};
      return [
        { ...base,record_type:'product',brand:`Brand ${id}` },
        { ...base,record_type:'review',reviewed_item_id:id,rating:5,text:'Good cleaning quality' },
        { ...base,record_type:'review',reviewed_item_id:'9999',rating:1,text:'This different size arrived damaged' },
      ];
    }));
  };
  try {
    for (const [lookupDetail,expectedBudget] of [[false,.0245],[true,.03]]) {
      needsDetail = lookupDetail;
      reviewReads = 0;
      const budget = new ReportBudget(.03);
      const result = await collectChannelSources({ selection:{market:'US',channels:['walmart-marketplace'],locations:[]},market:findAuditMarket('US'),
        query:'dish soap',terms:['dish','soap'],links:[],weekly:true,observedAt:new Date('2026-12-29T07:19:00Z'),budget,signal:new AbortController().signal });
      assert.equal(result.report.sources[0].verified,5);
      assert.equal(budget.reserved,expectedBudget);
      for (const [index,offer] of result.offers.entries()) {
        assert.equal(offer.brand,`Brand ${ids[index]}`);
        assert.equal(offer.demand[0].units,2000);
        assert.deepEqual([offer.feedback.positive,offer.feedback.negative],[1,1]);
        assert.deepEqual(offer.promotions,['Rollback']);
      }
    }
  } finally {
    global.fetch = originalFetch;
    if (key === undefined) delete process.env.APIFY_API_TOKEN;
    else process.env.APIFY_API_TOKEN = key;
  }
});

test('Hepsiburada uses only the publisher-linked variant and exact review sort without inventing demand', async () => {
  const { findAuditMarket } = require('../src/lib/audit-markets.ts');
  const { ReportBudget } = require('../src/lib/report-budget.ts');
  const { collectChannelSources } = require('../src/lib/verified-channel-sources.ts');
  const key = process.env.APIFY_API_TOKEN;
  const originalFetch = global.fetch;
  const family = 'https://www.hepsiburada.com/karadut-ozu-pm-HBC00004QLXSH';
  const review = 'https://www.hepsiburada.com/karadut-ozu-p-HBCV00004QLXSI-yorumlari';
  const other = review.replace('QLXSI','QLXSZ');
  const row = (url,final_url,cleaned_html) => ({ url,final_url,status:'success',response_status:200,outputs:{cleaned_html} });
  const card = (rating,text) => '<div class="hermes-ReviewCard-module-example">' +
    '<div class="star"></div>'.repeat(rating) + '<div class="outlinedStar"></div>'.repeat(5-rating) +
    `<div><span style="text-align:start">${text}</span></div></div>`;
  process.env.APIFY_API_TOKEN = 'fixture';
  global.fetch = async (url,init) => {
    const request = new URL(url);
    if (request.pathname.includes('topapi')) return Response.json([{url:family,name:'Karadut Özü 670 g',brand:'Pilot',
      price:125,currency:'TRY',inStock:true,rating:4.4,reviewCount:200}]);
    if (request.pathname.includes('scrapewise')) return Response.json([]);
    assert.equal(request.searchParams.get('maxTotalChargeUsd'),'0.071');
    const {urls} = JSON.parse(init.body);
    if (urls[0] === family) return Response.json([row(family,family,
      `<a href="${review}">Değerlendirmeler</a><a href="${other.replace('karadut-ozu','visne-ozu')}">Farklı ürün</a>`)]);
    assert.equal(urls.length,2);
    assert.ok(urls.every(link => link.startsWith(review + '?')));
    const [low,high] = urls;
    const html = (stars,text) => `<div class="paginationContentHolder">${card(stars,text)}</div>`;
    return Response.json([
      row(low,low,html(1,'The packaging leaked during delivery')),
      row(high,high,html(5,'The flavor tasted great')),
      row(low,low.replace('QLXSI','QLXSZ'),html(1,'A different variant had bad quality')),
      row(high,low,html(1,'The final page had the wrong sort')),
      row(low,low,html(5,'A favorable rating in the low sample')),
    ]);
  };
  try {
    const budget = new ReportBudget(.60);
    const result = await collectChannelSources({ selection:{market:'TR',channels:['hepsiburada'],locations:[]},market:findAuditMarket('TR'),
      query:'karadut özü',terms:['karadut','ozu'],links:[family],weekly:false,observedAt:new Date('2026-12-29T07:19:00Z'),budget,signal:new AbortController().signal });
    assert.equal(result.report.sources[0].verified,0);
    assert.equal(result.report.sources[0].status,'incomplete');
    assert.equal(budget.reserved,.197);
    assert.deepEqual([result.offers[0].feedback.positive,result.offers[0].feedback.negative],[1,1]);
    assert.equal(result.offers[0].feedback.focusedLowRatings,true);
    assert.equal(result.report.sources[0].attempts.at(-1).offers,1);
  } finally {
    global.fetch = originalFetch;
    if (key === undefined) delete process.env.APIFY_API_TOKEN;
    else process.env.APIFY_API_TOKEN = key;
  }
});

test('the Benelux Amazon source rejects reviews of another variant and marketplace', async () => {
  const { findAuditMarket } = require('../src/lib/audit-markets.ts');
  const { ReportBudget } = require('../src/lib/report-budget.ts');
  const { collectChannelSources } = require('../src/lib/verified-channel-sources.ts');
  const key = process.env.APIFY_API_TOKEN;
  const originalFetch = global.fetch;
  const asin = 'B012345678';
  const host = 'amazon.nl';
  const product = `https://www.${host}/dp/${asin}`;
  const reviews = `https://www.${host}/product-reviews/${asin}?formatType=current_format`;
  process.env.APIFY_API_TOKEN = 'fixture';
  global.fetch = async (url,init) => {
    if (!new URL(url).pathname.includes('delicious_zebu')) return Response.json([{
      asin,url:product,title:'USB charger',brand:'Example',price:{value:28,currency:'EUR'},inStock:true,rating:4.5,reviewCount:50,
    }]);
    const input = JSON.parse(init.body);
    assert.deepEqual(input.ASIN_or_URL,[product]);
    assert.equal(input.variant_scope,'current_variant');
    assert.equal(input.country,'Netherlands (Nederland)');
    const exact = { ASIN:asin,VariantASIN:asin,ProductLink:product,PageUrl:reviews,ReviewScore:'5.0',ReviewContent:'The charging quality is good' };
    return Response.json([
      exact,
      { ...exact,VariantASIN:'B987654321',ReviewScore:'1.0',ReviewContent:'Ambalaj parçalanmış geldi' },
      { ...exact,PageUrl:reviews.replace(host,'amazon.de'),ReviewScore:'1.0',ReviewContent:'The speed is poor' },
    ]);
  };
  try {
    const budget = new ReportBudget(.60);
    const result = await collectChannelSources({ selection:{market:'NL',channels:[host],locations:[]},market:findAuditMarket('NL'),
      query:'usb charger',terms:['usb','charger'],links:[],weekly:false,observedAt:new Date('2026-12-29T07:19:00Z'),budget,signal:new AbortController().signal });
    assert.deepEqual([result.offers[0].feedback.positive,result.offers[0].feedback.negative],[1,0]);
    assert.equal(result.report.sources[0].attempts.filter(item => item.source.startsWith('delicious_zebu')).length,2);
  } finally {
    global.fetch = originalFetch;
    if (key === undefined) delete process.env.APIFY_API_TOKEN;
    else process.env.APIFY_API_TOKEN = key;
  }
});

test('Walmart deep review reads keep only verified low reviews from the exact purchased variant', async () => {
  const { readWalmartDeepCriticalReviews } = require('../src/lib/verified-channel-sources.ts');
  const { ReportBudget } = require('../src/lib/report-budget.ts');
  const key = process.env.APIFY_API_TOKEN;
  const originalFetch = global.fetch;
  const id = '16338862371';
  const listing = 'https://www.walmart.com/ip/Ozark-Trail-Bottle/' + id;
  const review = {type:'review',productId:id,productUrl:listing,reviewedItemId:id,rating:1,
    verifiedPurchase:true,text:'The cap leaked around the packaging'};
  process.env.APIFY_API_TOKEN = 'fixture';
  global.fetch = async (url,init) => {
    assert.match(url,/plumblinedata/);
    assert.equal(new URL(url).searchParams.get('maxTotalChargeUsd'),'0.032');
    const input = JSON.parse(init.body);
    assert.deepEqual(input.productIds,[id,'17705761195','5586259775']);
    assert.equal(input.maxResults,60);
    assert.equal(input.verifiedOnly,true);
    return Response.json([{...review,reviewedItemId:'9969351415'},review,
      {...review,verifiedPurchase:false},{...review,syndicatedFrom:'another retailer'},{...review,rating:3}]);
  };
  try {
    const ids = [id,'17705761195','5586259775','1647112206'];
    const budget = new ReportBudget(.04);
    const result = await readWalmartDeepCriticalReviews(ids,budget,new AbortController().signal);
    assert.equal(result.attempt.status,'verified');
    assert.equal(result.rows.length,1);
    assert.equal(result.rows[0].reviewedItemId,id);
    assert.equal(budget.reserved,.032);
    const denied = await readWalmartDeepCriticalReviews(ids,new ReportBudget(.03),new AbortController().signal);
    assert.equal(denied.attempt.status,'budget');
  } finally {
    global.fetch = originalFetch;
    if (key === undefined) delete process.env.APIFY_API_TOKEN;
    else process.env.APIFY_API_TOKEN = key;
  }
});

test('n11 weekly attaches native reviews to ranked URLs without switching sellers', async () => {
  const { findAuditMarket } = require('../src/lib/audit-markets.ts');
  const { ReportBudget } = require('../src/lib/report-budget.ts');
  const { collectChannelSources } = require('../src/lib/verified-channel-sources.ts');
  const key = process.env.APIFY_API_TOKEN;
  const originalFetch = global.fetch;
  const category = 'https://www.n11.com/supermarket/deterjan-ve-temizlik/tablet?srt=SALES_VOLUME';
  const path = '/urun/tablet-deterjan-102?magaza=original';
  const link = 'https://www.n11.com' + path;
  let categoryRuns = 0;
  process.env.APIFY_API_TOKEN = 'fixture';
  global.fetch = async (url,init) => {
    const input = JSON.parse(init.body);
    if (new URL(url).pathname.includes('stealth_mode')) {
      categoryRuns++;
      assert.equal(input.sort_by,'SALES_VOLUME');
      return Response.json([{url:path,from_url:category,category_id:123,category_names:['Temizlik','Tablet'],is_ad_bidding:false,
        name:'Tablet Deterjan',display_price_str:'100 TL',display_price:100,score:4.5,total_review_count:20,stock:3}]);
    }
    assert.deepEqual(input.startUrls,[{url:link}]);
    const product = { url:link,source:link,name:'Tablet Deterjan',brand:'Brand',price:100,currency:'TRY',rating:4.5,reviewCount:20,inStock:true };
    return Response.json([
      { ...product,source:link.replace('original','different'),reviews:[{rating:1,text:'Ambalaj parçalanmış geldi'}] },
      { ...product,reviews:[{rating:5,text:'Temizleme kalitesi çok iyi'}] },
    ]);
  };
  try {
    const budget = new ReportBudget(.03);
    const request = { selection:{market:'TR',channels:['n11'],locations:[]},market:findAuditMarket('TR'),
      query:'tablet deterjan',terms:['tablet','deterjan'],links:[],weekly:true,observedAt:new Date('2026-12-29T07:19:00Z'),
      priorRankUrls:[category],budget,signal:new AbortController().signal,categoryReads:new Map() };
    const result = await collectChannelSources(request);
    const [offer] = result.offers;
    assert.equal(offer.brand,'Brand');
    assert.equal(offer.demand[0].position,1);
    assert.deepEqual([offer.feedback.positive,offer.feedback.negative],[1,0]);
    assert.equal(budget.reserved,.029);
    const secondBudget = new ReportBudget(.03);
    const second = await collectChannelSources({...request,budget:secondBudget});
    assert.equal(second.offers[0].demand[0].position,1);
    assert.equal(categoryRuns,1);
    assert.equal(secondBudget.reserved,.004);
  } finally {
    global.fetch = originalFetch;
    if (key === undefined) delete process.env.APIFY_API_TOKEN;
    else process.env.APIFY_API_TOKEN = key;
  }
});

test('Hepsiburada shares two exact product review samples, caches only aggregate evidence and skips spending for a cache hit', async () => {
  const { collectHepsiburadaReviewBatch } = require('../src/lib/hepsiburada-review-source.ts');
  const { ReportBudget } = require('../src/lib/report-budget.ts');
  const originalFetch = global.fetch;
  const originalToken = process.env.APIFY_API_TOKEN;
  const items = ['ABC001','ABC002'].map(id=>`https://www.hepsiburada.com/karadut-ozu-p-HBCV${id}`);
  const category = 'https://www.hepsiburada.com/aktar-urunleri-c-80461108?filtreler=aktarcesidi%3AKaradut&siralama=coksatan';
  const samples = new Map();
  const db = {
    from() {return {select(){return this;},in(){return this;},gte(){return this;},lte(){return this;},
      abortSignal:async()=>({data:[...samples.values()]})};},
    rpc(_name,args) {
      return {abortSignal:async()=>samples.set(args.p_key,{ listing_key:args.p_key,review_url:args.p_review_url,
        observed_at:args.p_observed_at,feedback:args.p_feedback })};
    },
  };
  let calls = 0;
  process.env.APIFY_API_TOKEN = 'fixture';
  global.fetch = async (uri,input) => {
    assert.equal(new URL(uri).searchParams.get('maxTotalChargeUsd'),'0.071');
    calls++;
    const {urls} = JSON.parse(input.body);
    assert.equal(urls.length,5);
    return Response.json(urls.map(url=>{
      if (url === category) return {url,final_url:url,status:'success',response_status:200,outputs:{cleaned_html:
        '<h1>Karadut Aktar Ürünleri</h1><span class="horizontalSortingBar-current">Çok satanlar</span>' +
        '<li class="productListContent-card" id="i0"><a class="productCardLink-module_productCardLink" href="/karadut-ozu-p-HBCVABC001">Karadut Özü</a></li>'}};
      const low = new URL(url).searchParams.get('sirala') === 'star,asc';
      const stars = '<div class="star"></div>'.repeat(low ? 1 : 5) + '<div class="outlinedStar"></div>'.repeat(low ? 4 : 0);
      return {url,final_url:url,status:'success',response_status:200,outputs:{cleaned_html:
        `<div class="paginationContentHolder"><div class="hermes-ReviewCard-module-fixture">${stars}<span style="text-align:start">${low ? 'Ambalaj hasarlı geldi' : 'Ürünün tadı çok iyi'}</span></div></div>`}};
    }));
  };
  try {
    const budget = new ReportBudget(.15);
    const signal = new AbortController().signal;
    const result = await collectHepsiburadaReviewBatch(items,budget,signal,db,async cents=>{assert.equal(cents,8);return null;},category);
    assert.equal(result.evidence.size,2);
    assert.equal(result.category.ranks.get(':HBCVABC001').position,1);
    assert.equal(budget.reserved,.071);
    assert.ok([...samples.values()].every(row=>row.feedback.positive === 1 && row.feedback.negative === 1));
    const repeat = new ReportBudget(.15);
    assert.equal((await collectHepsiburadaReviewBatch(items,repeat,signal,db,async()=>assert.fail('cache hit cannot reserve'))).evidence.size,2);
    assert.equal(calls,1);
    assert.equal(repeat.reserved,0);
    for (const row of samples.values()) row.observed_at = new Date(Date.now()-24*60*60*1000).toISOString();
    const expired = await collectHepsiburadaReviewBatch(items,new ReportBudget(.15),signal,db,async()=> 'budget');
    assert.equal(expired.evidence.size,0);
    assert.equal(expired.attempts[0].status,'budget');
  } finally {
    global.fetch = originalFetch;
    if (originalToken === undefined) delete process.env.APIFY_API_TOKEN;
    else process.env.APIFY_API_TOKEN = originalToken;
  }
});

test('weekly Hepsiburada fallback returns offer context without treating search positions as sales rank', async t => {
  const {findAuditMarket} = require('../src/lib/audit-markets.ts');
  const {ReportBudget} = require('../src/lib/report-budget.ts');
  const {collectChannelSources} = require('../src/lib/verified-channel-sources.ts');
  const {measureChannelFields} = require('../src/lib/channel-report-evidence.ts');
  const original = global.fetch;
  const key = process.env.APIFY_API_TOKEN;
  process.env.APIFY_API_TOKEN = 'fixture';
  t.after(() => {global.fetch = original; if (key === undefined) delete process.env.APIFY_API_TOKEN; else process.env.APIFY_API_TOKEN = key;});
  let called = 0;
  global.fetch = async (address,init) => {
    const request = new URL(address);
    assert.match(request.pathname,/scrapewise~hepsiburada/);
    assert.equal(request.searchParams.get('maxTotalChargeUsd'),'0.01');
    assert.equal(JSON.parse(init.body).maxItems,3);
    called++;
    return Response.json([{name:'Karadut Özü 670 g',url:'https://www.hepsiburada.com/karadut-ozu-p-HBCV00004QLXSI',
      brand:'Pilot',price:600,currency:'TRY',rating:4.3,reviewCount:1837,inStock:true,position:1}]);
  };
  const budget = new ReportBudget(.03);
  budget.reserve(.02);
  const result = await collectChannelSources({selection:{market:'TR',channels:['hepsiburada'],locations:[]},market:findAuditMarket('TR'),
    query:'karadut özü',terms:['karadut','ozu'],links:[],weekly:true,observedAt:new Date(),budget,signal:new AbortController().signal});
  measureChannelFields(result.report,result.offers);
  const source = result.report.sources[0];
  assert.equal(called,1);
  assert.equal(budget.reserved,.03);
  assert.equal(source.fields.find(field => field.field === 'price').status,'verified');
  assert.equal(source.fields.find(field => field.field === 'rank').status,'unverified');
  assert.equal(source.verified,0);
});

test('Hepsiburada category positions require the active publisher sort and exact listing identities', () => {
  const {readHepsiburadaSalesRanks} = require('../src/lib/hepsiburada-review-source.ts');
  const {mergeMarketplaceObservations} = require('../src/lib/marketplace-competition-source.ts');
  const url = 'https://www.hepsiburada.com/aktar-urunleri-c-80461108?filtreler=aktarcesidi%3AKaradut&siralama=coksatan';
  const card = (index,id,text='Karadut Özü') => `<li class="productListContent-fixture" id="i${index}"><a class="productCardLink-module_productCardLink" href="/karadut-ozu-p-HBCV${id}">${text}</a></li>`;
  const markup = '<h1>Karadut Aktar Ürünleri</h1><span class="horizontalSortingBar-current">Çok satanlar</span>' +
    card(0,'ABC1') + card(1,'SPONSOR','Sponsorlu') + card(2,'ABC2');
  const row = {url,final_url:url,status:'success',response_status:200,outputs:{cleaned_html:markup}};
  assert.deepEqual([...readHepsiburadaSalesRanks(row,url).values()].map(x=>x.position),[1,3]);
  assert.equal(readHepsiburadaSalesRanks({...row,outputs:{cleaned_html:markup.replace('Çok satanlar','Önerilen sıralama')}},url).size,0);
  assert.equal(readHepsiburadaSalesRanks({...row,final_url:url.replace('coksatan','onerilen')},url).size,0);
  const product = {url:'https://www.hepsiburada.com/karadut-ozu-p-HBCVABC1'};
  const balanced = {sampled:3,positive:1,negative:2,topics:[]};
  assert.deepEqual(mergeMarketplaceObservations([{...product,feedback:balanced},
    {...product,feedback:{sampled:10,positive:10,negative:0,topics:[]}}])[0].feedback,balanced);
});

test('published local currency symbols and Walmart badge suffixes are normalized without accepting search rank', () => {
  const { findAuditMarket } = require('../src/lib/audit-markets.ts');
  const { marketplaceSourceOffers } = require('../src/lib/verified-channel-sources.ts');
  const { hasComparableProductName, productTerms } = require('../src/lib/competition-evidence.ts');
  const observed = new Date('2026-12-28T13:00:00Z');
  for (const [code, host, symbol, iso] of [
    ['TR', 'amazon.com.tr', 'TL', 'TRY'], ['FR', 'amazon.fr', '€', 'EUR'], ['GB', 'amazon.co.uk', '£', 'GBP'],
  ]) {
    const [offer] = marketplaceSourceOffers(host, findAuditMarket(code), [{
      title:'USB Charger 65W', brand:'Example', url:`https://www.${host}/dp/B012345678`, loadedCountryCode:code,
      price:{value:99,currency:symbol}, inStock:true, stars:'4.5', reviewsCount:'100',
      bestsellerRanks:[{ rank:12, category:'Chargers', url:`https://www.${host}/gp/bestsellers/pc/` }],
    }], observed);
    assert.equal(offer.currency, iso);
    assert.equal(offer.demand[0].position, 12);
  }
  const [badge, badgeOnly] = marketplaceSourceOffers('walmart-marketplace', findAuditMarket('US'), [
    {name:'Spring water',url:'https://www.walmart.com/ip/17551105035',price:1.47,currency:'USD',
      boughtSinceYesterdayText:'10K+ bought since yesterday, try a subscription'},
    {name:'Spring water',url:'https://www.walmart.com/ip/10315383',price:1.47,currency:'USD',bestSeller:true,position:1},
  ], observed);
  assert.deepEqual(badge.demand, [{kind:'sales',units:10000,atLeast:true,period:'Since yesterday',url:badge.url}]);
  assert.equal(badgeOnly.demand.length, 0);
  assert.ok(hasComparableProductName('Anker USB C Charger 65 W', productTerms('Caricatore USB C 65W')));
  assert.equal(hasComparableProductName('Anker USB C Charger 45 W', productTerms('Caricatore USB C 65W')), false);
});

test('offline reviews join only an unambiguous publisher branch at the same address', () => {
  const { linkLocationReviews } = require('../src/lib/channel-report-evidence.ts');
  const publisher = { name:'Example Grocer',area:'London',location:'42 Westbourne Grove, London, W2 5SH',sourceChannel:'retail-partner',
    url:'https://brand.example/stockists',relationshipVerified:true,rating:null,reviews:null };
  const map = {...publisher,location:'42 Westbourne Grove, London W2 5SH, United Kingdom',relationshipVerified:false,
    url:'https://www.google.com/maps/place/Example-Grocer-42/',rating:4.2,reviews:18 };
  const different = {...map,location:'44 Westbourne Grove, London W2 5SH, United Kingdom',rating:3};
  const result = linkLocationReviews([publisher],[map,different]);
  assert.equal(result[0].url,publisher.url);
  assert.equal(result[0].reviewSourceUrl,map.url);
  assert.equal(result[0].reviews,18);
  assert.equal(result[1].relationshipVerified,false);
  assert.equal(linkLocationReviews([publisher],[map,{...map,url:map.url + 'duplicate'}])[0].reviewSourceUrl,undefined);
  const turkish = {...publisher,name:'Sette Garden',area:'İstanbul',sourceChannel:'dealer',
    location:'Şerifali Mah. Turgut Özal Bulvarı No: 210 Ümraniye / İstanbul' };
  const mapped = {...map,name:turkish.name,area:turkish.area,sourceChannel:'dealer',
    location:'Şerifali, Turgut Özal Blv No:210, 34764 Ümraniye/İstanbul, Türkiye'};
  assert.equal(linkLocationReviews([turkish],[mapped])[0].rating,4.2);
});

test('channel evidence keeps the same rival’s other offer without counting it twice', () => {
  const { linkRivalOffers } = require('../src/lib/channel-report-evidence.ts');
  const { selectCompetition } = require('../src/lib/competition-evidence.ts');
  const rival = { name:'Example Karadut Özü 500 gr',brand:'Example',netContent:{amount:500,unit:'g'},gtin:'8690000000011',
    url:'https://www.trendyol.com/example/karadut-ozu-p-1234',price:90,currency:'TRY',availability:'in stock',rating:4.7,
    reviewCount:15,promotions:[],themes:[],demand:[{kind:'rank',position:5,metric:'bestselling',scope:'Karadut',url:'https://www.trendyol.com/karadut-x-c1'}] };
  const alternate = {...rival,url:'https://www.n11.com/urun/karadut-ozu-1005',price:85,demand:[],promotions:['3 Al 2 Öde']};
  const different = {...alternate,url:'https://www.n11.com/urun/karadut-ozu-1006',gtin:'8690000000028',price:59};
  const unverified = {...alternate,url:'https://www.n11.com/urun/karadut-ozu-1007',gtin:undefined,netContent:{amount:250,unit:'g'}};
  const report = { sources:[{channel:'n11',status:'incomplete',offers:3,verified:0}] };
  const selection = selectCompetition(null,[rival,alternate,different,unverified],'',['karadut','ozu'],['Trendyol','n11']);
  linkRivalOffers(report,selection.competitors,[rival,alternate,different,unverified]);
  assert.equal(selection.coverage.verified,1);
  assert.deepEqual(report.sources[0].marketOffers.map(item => [item.url,item.price,item.promotions,item.matchingRivalUrl]),
    [[alternate.url,85,['3 Al 2 Öde'],rival.url]]);
});

test('a successful reading without rank is distinct from a storefront failure and an unparseable extractor', async () => {
  const { findAuditMarket } = require('../src/lib/audit-markets.ts');
  const { ReportBudget } = require('../src/lib/report-budget.ts');
  const { collectChannelSources } = require('../src/lib/verified-channel-sources.ts');
  const originalFetch = global.fetch;
  const key = process.env.APIFY_API_TOKEN;
  process.env.APIFY_API_TOKEN = 'fixture';
  const row = {url:'https://www.hepsiburada.com/karadut-ozu-pm-HBC000017LZ5V',name:'Karadut Özü',brand:'Example',
    price:190,currency:'TRY',rating:4.5,reviews:28,stock:'in_stock'};
  const descriptors = [
    ['request-failed', new Response(null,{status:403})],
    ['empty', Response.json([])],
    ['unparsed', Response.json([{...row,currency:'UNSUPPORTED'}])],
    ['demand-unverified',Response.json([row])],
  ];
  try {
    for (const [expected, given] of descriptors) {
      global.fetch = async url => {
        const parsed = new URL(url);
        return parsed.pathname.includes('topapi~hepsiburada') ? given : Response.json([row]);
      };
      const budget = new ReportBudget(.1);
      const selection = {market:'TR',channels:['hepsiburada'],locations:[]};
      const result = await collectChannelSources({ selection, market:findAuditMarket('TR'), query:'karadut ozu',
        terms:['karadut','ozu'], links:[], weekly:false, observedAt:new Date('2026-12-28T13:00:00Z'),
        budget, signal:new AbortController().signal });
      const source = result.report.sources[0];
      assert.equal(source.attempts[0].status, expected);
      assert.equal(source.status, 'incomplete');
      assert.equal(source.verified, 0);
      assert.equal(source.offers, 1);
      if (expected === 'request-failed') assert.equal(source.attempts[0].httpStatus, 403);
      assert.ok(result.report.reservedUsd <= .074);
    }
  } finally {
    global.fetch = originalFetch;
    if (key === undefined) delete process.env.APIFY_API_TOKEN;
    else process.env.APIFY_API_TOKEN = key;
  }
});

test('publisher rankings accept only the active category sort and dated official ranking rows', () => {
  const { n11CategoryPositions, pazaramaCategoryPositions, readAllegroRankPage } = require('../src/lib/publisher-category.ts');
  const n11 = 'https://www.n11.com/supermarket/deterjan-ve-temizlik/tablet?srt=SALES_VOLUME';
  const entry = id => ({
    category_id:1001384,category_names:['Deterjan','Tablet'],from_url:n11,
    url:`/urun/deterjan-${id}?magaza=n11`,is_ad_bidding:false,
  });
  const ranks = n11CategoryPositions(n11,[entry(100), {...entry(101),is_ad_bidding:true},entry(102)]);
  assert.deepEqual([...ranks.values()].map(r=>r.position),[1,2]);
  assert.equal(n11CategoryPositions(n11,[entry(100),{...entry(102),from_url:n11.replace('SALES_VOLUME','PRICE_LOW')}]).size,0);
  assert.equal(n11CategoryPositions('https://www.n11.com/arama?q=tablet&srt=SALES_VOLUME',[entry(100)]).size,0);
  const pazarama = 'https://www.pazarama.com/camasir-makinesi-deterjanlari-k-K11020';
  const pazar = id => ({ url:`https://www.pazarama.com/deterjan-p-${id}`,sourceQuery:pazarama,source:'category' });
  assert.equal(pazaramaCategoryPositions(pazarama,[pazar('111'),pazar('222')]).get('222').position,2);
  const sorted = 'https://www.pazarama.com/camasir-makinesi-deterjanlari-k-k11020?siralama=cok-satanlar';
  assert.equal(pazaramaCategoryPositions(sorted,[pazar('111')]).get('111').url,sorted);
  assert.equal(pazaramaCategoryPositions(pazarama,[{...pazar('111'),sourceQuery:pazarama + '?siralama=artan-fiyat'}]).size,0);
  assert.equal(pazaramaCategoryPositions(pazarama,[{...pazar('111'),source:'search'}]).size,0);

  const published = `Aktualizacja rankingu: 28 grudnia 2026
## Najczęściej kupowane produkty
1. ### [1. Verified product](https://allegro.pl/oferta/detergent-100)
10 osób kupiło ten produkt
2. ### 2. Another product
[zobacz produkt](https://allegro.pl/oferta/liquid-200)
## Unrelated links`;
  const clock = new Date('2026-12-28T12:00:00Z');
  assert.deepEqual(readAllegroRankPage('https://allegro.pl/ranking/detergenty',published,clock)
    .map(entry=>entry.evidence.position),[1,2]);
  assert.deepEqual(readAllegroRankPage('https://allegro.pl/ranking/detergenty',published.replace('28 grudnia','14 grudnia'),clock),[]);
  assert.deepEqual(readAllegroRankPage('https://allegro.pl/listing?order=qd',published,clock),[]);
});

test('channel field coverage separates absent published ratings, unverified identity, publisher errors and missing listings', () => {
  const { measureChannelFields } = require('../src/lib/channel-report-evidence.ts');
  const n11 = 'https://www.n11.com/urun/karadut-ozu-1001';
  const offer = {name:'Karadut Özü',url:n11,price:110,currency:'TRY',availability:'in stock',rating:4.9,reviewCount:35,
    noPublishedLowRatings:true,promotions:['Published list price: 150 TRY']};
  const report = {locations:[],sources:[
    {channel:'n11',attempts:[
      {status:'request-failed',fields:['rank']},
      {status:'identity-unverified',fields:['positive-reviews']},
      {status:'budget',fields:['sales']},
    ]},
    {channel:'pazarama',attempts:[{status:'no-comparable-offers'}]},
  ]};
  measureChannelFields(report,[offer,{...offer,url:n11+'?utm_source=duplicate'}]);
  const fields = Object.fromEntries(report.sources[0].fields.map(item => [item.field,item]));
  assert.deepEqual(fields.price,{field:'price',checked:1,verified:1,status:'verified'});
  assert.deepEqual(fields['critical-reviews'],{field:'critical-reviews',checked:1,verified:0,status:'not-published',publisherReportsNone:1});
  assert.equal(fields['positive-reviews'].status,'identity-unverified');
  assert.equal(fields.rank.status,'request-failed');
  assert.equal(fields.sales.status,'budget');
  assert.equal(fields.promotions.status,'unverified');
  assert.equal(report.sources[1].fields.find(item => item.field === 'price').status,'no-match');
  measureChannelFields(report,[offer,{...offer,url:'https://www.n11.com/urun/karadut-ozu-1002',price:null,noPublishedLowRatings:undefined}]);
  assert.equal(report.sources[0].fields.find(item => item.field === 'critical-reviews').status,'unverified');
  assert.equal(report.sources[0].fields.find(item => item.field === 'price').status,'partial');
});

test('n11 written review samples require the exact public listing and active critical filter', () => {
  const { parseN11ReviewSamples, n11ReviewPage } = require('../src/lib/n11-review-source.ts');
  const product = {name:'Zühre Ana Karadut Özü 670 G',url:'https://www.n11.com/urun/zuhre-ana-karadut-ozu-670-g-42224465'};
  const url = n11ReviewPage(product.url);
  const source = {url,finalUrl:url,title:product.name,sort:' Olumsuz Yorumlar ',
    favorable:[{stars:5,text:'Paketleme ve teslimat güzeldi.'}],critical:[{stars:1,text:'Ürünün tadı kötüydü.'}],
    '#debug':{statusCode:200}};
  assert.equal(parseN11ReviewSamples([source],product).feedback.negative,1);
  assert.equal(parseN11ReviewSamples([{...source,sort:'En Yeniler'}],product).feedback.negative,0);
  assert.equal(parseN11ReviewSamples([{...source,finalUrl:url.replace('42224465','42224466')}],product).result,'identity-unverified');
  assert.equal(parseN11ReviewSamples([{...source,title:'Zühre Ana Karadut Özü 2 x 670 G'}],product).result,'identity-unverified');
  assert.equal(parseN11ReviewSamples([{...source,'#debug':{statusCode:403}}],product).result,'request-failed');
});

test('a publisher franchise roster does not assign a branch to the next city or count headquarters', () => {
  const { readOfficialRetailDirectory } = require('../src/lib/publisher-retail-directory.ts');
  const url = 'https://www.brand.com/magazalarimiz';
  const markdown = ['# Mağazalarımız','Brand franchise mağazalarımızı keşfedin.','BALIKESİR / KARESİ',
    '## BALIKESİR KARESİ','Adres: Yıldırım, Gazi Blv. NO:20/A, 10100 Karesi/Balıkesir','İZMİR / BAYRAKLI','## İZMİR BAYRAKLI',
    'ÇİÇEK MAH. 1610 SOK. NOI:236 A','KONYA / KARATAY','## BRAND MERKEZ','Karatay, Fetih Caddesi, Konya, Türkiye 184/a'].join('\n');
  const places = readOfficialRetailDirectory({url,markdown},{name:'Brand',website:url},['franchise','physical-store'],
    ['İzmir','Balıkesir','Konya'],new Date('2026-12-30T10:00:00Z'));
  assert.deepEqual(places.map(place => [place.name,place.area,place.sourceChannel]),[
    ['BALIKESİR KARESİ','Balıkesir','franchise'],['İZMİR BAYRAKLI','İzmir','franchise'],
  ]);
});

test('Allegro re-reads discovered official ranks when cached search content is stale', async () => {
  const { discoverAllegroRanks } = require('../src/lib/publisher-category.ts');
  const { ReportBudget } = require('../src/lib/report-budget.ts');
  const key = process.env.TAVILY_API_KEY;
  const originalFetch = global.fetch;
  const rankUrl = 'https://allegro.pl/ranking/detergenty';
  const markdown = day => `Aktualizacja rankingu: ${day} grudnia 2026\n## Najczęściej kupowane produkty\n### 1. [Na podstawie sprzedaży](https://allegro.pl/oferta/detergent-100001)`;
  process.env.TAVILY_API_KEY = 'fixture';
  global.fetch = async (url,init) => {
    const body = JSON.parse(init.body);
    if (new URL(url).pathname === '/search') return Response.json({ results:[
      {url:rankUrl,raw_content:markdown(20)}, {url:'https://example.com/ranking/detergenty',raw_content:markdown(29)},
    ] });
    assert.deepEqual(body.urls,[rankUrl]);
    assert.equal(body.extract_depth,'basic');
    return Response.json({results:[{url:rankUrl,raw_content:markdown(29)}]});
  };
  try {
    const budget = new ReportBudget(.03);
    const result = await discoverAllegroRanks('detergenty',new Date('2026-12-29T10:00:00Z'),budget,new AbortController().signal);
    assert.equal(result.listings[0].evidence.position,1);
    assert.equal(result.attempt.status,'verified');
    assert.equal(budget.reserved,.016);
  } finally {
    global.fetch = originalFetch;
    if (key === undefined) delete process.env.TAVILY_API_KEY;
    else process.env.TAVILY_API_KEY = key;
  }
});

test('Allegro combines fresh review polarities by catalog product and keeps buyer counts as context', async () => {
  const { collectChannelSources } = require('../src/lib/verified-channel-sources.ts');
  const { findAuditMarket } = require('../src/lib/audit-markets.ts');
  const { ReportBudget } = require('../src/lib/report-budget.ts');
  const observedAt = new Date('2026-12-29T13:30:00Z');
  const id = 'e131bcd1-bdd5-4d34-9a28-9556292ed310';
  const productUrl = 'https://allegro.pl/produkt/czajnik-elektryczny-tefal-' + id;
  const original = global.fetch;
  const apifyKey = process.env.APIFY_API_TOKEN;
  const tavilyKey = process.env.TAVILY_API_KEY;
  process.env.APIFY_API_TOKEN = 'fixture';
  delete process.env.TAVILY_API_KEY;
  global.fetch = async (url, request) => {
    const payload = JSON.parse(request.body);
    if (url.includes('scraplify')) return Response.json([{
      productId:id,url:productUrl + '?offerId=15736473374',title:'Czajnik elektryczny Tefal 1,7 L',brand:'Tefal',
      price:119,currency:'PLN',rating:4.9,ratingCount:4446,recentBuyers:967,popularityLabel:'967 osób kupiło ostatnio',
      inStock:true,scrapedAt:observedAt.toISOString(),
    }]);
    if (url.includes('memo23')) return Response.json([]);
    assert.match(url,/sleepmodesystems/);
    assert.deepEqual(payload.products,[productUrl]);
    assert.equal(new URL(url).searchParams.get('maxTotalChargeUsd'),'0.0025');
    const low = payload.stars[0] === 1;
    const sample = { productId:id,productUrl,rating:low ? 1 : 5,
      text:low ? 'Bardzo słaba jakość wykonania' : 'Dobra cena i szybka dostawa',scrapedAt:observedAt.toISOString() };
    return Response.json([sample,{...sample,productId:'different-product',text:'Inna jakość'},
      {...sample,scrapedAt:'2026-12-28T13:30:00Z',text:'Dłuższa dostawa'}]);
  };
  try {
    const budget = new ReportBudget(.60);
    const { offers } = await collectChannelSources({ selection:{market:'PL',channels:['allegro'],locations:[]},
      market:findAuditMarket('PL'),query:'czajnik elektryczny',terms:['czajnik','elektryczny'],links:[productUrl],
      weekly:false,observedAt,budget,signal:new AbortController().signal });
    assert.deepEqual(offers[0].demand,[]);
    assert.equal(offers[0].contextLabel,'967 osób kupiło ostatnio');
    assert.equal(offers[0].feedback.positive,1);
    assert.equal(offers[0].feedback.negative,1);
    assert.ok(offers[0].feedback.topics.some(topic => topic.topic === 'Quality and performance' && topic.negative === 1));
    assert.ok(offers[0].feedback.topics.some(topic => topic.topic === 'Value and price' && topic.positive === 1));
    assert.equal(budget.reserved,.047);
  } finally {
    global.fetch = original;
    if (apifyKey === undefined) delete process.env.APIFY_API_TOKEN;
    else process.env.APIFY_API_TOKEN = apifyKey;
    if (tavilyKey === undefined) delete process.env.TAVILY_API_KEY;
    else process.env.TAVILY_API_KEY = tavilyKey;
  }
});

test('publisher product fallbacks use exact variants and publisher directories use explicit affiliations', () => {
  const { observePublisherProduct, readBoynerPublisherOffer } = require('../src/lib/structured-product-fallback.ts');
  const { readOfficialRetailDirectory } = require('../src/lib/publisher-retail-directory.ts');
  const time = new Date('2026-12-28T15:00:00Z');
  const url = 'https://brand.com/karadut';
  const row = {type:'Product',url,sku:'K-670',name:'Karadut Özü',price:'313',priceCurrency:'TRY',availability:'InStock',
    ratingValue:'4.91',reviewCount:'116',scrapedAt:time.toISOString()};
  assert.equal(observePublisherProduct(url,row,'K-670',time.getTime()).price,313);
  assert.equal(observePublisherProduct(url,row,'OTHER',time.getTime()),null);
  assert.equal(observePublisherProduct(url,{...row,url:'https://elsewhere.com/karadut'},'K-670',time.getTime()),null);

  const boyner = 'https://www.boyner.com.tr/nike-kosu-ayakkabisi-p-788842?magaza=boyner';
  const boynerProduct = {'@type':'Product',name:'Nike Ayakkabı',url:boyner.split('?')[0],sku:'788842',
    offers:{price:4149,priceCurrency:'TRY',availability:'https://schema.org/InStock',
      priceSpecification:{price:4499,priceCurrency:'TRY',priceType:'https://schema.org/StrikethroughPrice'}},
    aggregateRating:{ratingValue:4.4,reviewCount:142}};
  const page = {url:boyner,final_url:boyner,status:'success',response_status:200,outputs:{json_ld:[{'@graph':[boynerProduct]}]}};
  assert.deepEqual(readBoynerPublisherOffer(boyner,page).promotions,['Published list price: 4499 TRY']);
  assert.equal(readBoynerPublisherOffer(boyner.replace('boyner&','another&'),{...page,final_url:boyner.replace('magaza=boyner','magaza=another')}),null);

  const publisher = {name:'Example',website:'https://www.brand.com'};
  const directory = {url:'https://www.brand.com/bayilerimiz',markdown:`# Yetkili Satış Noktalarımız
### İstanbul Distribution
Sanayi Mah. Ankara Cad. No:4 İstanbul
### Regional Distribution
Yenikent Mah. Bozkurt Cad. No:14 Ankara`};
  const places = readOfficialRetailDirectory(directory,publisher,['dealer','franchise'],['İstanbul'],time);
  assert.equal(places.length,1);
  assert.equal(places[0].sourceChannel,'dealer');
  assert.equal(places[0].relationshipVerified,true);
  assert.equal(readOfficialRetailDirectory({...directory,url:'https://directory.com/bayilerimiz'},publisher,['dealer'],['İstanbul'],time).length,0);
  const stores = {url:'https://www.brand.com/magazalarimiz',markdown:`Mağazalarımız – Example [Skip to content](https://www.brand.com/magazalarimiz/#main)
#### Gayrettepe
Yıldız Posta Caddesi No:46/B Gayrettepe / İstanbul
#### Çankaya
Kocatepe Mah. Ankara Cad. No:10 Ankara`};
  assert.deepEqual(readOfficialRetailDirectory(stores,publisher,['physical-store','franchise'],['İstanbul'],time)
    .map(location => [location.name, location.sourceChannel]),[['Gayrettepe','physical-store']]);
  const stockists = {url:'https://www.brand.com/stockists',markdown:`# Stockists
# Shop North
400 Wardour Street, London, W1A 1AB
# Shop South
34 High Street, Norwich, NR1 1AB
## Become a stockist
### Example application office
1 London Road, London, W1A 1AB`};
  assert.deepEqual(readOfficialRetailDirectory(stockists,publisher,['retail-partner','physical-store'],['London'],time)
    .map(location => [location.name, location.sourceChannel]),[['Shop North','retail-partner']]);
  const franchise = {url:'https://locations.brand.com/tx/conroe/3915-w-davis-st/notary',markdown:'## Conroe Market',html:`
<div class="address-line"><span> 3915 W Davis St</span></div><div class="address-line">Ste 130</div>
<div class="address-line"><span>Conroe</span><span>,</span> TX 77304</div>
<p>Retail locations are independently owned and operated by franchisees.</p>`};
  assert.deepEqual(readOfficialRetailDirectory(franchise,publisher,['franchise','physical-store'],['Conroe'],time)
    .map(location => [location.location,location.sourceChannel]),[['3915 W Davis St, Ste 130, Conroe, TX 77304','franchise']]);
  assert.deepEqual(readOfficialRetailDirectory(franchise,publisher,['franchise'],['Dallas'],time),[]);
  assert.deepEqual(readOfficialRetailDirectory({...franchise,html:franchise.html.split('<p>')[0]},publisher,['franchise'],['Conroe'],time),[]);
  assert.equal(readOfficialRetailDirectory({...franchise,html:'<script>' + ' '.repeat(250000) + '</script>' + franchise.html},
    publisher,['franchise'],['Conroe'],time).length,1);
  const mixedOwnership = {...franchise,html:franchise.html.replace('franchisees.', 'franchisees, although some may be company-owned.')};
  assert.deepEqual(readOfficialRetailDirectory(mixedOwnership,publisher,['franchise'],['Conroe'],time),[]);
  assert.equal(readOfficialRetailDirectory({...mixedOwnership,html:mixedOwnership.html +
    '<p>This location is independently owned and operated by an independent franchisee.</p>'},
    publisher,['franchise'],['Conroe'],time).length,1);
});

test('weekly directory refresh reads current official addresses without a search key and rejects other sites', async () => {
  const { lookupPublisherDirectory } = require('../src/lib/publisher-retail-directory.ts');
  const { ReportBudget } = require('../src/lib/report-budget.ts');
  const oldActor = process.env.APIFY_API_TOKEN;
  const oldSearch = process.env.TAVILY_API_KEY;
  const originalFetch = global.fetch;
  process.env.APIFY_API_TOKEN = 'fixture';
  delete process.env.TAVILY_API_KEY;
  const publisher = {name:'Example',website:'https://www.brand.com'};
  const link = 'https://www.brand.com/bayilerimiz';
  const time = new Date('2026-12-29T11:00:00Z');
  const seen = [];
  global.fetch = async (url,init) => {
    assert.ok(new URL(url).pathname.includes('apify~rag-web-browser'));
    assert.equal(new URL(url).searchParams.get('maxTotalChargeUsd'),'0.005');
    const {query} = JSON.parse(init.body);
    seen.push(query);
    return Response.json([{metadata:{url:query},crawl:{httpStatusCode:200},
      markdown:'# Yetkili Satış Noktalarımız\n### Yeni Bayi\nSanayi Mah. Meşe Cad. No:7 İstanbul'}]);
  };
  try {
    const budget = new ReportBudget(.03);
    const prior = [link,link + '/','https://other.com/bayilerimiz','https://www.brand.com:8443/bayilerimiz'];
    const result = await lookupPublisherDirectory(publisher,['dealer'],['İstanbul'],time,budget,new AbortController().signal,true,prior);
    assert.deepEqual(seen,[link]);
    assert.equal(budget.reserved,.005);
    assert.equal(result.places.length,1);
    assert.equal(result.places[0].observedAt,time.toISOString());
    assert.equal(result.places[0].relationshipVerified,true);
    assert.equal(result.attempts[0].status,'verified');

    seen.length = 0;
    const fetchDirectory = global.fetch;
    const home = new URL(publisher.website).href;
    global.fetch = async (url,init) => {
      const {query} = JSON.parse(init.body);
      if (query !== home) return fetchDirectory(url,init);
      seen.push(query);
      return Response.json([{metadata:{url:query},crawl:{httpStatusCode:200},markdown:
        `[Yetkili satıcılar](${link}) [Başka şirket](https://other.com/bayilerimiz)`}]);
    };
    const firstBudget = new ReportBudget(.03);
    const first = await lookupPublisherDirectory(publisher,['dealer'],['İstanbul'],time,firstBudget,
      new AbortController().signal,true);
    assert.deepEqual(seen,[home,link]);
    assert.equal(firstBudget.reserved,.01);
    assert.equal(first.places[0].relationshipVerified,true);

    global.fetch = async () => Response.json([{metadata:{url:'https://www.brand.com/magazalarimiz'},crawl:{httpStatusCode:200},
      markdown:'# Yetkili Satış Noktalarımız\n### Yanlış Adres\nSanayi Mah. Meşe Cad. No:7 İstanbul'}]);
    const redirected = await lookupPublisherDirectory({...publisher,website:link},['dealer'],['İstanbul'],time,
      new ReportBudget(.03),new AbortController().signal,true);
    assert.deepEqual(redirected.places,[]);
    assert.equal(redirected.attempts[0].status,'request-failed');
  } finally {
    global.fetch = originalFetch;
    if (oldActor === undefined) delete process.env.APIFY_API_TOKEN;
    else process.env.APIFY_API_TOKEN = oldActor;
    if (oldSearch === undefined) delete process.env.TAVILY_API_KEY;
    else process.env.TAVILY_API_KEY = oldSearch;
  }
});
