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
    name:'Linen cover',url:listing,price:24.5,currency:'GBP',availability:'in stock',rating:4.7,reviewCount:42,themes:['Packaging'],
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

function withMocks(relative, mocks) {
  const Module = require('node:module');
  const filename = require('node:path').resolve(__dirname, relative);
  const mod = new Module(filename, module);
  mod.filename = filename;
  mod.paths = module.paths;
  const requireOriginal = mod.require.bind(mod);
  mod.require = key => Object.hasOwn(mocks,key) ? mocks[key] : requireOriginal(key);
  require.extensions['.ts'](mod,filename);
  return mod.exports;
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
  const sample = readWeeklyProduct(html(),new URL(listing));
  let calls = 0;
  global.fetch = async (url, options) => {
    assert.equal(url,'https://api.tavily.com/search');
    const input = JSON.parse(options.body);
    assert.equal(input.search_depth,'basic');
    assert.equal(input.auto_parameters,false);
    assert.equal(input.include_raw_content,false);
    assert.equal(input.country,'united kingdom');
    calls++;
    return Response.json({ results: [{url:'https://rival.example.test/linen'}] });
  };
  const { refreshWeeklyReports } = withMocks('../src/lib/weekly-competition-server.ts', {
    './weekly-product-source': { observeWeeklyProduct: async url => ({...sample,url,name:url === listing ? 'Linen cover' : 'Competitor linen cover'}) },
  });
  const job={brand_id:'brand',product_url:listing,week_start:'2026-12-28',claim_id:'confirmed',brand_name:'Example',market:'GB',
    categories:['Linen'],product:{name:'Linen cover',sku:'LC-1'},previous_report:null};
  const reports=[];
  const admin={rpc:async (name,args)=>{
    if (name==='compete_weekly_claim') return {data:[job,{...job,claim_id:'stopped'}]};
    if (name==='compete_weekly_run_allowed') return {data:args.p_claim==='confirmed'};
    assert.equal(name,'compete_weekly_finish');
    reports.push(args.p_report);
    return {data:args.p_report ? 'ready' : 'failed'};
  }};
  assert.deepEqual(await refreshWeeklyReports(admin),{attempted:2,ready:1,incomplete:1,persistErrors:0});
  assert.equal(calls,1);
  assert.equal(reports.find(Boolean).competitors.length,1);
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
  const own = readWeeklyProduct(html(), new URL(listing));
  const known = ['https://rival.example.test/a', 'https://rival.example.test/b'];
  const checked = [];
  let searchCalls = 0;
  global.fetch = async () => {
    searchCalls++;
    return Response.json({results: ['c', 'd', 'e', 'b'].map(id => ({url: 'https://rival.example.test/' + id}))});
  };
  const { collectWeeklyReport } = withMocks('../src/lib/weekly-competition-server.ts', {
    './weekly-product-source': { observeWeeklyProduct: async url => {
      checked.push(url);
      return { ...own, url, name: url === listing ? 'Example Linen Cover' : 'Rival linen cover' };
    } },
  });
  const previous = buildWeeklyReport('GB', own, known.map(url => ({ ...own, url })));
  const report = await collectWeeklyReport({ product_url: listing, brand_name: 'Example', market: 'GB',
    categories: ['Linen'], product: { sku: 'LC-1' }, previous_report: previous });
  assert.equal(searchCalls, 1);
  assert.equal(checked.length, 5);
  assert.deepEqual(checked.slice(1, 3), known);
  assert.deepEqual(report.competitors.slice(0, 2).map(item => item.url), known);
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
  const admin = {
    from: table => {
      assert.equal(table, 'compete_weekly_settings');
      return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { tracked: tracksProduct ? [listing] : [] } }) }) }) };
    },
    rpc: async (name, args) => {
      if (name === 'compete_weekly_pro') return { data: true };
      if (name === 'compete_on_demand_request') {
        assert.deepEqual(args, { p_user_id: own, p_brand_id: brand, p_url: listing, p_sku: item.product.sku, p_request_id: requestId });
        return { data: { state: status, job: { product_url: listing } } };
      }
      assert.equal(name, 'compete_on_demand_finish');
      assert.equal(args.p_report, report);
      assert.equal(args.p_request_id, requestId);
      return { data: report ? 'ready' : 'failed' };
    },
  };
  class AccessError extends Error {
    constructor(message, status, code) { super(message); this.status = status; this.code = code; }
  }
  const { POST } = withMocks('../src/app/api/product-reports/route.ts', {
    '@/src/lib/brand-workspace': require('../src/lib/brand-workspace.ts'),
    '@/src/lib/server-access': {
      authenticatedClient: async () => ({ user: { id: own, email_confirmed_at: 'confirmed', email: 'owner@example.test' } }),
      adminClient: () => admin, AccessError,
    },
    '@/src/lib/brand-workspace-server': { ownedBrand: async () => ({ details: { products } }) },
    '@/src/lib/checkout-authorization': require('../src/lib/checkout-authorization.ts'),
    '@/src/lib/product-hub': require('../src/lib/product-hub.ts'),
    '@/src/lib/payment-policy': require('../src/lib/payment-policy.ts'),
    '@/src/lib/input-validation': require('../src/lib/input-validation.ts'),
    '@/src/lib/paddle-subscription': { paddleClient: () => ({ prices: { get: async priceId => {
      assert.equal(priceId, CREDIT_PRICE_ID);
      return { id: priceId, status: 'active', billingCycle: null, unitPrice: { amount: priceAmount, currencyCode: 'USD' } };
    } } }) },
    '@/src/lib/weekly-competition-server': { collectWeeklyReport: async job => {
      assert.equal(job.product_url, listing);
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
  report = { product: { name: 'Linen' } };
  assert.equal((await post('run')).status, 200);
  assert.equal(calls, 2);

  const checkout = await post('checkout');
  assert.equal(checkout.status, 200);
  const config = await checkout.json();
  assert.equal(config.priceId, CREDIT_PRICE_ID);
  assert.ok(verifiesCheckout(config.customData, 'credit', new Date().toISOString(), 'test-report-checkout'));
  priceAmount = '191';
  assert.equal((await post('checkout')).status, 503);
});
