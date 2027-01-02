/* eslint-disable @typescript-eslint/no-require-imports -- CommonJS test harness loads TS sources without a new runtime dependency. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const Module = require('node:module');
const path = require('node:path');
require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, filename);
const data = require('../src/lib/arena-data.ts');
const { validateArenaInput, publicUrl } = require('../src/lib/input-validation.ts');
const auditMarketOptions = require('../src/lib/audit-markets.ts');
const access = require('../src/lib/server-access.ts');
const date = '2026-10-26T12:00:00Z';

for (const [value, expected] of [['1.299,90 TL',1299.9],['$1,299.90',1299.9],['1,299',1299],['4,5',4.5],['Not verified',null],['1K+',null],['10–20',null],['4.5 out of 5',null],['2 for 100 TL',null]]) {
  test(`numeric parsing: ${value}`, () => assert.equal(data.parseNumeric(value), expected));
}
test('product identity survives title slug and tracking changes', () => {
  assert.equal(data.canonicalUrl('https://www.trendyol.com/a/old-name-p-123?utm_source=x'),data.canonicalUrl('https://trendyol.com/b/new-name-p-123'));
  assert.equal(data.canonicalUrl('https://www.amazon.com/name/dp/B09X7MPX8L?ref=ad'),data.canonicalUrl('https://amazon.com/dp/B09X7MPX8L'));
  assert.equal(data.canonicalUrl('https://www.walmart.com/ip/liquid-soap/17465215134?utm_source=x'),data.canonicalUrl('https://walmart.com/ip/17465215134'));
  assert.notEqual(data.canonicalUrl('https://walmart.com/ip/17465215134'),data.canonicalUrl('https://walmart.com/ip/908709285'));
  assert.notEqual(data.canonicalUrl('https://shop.com/p?variant=red'),data.canonicalUrl('https://shop.com/p?variant=blue'));
});
test('Trendyol nested fields and separate reviews are normalized', () => {
  const url='https://www.trendyol.com/test/item-p-123';
  const rows=[{type:'product',id:'123',url,title:'Product',pricing:{current_price:899,currency:'TRY'},metrics:{rating:{average_rating:4.4,comment_count:1286,total_count:2000}}},...Array.from({length:50},(_,i)=>({type:'review',id:String(i),url,comment:`Review ${i}`,parent_product:{url}})),{type:'review',url:'https://trendyol.com/other-p-222',comment:'Other product'}];
  const [p]=data.normalizeMarketplaceDataset(rows,date);
  assert.equal(p.price_amount,899);assert.equal(p.total_reviews,1286);assert.equal(p.average_rating,4.4);
  assert.equal(p.analyzed_reviews_count,50);assert.equal(p.recent_10_reviews.length,10);
  assert.ok(!p.recent_10_reviews.includes('Other product'));
});
test('Amazon structured price and totals are normalized', () => {
  const p=data.normalizeMarketplaceItem({url:'https://amazon.com/dp/B09X7MPX8L',price:{value:145.5,currency:'$'},stars:4.8,reviewsCount:36704},date);
  assert.equal(p.price_amount,145.5);assert.equal(p.currency,'USD');assert.equal(p.total_reviews,36704);
});
test('source error rows cannot become successful observations', () => assert.equal(data.normalizeMarketplaceItem({url:'https://amazon.com/dp/B09X7MPX8L',error:'product_not_found'},date),null));
test('unknown metrics remain unknown rather than zero', () => {
  const p=data.normalizeMarketplaceItem({url:'https://shop.com/p',title:'Product'},date);
  assert.equal(p.price_amount,null);assert.equal(p.total_reviews,null);assert.equal(p.average_rating,null);
});
test('absolute, percent, review and rating changes are computed from measurements', () => {
  const old={...data.emptyObservation('https://shop.com/p','p'),data_status:'observed',observed_at:date,price_amount:999,currency:'TRY',total_reviews:1240,average_rating:4.3};
  const current={...old,price_amount:899,total_reviews:1286,average_rating:4.4};
  const result=data.compareObservation(current,old);
  assert.equal(result.delta.price.change,-100);assert.equal(result.delta.price.percent,-10.01);assert.equal(result.delta.reviews.change,46);assert.equal(result.delta.rating.change,0.1);
});
test('zero baseline, different currency and legacy AI values are not fabricated comparisons', () => {
  assert.equal(data.metricDelta(0,10).percent,null);
  const old={...data.emptyObservation('https://shop.com/p','p'),data_status:'observed',observed_at:date,price_amount:10,currency:'USD'};
  assert.equal(data.compareObservation({...old,currency:'TRY'},old).delta.price,null);
  assert.equal(data.compareObservation(old,{current_price:'100 TL'}).delta.price,null);
});
test('invalid private URLs, malformed arrays and too many rivals are rejected', () => {
  for(const url of ['http://127.0.0.1','http://localhost','https://user:pass@shop.com','http://169.254.169.254/latest','http://[::1]'])assert.equal(publicUrl(url),null);
  assert.throws(()=>validateArenaInput({platform:'website',productLink:'https://shop.com',category:'x',competitorBrands:'invalid'}));
  assert.throws(()=>validateArenaInput({platform:'website',productLink:'https://shop.com',category:'x',competitorProducts:Array(6).fill('https://shop.com')}));
});

function mockDB(credits=1, extras={}) {
  const profile={credits,is_trial:false,trial_ends_at:null,paddle_status:'active',...extras};
  let product={id:'12345678-1234-1234-1234-123456789abc',user_id:'owner',product_link:'https://trendyol.com/test-p-123',platform:'trendyol',category:'test',competitor_brands:[],competitor_products:[],updated_at:date,latest_data:{my_product:{name:'old'}},historical_data:[]};
  return {profile,get product(){return product},from(table){
    let changes=null;const filters=[];
    const builder={select(){return builder},eq(k,v){filters.push([k,v]);return builder},is(k,v){filters.push([k,v]);return builder},update(v){changes=v;return builder},
      async single(){const row=table==='profiles'?profile:product; const matches=filters.every(([k,v])=>k==='id'&&table==='profiles'?true:row?.[k]===v);return {data:matches?{...row}:null,error:matches?null:{message:'not found'}}},
      async maybeSingle(){const row=table==='profiles'?profile:product;const matches=filters.every(([k,v])=>k==='id'&&table==='profiles'?true:row?.[k]===v);if(!matches)return {data:null,error:null};if(table==='profiles')Object.assign(profile,changes);else product={...product,...changes};return {data:{...(table==='profiles'?profile:product)},error:null}}};return builder;
  }};
}
test('concurrent requests cannot spend the same last credit',async()=>{
  const db=mockDB(1);const outcomes=await Promise.allSettled(Array.from({length:10},()=>access.changeCredit(db,'owner',-1,true)));
  assert.equal(outcomes.filter(v=>v.status==='fulfilled').length,1);assert.equal(db.profile.credits,0);
});
test('failed scans refund once; successful scans consume one credit',async()=>{
  const db=mockDB(2);await assert.rejects(access.withCredit(db,'owner',true,async()=>{throw Error('provider failed')}));assert.equal(db.profile.credits,2);
  assert.equal(await access.withCredit(db,'owner',true,async()=>42),42);assert.equal(db.profile.credits,1);
});
test('expired trials, unpaid Arena and exhausted balances fail before work',async()=>{
  for(const [extras,code] of [[{is_trial:true,trial_ends_at:'2020-01-01'},'TRIAL_EXPIRED'],[{paddle_status:null},'SUBSCRIPTION_REQUIRED'],[{credits:0},'CREDITS_EXHAUSTED']]){
    const db=mockDB(1,extras);let ran=false;await assert.rejects(access.withCredit(db,'owner',true,async()=>{ran=true}),e=>e.code===code);assert.equal(ran,false);
  }
});
function loadRoute(overrides, relative = '../src/app/api/arena/update/route.ts') {
  const filename=path.resolve(__dirname,relative);
  const mod=new Module(filename,module);mod.filename=filename;mod.paths=module.paths;
  const original=mod.require.bind(mod);
  mod.require=id=>id in overrides ? overrides[id] : original(id.startsWith('@/') ? path.resolve(__dirname, '..', id.slice(2)) : id);
  mod._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,filename);
  return mod.exports;
}
test('update API authenticates and rejects cross-account product access before collection',async()=>{
  const db=mockDB(3);let ran=false;
  const route=loadRoute({'@/src/lib/services/arenaEngine':{runArenaEngine:async()=>{ran=true}},'@/src/lib/server-access':{...access,adminClient:()=>db,authenticatedClient:async()=>({client:db,user:{id:'stranger'}})}});
  const response=await route.POST(new Request('http://localhost/api/arena/update',{method:'POST',body:JSON.stringify({productId:db.product.id})}));
  assert.equal(response.status,404);assert.equal(ran,false);assert.equal(db.profile.credits,3);
});
test('update API persists a new snapshot and preserves history without a full reload',async()=>{
  const db=mockDB(3);const snapshot={observed_at:'2026-10-26T13:00:00Z',my_product:{name:'new'}};
  const route=loadRoute({'@/src/lib/services/arenaEngine':{runArenaEngine:async()=>snapshot},'@/src/lib/server-access':{...access,adminClient:()=>db,authenticatedClient:async()=>({client:db,user:{id:'owner'}})}});
  const response=await route.POST(new Request('http://localhost/api/arena/update',{method:'POST',body:JSON.stringify({productId:db.product.id})}));
  assert.equal(response.status,200);assert.equal(db.product.latest_data.my_product.name,'new');assert.equal(db.product.historical_data.length,1);assert.equal(db.profile.credits,2);
});
test('collection failure preserves previous snapshot and refunds the credit',async()=>{
  const db=mockDB(3);
  const route=loadRoute({'@/src/lib/services/arenaEngine':{runArenaEngine:async()=>{throw Error('No current data')}},'@/src/lib/server-access':{...access,adminClient:()=>db,authenticatedClient:async()=>({client:db,user:{id:'owner'}})}});
  const response=await route.POST(new Request('http://localhost/api/arena/update',{method:'POST',body:JSON.stringify({productId:db.product.id})}));
  assert.equal(response.status,502);assert.equal(db.product.latest_data.my_product.name,'old');assert.equal(db.product.historical_data.length,0);assert.equal(db.profile.credits,3);
});

test('Arena refresh replaces old metrics with the direct product observation', async () => {
  const url = 'https://amazon.com/dp/B09X7MPX8L';
  const generated = {
    my_product: { name: 'Model reply', current_price: '9999 TRY', new_reviews_count: 900 },
    competitor_products: [], competitor_brands: [], market_intelligence: { top_3_keywords: [] },
  };
  const { runArenaEngine } = loadRoute({
    '@google/generative-ai': {
      GoogleGenerativeAI: class {
        getGenerativeModel() {
          return { generateContent: async () => ({ response: { text: () => JSON.stringify(generated) } }) };
        }
      },
    },
  }, '../src/lib/services/arenaEngine.ts');
  const previous = {
    my_product: { ...data.emptyObservation(url, 'Test'), data_status: 'observed', observed_at: date,
      price_amount: 999, currency: 'TRY', total_reviews: 30, average_rating: 4.2 },
  };
  const originalFetch = global.fetch;
  global.fetch = async source => String(source).includes('apify.com')
    ? Response.json([{ type: 'product', url, title: 'Current product', pricing: { current_price: 899, currency: 'TRY' }, metrics: { rating: { comment_count: 35, average_rating: 4.4 } } }])
    : Response.json({ results: [] });
  try {
    const updated = await runArenaEngine(url, 'amazon', 'Test', [], [], previous);
    assert.equal(updated.my_product.name, 'Current product');
    assert.equal(updated.my_product.current_price, '899 TRY');
    assert.equal(updated.my_product.new_reviews_count, 5);
    assert.equal(updated.my_product.delta.price.change, -100);
    assert.equal(updated.my_product.delta.rating.change, 0.2);
    await assert.rejects(runArenaEngine('https://amazon.com/dp/B00TEST456', 'amazon', 'Test', [], [], updated), /No current marketplace data/);
  } finally {
    global.fetch = originalFetch;
  }
});
const { paymentEntitlement, CREDIT_PRICE_ID, SUBSCRIPTION_PRICE_ID } = require('../src/lib/payment-policy.ts');

test('Arena joins each competitor commentary to its listing when the model reorders its answer', async () => {
  const target = 'https://amazon.com/dp/B00TEST100';
  const first = 'https://amazon.com/dp/B00TEST101';
  const second = 'https://amazon.com/dp/B00TEST102';
  const generated = {
    my_product: { name: 'Target' },
    competitor_products: [
      { source_url: second, sentiment_shift: 'Second product comment' },
      { source_url: first + '?utm_source=fixture', sentiment_shift: 'First product comment' },
      { sentiment_shift: 'Unmatched comment' },
    ],
    competitor_brands: [],
    market_intelligence: {},
  };
  const { runArenaEngine } = loadRoute({
    '@google/generative-ai': { GoogleGenerativeAI: class {
      getGenerativeModel() {
        return { generateContent: async () => ({ response: { text: () => JSON.stringify(generated) } }) };
      }
    } },
  }, '../src/lib/services/arenaEngine.ts');
  const originalFetch = global.fetch;
  global.fetch = async url => String(url).includes('apify.com')
    ? Response.json([target, first, second].map((link, index) => ({ url: link, price: 100 + index })))
    : Response.json({ results: [] });
  try {
    const report = await runArenaEngine(target, 'amazon', 'test', [], [first, second]);
    assert.deepEqual(report.competitor_products.map(row => [row.price_amount, row.sentiment_shift]), [
      [101, 'First product comment'],
      [102, 'Second product comment'],
    ]);
  } finally {
    global.fetch = originalFetch;
  }
});

test('Amazon audit stays in the target country and refunds an audit with no comparable products', async () => {
  let reportCalls = 0;
  const generated = { topSellers: [], deepSentiment: {}, marketEconomics: {}, strategicGaps: {} };
  const engine = loadRoute({
    '@google/generative-ai': { GoogleGenerativeAI: class {
      getGenerativeModel() {
        return { generateContent: async prompt => {
          if (prompt.includes('RAW DATA SOURCES')) reportCalls++;
          return { response: { text: () => JSON.stringify(prompt.includes('RAW DATA SOURCES') ? generated : { searchQuery: 'headphones' }) } };
        } };
      }
    } },
  }, '../src/lib/services/auditService.ts');
  const db = mockDB(2);
  const route = loadRoute({
    '@/src/lib/services/auditService': engine,
    '@/src/lib/audit-markets': auditMarketOptions,
    '@/src/lib/server-access': { ...access, adminClient: () => db, authenticatedClient: async () => ({ user: { id: 'owner' } }) },
  }, '../src/app/api/audit/route.ts');
  const originalFetch = global.fetch;
  let sourcesAvailable = false;
  const searches = [];
  const audit = () => route.POST(new Request('http://localhost/api/audit', {
    method: 'POST', body: JSON.stringify({ url: 'https://www.amazon.com/dp/B00TEST123', platform: 'Amazon', type: 'product' }),
  }));
  global.fetch = async (url, opts) => {
    if (String(url).includes('apify.com')) searches.push(JSON.parse(opts.body).categoryUrls[1].url);
    return sourcesAvailable && String(url).includes('tavily.com')
      ? Response.json({ results: [{ url: 'https://www.amazon.com/dp/B00TEST456', content: 'Comparable headphones.' }] })
      : Response.json({ error: 'Provider unavailable' }, { status: 503 });
  };
  try {
    assert.equal((await audit()).status, 502);
    assert.equal(reportCalls, 0);
    assert.equal(db.profile.credits, 2);
    sourcesAvailable = true;
    assert.equal((await audit()).status, 502);
    assert.equal(reportCalls, 1);
    assert.equal(db.profile.credits, 2);
    assert.deepEqual(searches.map(url => new URL(url).hostname), ['www.amazon.com', 'www.amazon.com']);
  } finally {
    global.fetch = originalFetch;
  }
});

test('one-time audit choices reflect the country and reject an incompatible channel or link before charging', async () => {
  const { auditChannels, findAuditMarket } = auditMarketOptions;
  assert.equal(findAuditMarket('Turkey').code, 'TR');
  assert.equal(findAuditMarket('Birleşik Krallık').code, 'GB');
  assert.equal(findAuditMarket('Europe'), undefined);
  assert.deepEqual(auditChannels(findAuditMarket('TR')).map(channel => channel.label),
    ['Trendyol', 'amazon.com.tr', 'n11', 'My Website', 'Physical Store']);
  assert.deepEqual(auditChannels(findAuditMarket('US')).map(channel => channel.label),
    ['amazon.com', 'My Website', 'Physical Store']);
  assert.equal(auditChannels(findAuditMarket('DE'))[0].label, 'amazon.de');

  const db = mockDB(2);
  let ran = false;
  const route = loadRoute({
    '@/src/lib/services/auditService': { runAuditEngine: async () => { ran = true; }, AuditSourceError: class extends Error {} },
    '@/src/lib/audit-markets': auditMarketOptions,
    '@/src/lib/server-access': { ...access, adminClient: () => db, authenticatedClient: async () => ({ user: { id: 'owner' } }) },
  }, '../src/app/api/audit/route.ts');
  const audit = body => route.POST(new Request('http://localhost/api/audit', {
    method: 'POST', body: JSON.stringify({ url: 'https://www.amazon.com/dp/B00TEST123', type: 'product', ...body }),
  }));
  for (const fixture of [
    { market: 'DE', platform: 'Amazon', error: /amazon\.de/ },
    { market: 'US', platform: 'Trendyol', error: /United States/ },
    { market: 'US', platform: 'N11', error: /United States/ },
    { market: 'Europe', platform: 'Amazon', error: /target market/ },
  ]) {
    const response = await audit({ market: fixture.market, platform: fixture.platform });
    assert.equal(response.status, 400);
    assert.match((await response.json()).error, fixture.error);
  }
  assert.equal(ran, false);
  assert.equal(db.profile.credits, 2);
});

test('audit engine searches and tags the chosen market for ideas, website and physical retail', async () => {
  const report = { topSellers: [{ brand_product: 'Example Headphones' }], deepSentiment: {}, marketEconomics: {}, strategicGaps: {} };
  const prompts = [];
  const engine = loadRoute({
    '@google/generative-ai': { GoogleGenerativeAI: class {
      getGenerativeModel() {
        return { generateContent: async prompt => {
          prompts.push(prompt);
          return { response: { text: () => JSON.stringify(prompt.includes('RAW DATA SOURCES') ? report : { searchQuery: 'headphones' }) } };
        } };
      }
    } },
  }, '../src/lib/services/auditService.ts');
  const db = mockDB(5);
  const route = loadRoute({
    '@/src/lib/services/auditService': engine,
    '@/src/lib/audit-markets': auditMarketOptions,
    '@/src/lib/server-access': { ...access, adminClient: () => db, authenticatedClient: async () => ({ user: { id: 'owner' } }) },
  }, '../src/app/api/audit/route.ts');
  const originalFetch = global.fetch;
  const requests = [];
  global.fetch = async (url, options) => {
    requests.push([String(url), JSON.parse(options.body)]);
    return String(url).includes('apify.com')
      ? Response.json([
        { url: 'https://amazon.de/dp/B00TESTDE1', title: 'German listing', price: 89 },
        { url: 'https://amazon.com/dp/B00TESTUS1', title: 'Foreign listing', price: 99 },
      ])
      : Response.json({ results: [
        { url: 'https://retailer.example/earphones', content: 'Local competitor headphones.' },
        { url: 'https://amazon.com/dp/B00TESTUS1', content: 'Foreign offer.' },
      ] });
  };
  try {
    for (const fixture of [
      { market: 'DE', platform: 'Amazon', type: 'idea', url: 'Wireless headphones', country: 'germany', label: 'Germany' },
      { market: 'GB', platform: 'My Website', type: 'product', url: 'https://retailer.example/headphones', country: 'united kingdom', label: 'United Kingdom' },
      { market: 'US', platform: 'Physical Store', type: 'product', url: 'Electronics store in New York', country: 'united states', label: 'United States' },
      { market: 'TR', platform: 'N11', type: 'idea', url: 'Wireless headphones', country: 'turkey', label: 'Türkiye' },
    ]) {
      const response = await route.POST(new Request('http://localhost/api/audit', { method: 'POST', body: JSON.stringify(fixture) }));
      assert.equal(response.status, 200);
      assert.equal((await response.json()).market_code, fixture.market);
      const search = requests.filter(([url]) => url.includes('tavily.com')).at(-1)[1];
      assert.equal(search.country, fixture.country);
      assert.ok(search.query.includes(fixture.label));
      assert.ok(prompts.at(-1).includes(`${fixture.market})`));
    }
    const [[, apifyRequest]] = requests.filter(([url]) => url.includes('apify.com'));
    assert.deepEqual(apifyRequest.categoryUrls, [{ url: 'https://www.amazon.de/s?k=headphones' }]);
    const germanReportPrompt = prompts.find(prompt => prompt.includes('RAW DATA SOURCES') && prompt.includes('Germany (DE)'));
    assert.match(germanReportPrompt, /German listing/);
    assert.doesNotMatch(germanReportPrompt, /Foreign listing|Foreign offer/);
    assert.equal(db.profile.credits, 1);
  } finally {
    global.fetch = originalFetch;
  }
});

test('payment credits come from signed price items, not client plan labels', () => {
  assert.deepEqual(paymentEntitlement([{price:{id:CREDIT_PRICE_ID},quantity:2}]),{credits:2,plan:'credit'});
  assert.deepEqual(paymentEntitlement([{price:{id:SUBSCRIPTION_PRICE_ID},quantity:1}]),{credits:5,plan:'subscription'});
  assert.throws(()=>paymentEntitlement([{price:{id:'unrelated-price'},quantity:1}]));
  assert.throws(()=>paymentEntitlement([{price:null,quantity:1}]));
  assert.throws(()=>paymentEntitlement([{price:{id:CREDIT_PRICE_ID},quantity:0}]));
});

test('deployed preview stays read-only for any configured database', () => {
  const {previewIsReadOnly}=require('../src/lib/preview-safety.ts');
  const oldEnv=process.env.VERCEL_ENV, oldUrl=process.env.NEXT_PUBLIC_SUPABASE_URL;
  try {
    process.env.VERCEL_ENV='preview';process.env.NEXT_PUBLIC_SUPABASE_URL='https://yfighbxyrofdymnlizjf.supabase.co';assert.equal(previewIsReadOnly(),true);
    process.env.VERCEL_ENV='production';assert.equal(previewIsReadOnly(),false);
    process.env.VERCEL_ENV='preview';process.env.NEXT_PUBLIC_SUPABASE_URL='https://isolated-test-project.supabase.co';assert.equal(previewIsReadOnly(),true);
  } finally { if(oldEnv===undefined)delete process.env.VERCEL_ENV;else process.env.VERCEL_ENV=oldEnv;if(oldUrl===undefined)delete process.env.NEXT_PUBLIC_SUPABASE_URL;else process.env.NEXT_PUBLIC_SUPABASE_URL=oldUrl; }
});

test('old source snapshots cannot be labeled as new observations', () => {
 const p=data.normalizeMarketplaceItem({url:'https://trendyol.com/p-p-123',pricing:{current_price:899},source_context:{scraped_time:'2026-10-01T12:00:00Z'}},date);
 assert.equal(p.data_status,'stale');assert.equal(p.observed_at,'2026-10-01T12:00:00Z');
});


test('existing subscribers with a legacy trial flag retain paid audit and Arena access', () => {
  const { checkEntitlement } = require('../src/lib/server-access.ts');
  const legacy = { credits: 5, is_trial: true, trial_ends_at: '2026-10-01', paddle_status: 'active', paddle_subscription_id: 'sub_legacy' };
  assert.doesNotThrow(() => checkEntitlement(legacy, true, Date.parse('2026-12-18')));
});

test('Arena and Quick Audit use verified Trendyol rows from the same capped collector as product reports', async t => {
  const previousApify = process.env.APIFY_API_TOKEN;
  const realFetch = global.fetch;
  process.env.APIFY_API_TOKEN = 'test-token';
  t.after(() => {
    global.fetch = realFetch;
    if (previousApify === undefined) delete process.env.APIFY_API_TOKEN;
    else process.env.APIFY_API_TOKEN = previousApify;
  });
  const category = 'https://www.trendyol.com/gurme-ve-organik-urunler-x-c103996';
  const brands = ['Pilot Brand', 'First Brand', 'Second Brand', 'Third Brand', 'Fourth Brand', 'Fifth Brand'];
  const productRows = brands.map((brand, index) => ({
    recordType:'product', storefront:'TR', productId:String(index + 200), name:'Karadut Özü 670 Gr',
    url:`https://www.trendyol.com/shop/karadut-ozu-p-${index + 200}`, brand, price:100 + index,
    rating:4.5, ratingCount:20, hasCoupon:false, promotions:[], inStock:true, currency:'TRY',
    categoryName:'Gurme & Organik Ürünler', scrapedAt:new Date().toISOString(), isSponsored:false,
    sourceInput:category, sourceType:'categoryUrl', position:index + 1,
  }));
  const allCalls = [];
  let truncated = false;
  const hepsiburada = 'https://www.hepsiburada.com/first-brand-karadut-ozu-p-HBCV00004QLXSI';
  global.fetch = async (source, options) => {
    const url = new URL(source);
    const input = JSON.parse(options.body);
    if (url.host === 'api.tavily.com') return Response.json({results:[]});
    if (url.pathname.includes('topapi~hepsiburada')) return Response.json([{url:hepsiburada,name:'Karadut Özü 670 Gr',brand:brands[1],
      price:115,currency:'TRY',rating:4.5,reviewCount:20,inStock:true,
      reviews:[{text:'Kargo paketi dökülmüş.',rating:1},{text:'Tadı ve kıvamı güzel.',rating:5}]}]);
    if (url.pathname.includes('scrapewise~hepsiburada')) return Response.json([]);
    assert.equal(url.pathname,'/v2/acts/scrapersdelight~trendyol-scraper/run-sync-get-dataset-items');
    const limit = Number(url.searchParams.get('maxTotalChargeUsd'));
    assert.ok(limit > 0);
    allCalls.push(limit);
    if (input.sort === 'bestSeller') return Response.json(truncated ? productRows.slice(0, 4) : productRows);
    if (!input.reviewsOnly) return Response.json(productRows.slice(0, 1));
    return Response.json(productRows.filter(row => input.productIds.includes(row.productId)).map(row => ({
      productId:row.productId, productUrl:row.url, recordType:'review', storefront:'TR',
      rating:input.reviewRatings ? 1 : 5, comment:input.reviewRatings ? 'Kargo paketi dökülmüş.' : 'Tadı ve kıvamı güzel.',
    })));
  };
  const { runArenaEngine } = require('../src/lib/services/arenaEngine.ts');
  const { runAuditEngine } = require('../src/lib/services/auditService.ts');
  const listing = productRows[0].url;
  const arena = await runArenaEngine(listing,'trendyol','Karadut Özü',[],[]);
  assert.equal(arena.my_product.price_amount,100);
  assert.deepEqual(arena.competitor_products.map(item => item.demand[0].position),[2,3,4,5,6]);
  assert.ok(arena.category_feedback.negative > 0);
  assert.ok(allCalls.splice(0).reduce((sum, amount)=>sum + amount,0) < 0.60);
  const market = auditMarketOptions.findAuditMarket('TR');
  const audit = await runAuditEngine(listing,'product','Trendyol',market);
  assert.deepEqual(audit.topSellers.map(item => item.source_url),arena.competitor_products.map(item => item.source_url));
  assert.ok(audit.topSellers.every(item => item.demand[0].url === category + '?sst=BEST_SELLER'));
  assert.ok(audit.deepSentiment.product_praises.length);
  assert.ok(audit.deepSentiment.product_pain_points.length);
  assert.ok(allCalls.splice(0).reduce((sum, amount)=>sum + amount,0) < 0.60);
  const selection = {market:'TR',channels:['trendyol','hepsiburada'],locations:[]};
  const scoped = await runAuditEngine(listing,'product','My Website',market,'','Turkish',undefined,selection,undefined,'competition');
  assert.equal(scoped.quickAudit.distinctRivals,5);
  assert.deepEqual(scoped.quickAudit.channels.map(channel => channel.channel),selection.channels);
  assert.equal(scoped.quickAudit.channels[1].offers[0].role,'context');
  assert.deepEqual(scoped.quickAudit.comparisons[0].offers.map(entry => entry.offer.price),[101,115]);
  assert.ok(scoped.quickAudit.reservedUsd <= 0.90);
  const choice = {objective:'visibility',priorityChannel:'hepsiburada'};
  const targeted = await runAuditEngine(listing,'product','My Website',market,'','Turkish',undefined,selection,undefined,'competition',choice);
  assert.equal(targeted.quickAudit.distinctRivals,scoped.quickAudit.distinctRivals);
  assert.deepEqual(targeted.quickAudit.channels.map(channel => channel.channel),selection.channels);
  assert.deepEqual(targeted.quickAudit.comparisons[0].offers.map(entry => entry.offer.price),[101,115]);
  assert.ok(targeted.quickAudit.reservedUsd <= 0.90);
  truncated = true;
  await assert.rejects(runAuditEngine(listing,'product','Trendyol',market), /Only 3 of 5/);
  const pricing = await runAuditEngine(listing,'product','My Website',market,'','Turkish',undefined,selection,undefined,'pricing');
  assert.equal(pricing.quickAudit.focus,'pricing');
  assert.ok(pricing.quickAudit.channels[0].offers.some(offer => offer.price === 101));
  const reviews = await runAuditEngine(listing,'product','My Website',market,'','Turkish',undefined,selection,undefined,'reviews');
  assert.equal(reviews.quickAudit.focus,'reviews');
  assert.ok(reviews.quickAudit.channels[0].offers.some(offer => offer.feedback.negative));
});

test('a saved Quick Audit SKU resolves within its brand and calculates a two-channel report for one credit',async()=>{
  const db = mockDB(3);
  const brandId = '12345678-1234-4321-1234-123456789abc';
  const brand = {id:brandId,user_id:'owner',tier:'pro',details:{name:'Zühre Ana',website:'https://shop.example.test',market:'TR',products:[
    {name:'Karadut Özü 670 g',sku:'K-670',url:'https://shop.example.test/karadut'},
  ]}};
  const original = db.from.bind(db);
  db.from = table => {
    if (table !== 'compete_brands') return original(table);
    const filters = [];
    const query = {select:()=>query,eq:(key,value)=>{filters.push([key,value]);return query;},
      maybeSingle:async()=>({data:filters.every(([key,value])=>brand[key]===value) ? brand : null})};
    return query;
  };
  let user = 'owner';
  const route = loadRoute({
    '@/src/lib/services/auditService':{runAuditEngine:async()=>assert.fail('Profitability must not call the research engine'), AuditSourceError:class extends Error {}},
    '@/src/lib/audit-markets':auditMarketOptions,
    '@/src/lib/server-access':{...access,adminClient:()=>db,authenticatedClient:async()=>({user:{id:user}})},
  },'../src/app/api/audit/route.ts');
  const body = {type:'product',market:'TR',focus:'profitability',language:'Turkish',brandId,productRef:{source:'catalog',id:'["sku","K-670"]'},
    selection:{market:'TR',channels:['website','trendyol'],locations:[]},
    profit:{productCost:100,channels:{website:{price:300,commission:10,shipping:20,packaging:10},trendyol:{price:350,commission:20,shipping:25,packaging:5}}}};
  const request = input => route.POST(new Request('http://localhost/api/audit',{method:'POST',body:JSON.stringify(input)}));
  const choice = {objective:'margin',priorityChannel:'trendyol'};
  const invalidObjective = await request({...body,objectiveSelection:{objective:'margin',priorityChannel:'n11'}});
  assert.equal(invalidObjective.status,422);
  assert.equal((await invalidObjective.json()).code,'INVALID_AUDIT_OBJECTIVE');
  assert.equal(db.profile.credits,3);
  const result = await request({...body,objectiveSelection:choice});
  assert.equal(result.status,200);
  const resultBody = JSON.parse(JSON.stringify(await result.json()));
  const {readAuditReport} = require('../src/types/audit.ts');
  const report = readAuditReport(JSON.stringify(resultBody));
  assert.equal(report.product_name,'Karadut Özü 670 g');
  assert.equal(report.quickAudit.sku,'K-670');
  assert.equal(report.quickAudit.targetBasis,'listing');
  assert.equal(report.quickAudit.locale,'tr');
  assert.equal(report.quickAudit.reservedUsd,0);
  assert.equal(report.quickAudit.decisionPlan.objective,'margin');
  assert.equal(report.quickAudit.decisionPlan.findings[0].channel,'trendyol');
  assert.match(report.quickAudit.decisionPlan.roadmap.firstMonth[0].metric,/Gerçekleşen/);
  assert.deepEqual(report.quickAudit.channels.map(channel=>channel.profit.contribution),[140,150]);
  assert.equal(report.quickAudit.channels[0].profit.breakEven,144.45);
  assert.equal(report.quickAudit.channels[1].profit.breakEven,162.5);
  assert.equal(db.profile.credits,2);
  const incomplete = await request({...body,profit:{...body.profit,channels:{website:body.profit.channels.website}}});
  assert.equal(incomplete.status,200);
  assert.ok((await incomplete.json()).quickAudit.channels[1].profit.missing.includes('commission'));
  assert.equal(db.profile.credits,1);
  assert.equal((await request({...body,profit:{productCost:100,channels:{}}})).status,422);
  user = 'another-user';
  assert.equal((await request(body)).status,404);
  assert.equal((await request({...body,brandId:undefined,productRef:{source:'arena',id:db.product.id}})).status,404);
  assert.equal(db.profile.credits,1);
});

test('the Quick Audit history endpoint stores all channel and focus data under the authenticated user',async()=>{
  let saved;
  const db = {auth:{getUser:async()=>({data:{user:{id:'owner'}}})},from:table => {
    if (table === 'profiles') return {select:()=>({eq:()=>({single:async()=>({data:{is_trial:false,paddle_status:'active'}})})})};
    assert.equal(table,'audits');
    return {insert:async ([row])=>{saved=JSON.parse(JSON.stringify(row));return {data:[saved]};}};
  }};
  const {POST} = loadRoute({
    '@/src/utils/supabase/server':{createClient:async()=>db},'@/src/lib/preview-safety':{previewIsReadOnly:()=>false},
  },'../src/app/api/save-audit/route.ts');
  const {quickAuditDetails} = require('../src/lib/quick-audit-report.ts');
  const selection = {market:'TR',channels:['trendyol','hepsiburada'],locations:[]};
  const quickAudit = quickAuditDetails(selection,'profitability','TRY',0,undefined,[],[],'K-670',
    {productCost:100,channels:{trendyol:{price:300,commission:10,shipping:20,packaging:10},hepsiburada:{}}});
  const {buildAuditDecisionPlan} = require('../src/lib/audit-decisions.ts');
  quickAudit.decisionPlan = buildAuditDecisionPlan(quickAudit,{objective:'margin'},'Karadut Özü');
  const request = new Request('http://localhost/api/save-audit',{method:'POST',body:JSON.stringify({user_id:'other',
    input_type:'product',platform:'My Website',raw_data:{product_name:'Karadut Özü',quickAudit}})});
  assert.equal((await POST(request)).status,200);
  assert.equal(saved.user_id,'owner');
  const {readAuditReport} = require('../src/types/audit.ts');
  const restored = readAuditReport(saved.raw_data);
  assert.equal(restored.quickAudit.focus,'profitability');
  assert.equal(restored.quickAudit.sku,'K-670');
  assert.deepEqual(restored.quickAudit.decisionPlan,quickAudit.decisionPlan);
  assert.equal(restored.quickAudit.channels[0].profit.breakEven,144.45);
  assert.ok(restored.quickAudit.channels[1].profit.missing.includes('commission'));
});

test('Quick Audit makes a saved product market fallback explicit and only uses stored identity',async()=>{
  const {prepareQuickAudit} = require('../src/lib/services/quick-audit-target.ts');
  const brandId = '12345678-1234-4321-1234-123456789abc';
  const brand = {id:brandId,user_id:'owner',tier:'pro',details:{name:'Zühre Ana',market:'TR',products:[
    {name:'Karadut Özü 670 g',sku:'K-670',url:'https://shop.example.test/karadut'},
  ]}};
  const db = {from:table=>{
    const query = {select:()=>query,eq:()=>query,maybeSingle:async()=>({data:table==='compete_brands' ? brand :
      {product_link:'https://www.amazon.com.tr/dp/B012345678',product:null}})};
    return query;
  }};
  const market = auditMarketOptions.findAuditMarket('US');
  const request = {focus:'pricing',brandId,selection:{market:'US',channels:['amazon.com'],locations:[]}};
  const prepared = await prepareQuickAudit(db,'owner',{...request,productRef:{source:'catalog',id:'["sku","K-670"]'}},market,'product','https://other.example.test/fake');
  assert.equal(prepared.targetBasis,'saved-name');
  assert.equal(prepared.url,'Karadut Özü 670 g');
  assert.deepEqual(prepared.target.urls,[]);
  await assert.rejects(prepareQuickAudit(db,'owner',{...request,productRef:{source:'arena',id:brandId}},market,'product','https://other.example.test/fake'),
    error => error.code === 'INVALID_AUDIT_PRODUCT');
});

test('Quick Audit keeps cross-channel matches even when unlinked offers exceed the display limit',()=>{
  const {quickAuditDetails} = require('../src/lib/quick-audit-report.ts');
  const selection = {market:'TR',channels:['trendyol','hepsiburada'],locations:[]};
  const observed = {name:'Karadut Özü 670 g',brand:'Example',price:100,currency:'TRY',availability:'in stock',
    rating:4.5,reviewCount:21,netContent:{amount:670,unit:'g'},themes:[]};
  const rival = {...observed,url:'https://www.trendyol.com/example/karadut-ozu-p-123'};
  const unmatched = Array.from({length:13},(_,index)=>({...observed,brand:`Unmatched ${index}`,url:`https://www.hepsiburada.com/karadut-ozu-p-HBCV0000${index}`}));
  const match = {...observed,url:'https://www.hepsiburada.com/karadut-ozu-p-HBCV0000A1',price:120};
  const details = quickAuditDetails(selection,'competition','TRY',.15,{selection,sources:[],locations:[],reservedUsd:.15,auditOffers:[...unmatched,match]},[rival]);
  assert.equal(details.channels[1].offers.length,12);
  assert.equal(details.distinctRivals,1);
  assert.deepEqual(details.comparisons[0].offers.map(item=>item.offer.price),[100,120]);
});

test('Quick Audit rejects an overspend or an incomplete competition report and refunds the reservation',async()=>{
  const db = mockDB(2);
  const {QUICK_AUDIT_USD,SINGLE_REPORT_USD,WEEKLY_ATTEMPT_USD,ReportBudget} = require('../src/lib/report-budget.ts');
  assert.deepEqual([QUICK_AUDIT_USD,SINGLE_REPORT_USD,WEEKLY_ATTEMPT_USD],[0.90,0.60,0.03]);
  const budget = new ReportBudget(QUICK_AUDIT_USD);
  assert.equal(budget.reserve(.60) && budget.reserve(.29),true);
  assert.equal(budget.reserve(.02),false);
  let result;
  const route = loadRoute({
    '@/src/lib/services/auditService':{runAuditEngine:async()=>result, AuditSourceError:class extends Error {}},
    '@/src/lib/audit-markets':auditMarketOptions,
    '@/src/lib/server-access':{...access,adminClient:()=>db,authenticatedClient:async()=>({user:{id:'owner'}})},
  },'../src/app/api/audit/route.ts');
  const selection = {market:'TR',channels:['trendyol','hepsiburada'],locations:[]};
  const request = () => route.POST(new Request('http://localhost/api/audit',{method:'POST',body:JSON.stringify({
    market:'TR',type:'idea',url:'Karadut özü',focus:'competition',selection,
  })}));
  const withoutMarket = await route.POST(new Request('http://localhost/api/audit',{method:'POST',body:JSON.stringify({
    market:'TR',type:'idea',url:'Karadut özü',focus:'competition',selection:{...selection,channels:['website','physical-store'],locations:['İstanbul']},
  })}));
  assert.equal(withoutMarket.status,422);
  assert.equal((await withoutMarket.json()).code,'COMPETITION_SOURCE_REQUIRED');
  assert.equal(db.profile.credits,2);
  for (const [distinctRivals,reservedUsd] of [[5,.901],[4,.90]]) {
    result = {quickAudit:{selection,focus:'competition',distinctRivals,reservedUsd,channels:selection.channels.map(channel=>({channel}))}};
    assert.equal((await request()).status,502);
    assert.equal(db.profile.credits,2);
  }
  result.quickAudit.distinctRivals = 5;
  assert.equal((await request()).status,200);
  assert.equal(db.profile.credits,1);
});

test('Quick Audit uses a relevant rank and counts marketplace duplicates only once', () => {
  const { auditDemand, auditTarget } = require('../src/lib/audit-insights.ts');
  const { quickAuditDetails } = require('../src/lib/quick-audit-report.ts');
  const marketUrl = 'https://www.amazon.com.tr/dp/B000000001';
  const broadRank = {kind:'rank',metric:'bestselling',scope:'Gıda Ürünleri',position:82,
    url:'https://www.amazon.com.tr/gp/bestsellers/grocery/ref=pd_test'};
  const wrongRank = {kind:'rank',metric:'bestselling',scope:'Sirkeler',position:2,url:marketUrl};
  const direct = {url:'https://www.trendyol.com/another/extract-p-123',name:'Karadut Özü 500 g',brand:'Another',currency:'TRY',
    price:410,netContent:{amount:500,unit:'g'},rating:4.5,reviewCount:8,promotions:[],availability:'in stock',themes:[],
    demand:[{kind:'rank',metric:'bestselling',scope:'gurme ve organik urunler · Best-selling sort',position:12,
      url:'https://www.trendyol.com/gurme-ve-organik-urunler-x-c103996?sst=BEST_SELLER'}]};
  const wrong = {...direct,url:marketUrl,brand:'Different',demand:[broadRank,wrongRank]};
  const own = {...wrong,brand:'Owner',url:'https://www.amazon.com.tr/dp/B000000002',demand:[broadRank]};
  assert.equal(auditDemand(wrong,auditTarget(['karadut','ozu'],[own])).length,0);
  assert.equal(auditDemand(direct,auditTarget(['karadut','ozu'])).length,1);
  const sales = {kind:'sales',units:300,period:'Past month',atLeast:true,url:'https://www.amazon.com.tr/dp/B000000003'};
  assert.equal(auditDemand({...own,demand:[sales]},auditTarget(['karadut','ozu'])).length,0);
  assert.equal(auditDemand({...own,demand:[{...sales,url:own.url}]},auditTarget(['karadut','ozu'])).length,1);
  const repeat = {...wrong,brand:'Another',url:'https://www.amazon.com.tr/dp/B000000003'};
  const selection={market:'TR',channels:['trendyol','amazon.com.tr'],locations:[]};
  const report=quickAuditDetails(selection,'competition','TRY',.05,{selection,locations:[],sources:[],auditOffers:[wrong,repeat]},
    [direct],[own],undefined,undefined,{terms:['karadut','ozu'],traffic:[],contentBudget:false,contentReadFailed:false});
  assert.equal(report.distinctRivals,1);
  assert.equal(report.channels[1].offers.find(item=>item.url===wrong.url).reason,'category-mismatch');
  assert.equal(report.channels[1].offers.find(item=>item.url===repeat.url).fit,'repeat');
});

test('Quick Audit calculates a standard unit price only from known comparable package quantities', () => {
  const { auditUnitPrice } = require('../src/lib/audit-insights.ts');
  assert.deepEqual(auditUnitPrice({name:'Karadut Özü 500 g',price:100,marketplacePricing:{standard:120,app:100}}),
    {amount:240,unit:'kg',basis:'standard',packSize:500,packCount:1});
  assert.equal(auditUnitPrice({name:'Karadut Özü 2 × 500 ml',price:100}).amount,100);
  assert.equal(auditUnitPrice({name:'Karadut Özü 500 g + 300 ml',price:100}),undefined);
  assert.equal(auditUnitPrice({name:'Karadut Özü 2 paket 500 g',price:100}),undefined);
  assert.equal(auditUnitPrice({name:'Temizlik bezi 5 adet',price:100}).amount,20);
  assert.equal(auditUnitPrice({name:'Karadut Özü 700 ml konsantre x 2',price:100}).packCount,2);
  assert.equal(auditUnitPrice({name:'Karadut Özü 700 ml 2 adet',price:100}),undefined);
});

test('Quick Audit reports dated domain estimates separately from exact product-page traffic', () => {
  const { readAuditTraffic } = require('../src/lib/quick-audit-sources.ts');
  const { auditListingTraffic } = require('../src/lib/audit-product-content.ts');
  const now=new Date('2027-01-02T09:07:00Z');
  const row={domain:'example.com',status:'ok',dataCapturedAt:now.toISOString(),monthlyVisits:[
    {date:'2026-10-01',visits:300}, {date:'2026-11-01',visits:200}, {date:'2027-01-01',visits:90},
  ]};
  const checks=readAuditTraffic(['example.com','other.com'],[row,{domain:'other.com',status:'no_data'}],now);
  assert.equal(checks[0].estimate.month,'2026-11');
  assert.equal(checks[0].estimate.visits,200);
  assert.equal(checks[1].status,'unverified');
  assert.equal(auditListingTraffic({favoriteCountText:'3.000'},'https://example.com/p',now.toISOString()),undefined);
  assert.equal(auditListingTraffic({viewCountText:'Son 7 günde 1.000 kez görüntülendi'},'https://example.com/p',now.toISOString()).views,1000);
});

test('Quick Audit review excerpts are sourced, deduplicated and omit account contact details', () => {
  const { feedbackFromReviews } = require('../src/lib/competition-evidence.ts');
  const review={text:'Şişe kargo kutusuna sızdırmış, ambalaj ıslaktı. email@example.com',rating:2};
  const feedback=feedbackFromReviews([review,review,{text:'Lezzetini ve kıvamını beğendim.',rating:5}],true);
  assert.equal(feedback.sampled,2);
  assert.equal(feedback.examples.find(item=>item.rating===2).topic,'Leakage');
  assert.ok(feedback.examples.every(item=>!item.text.includes('@')));
  assert.equal(feedbackFromReviews([review]).examples,undefined);
});

test('pricing-focused Quick Audit benchmarks verified like-for-like pricing without requiring demand data', () => {
  const { quickAuditDetails } = require('../src/lib/quick-audit-report.ts');
  const { standalonePriceBands, unitBenchmarks } = require('../src/lib/audit-findings.ts');
  const { enrichQuickAudit } = require('../src/lib/quick-audit-sources.ts');
  const { ReportBudget } = require('../src/lib/report-budget.ts');
  const selection={market:'TR',channels:['trendyol'],locations:[]};
  const priceOffer=(id,name,price,brand)=>({name,url:`https://trendyol.com/brand/product-p-${id}`,brand,
    price,currency:'TRY',availability:'in stock',rating:null,reviewCount:null,themes:[]});
  const own=priceOffer(1,'Karadut Özü 500 ml',120,'Owner');
  const rival=priceOffer(2,'Karadut Özü 500 ml',100,'Rival');
  const multipack=priceOffer(3,'Karadut Özü 500 ml konsantre x 2',140,'Another');
  const substitute=priceOffer(4,'Karadut Şurubu 500 ml',50,'Nearby');
  const sources=[{channel:'trendyol',status:'observed',offers:3,verified:0}];
  const evidence={selection,auditOffers:[rival,multipack,substitute],locations:[],sources};
  const scope={terms:['karadut','ozu'],traffic:[],contentBudget:false,contentReadFailed:false};
  const report=quickAuditDetails(selection,'pricing','TRY',.05,evidence,[],[own],undefined,undefined,scope);
  const [result]=unitBenchmarks(report);
  assert.equal(result.band.median,200);
  assert.equal(result.band.offers.length,1);
  assert.equal(report.distinctRivals,0);
  assert.equal(report.channels[0].contentCoverage,undefined);
  assert.equal(standalonePriceBands(report)[0].packCount,2);
  assert.equal(standalonePriceBands(report)[0].min,140);

  const withoutOwn=quickAuditDetails(selection,'pricing','TRY',.05,evidence,[],[],undefined,undefined,scope);
  assert.equal(standalonePriceBands(withoutOwn).length,2);
  const budget = new ReportBudget(.90);
  return enrichQuickAudit([own],[],[rival],budget,new Date(),'pricing',selection).then(details => {
    assert.deepEqual(details.traffic,[]);
    assert.equal(budget.reserved,0);
  });
});

test('Quick Audit spends a limited enrichment budget in the order set by the objective', async t => {
  const { enrichQuickAudit } = require('../src/lib/quick-audit-sources.ts');
  const { ReportBudget } = require('../src/lib/report-budget.ts');
  const previousToken = process.env.APIFY_API_TOKEN;
  process.env.APIFY_API_TOKEN = 'test-token';
  t.after(() => {
    if (previousToken === undefined) delete process.env.APIFY_API_TOKEN;
    else process.env.APIFY_API_TOKEN = previousToken;
  });
  const calls = [];
  t.mock.method(global, 'fetch', async source => {
    const url = new URL(source);
    calls.push({actor:url.pathname.split('/')[3],cap:Number(url.searchParams.get('maxTotalChargeUsd'))});
    return Response.json([]);
  });
  const selection = {market:'TR',channels:['trendyol'],locations:[]};
  const own = {name:'Karadut Özü 500 ml',url:'https://trendyol.com/p-p-123',brand:'Owner',price:120,currency:'TRY',
    availability:'in stock',rating:null,reviewCount:null,themes:[]};
  const observedAt = new Date('2027-01-02T10:00:00Z');

  const visibilityBudget = new ReportBudget(.025);
  const visibility = await enrichQuickAudit([own],[],[],visibilityBudget,observedAt,'competition',selection,{objective:'visibility'});
  assert.equal(visibility.contentBudget,true);
  assert.equal(visibilityBudget.reserved,.025);

  const revenueBudget = new ReportBudget(.025);
  const revenue = await enrichQuickAudit([own],[],[],revenueBudget,observedAt,'competition',selection,{objective:'revenue'});
  assert.equal(revenue.traffic[0].status,'budget');
  assert.equal(revenueBudget.reserved,.009);
  assert.deepEqual(calls,[
    {actor:'fetch_cat~similarweb-traffic-scraper',cap:.025},
    {actor:'scrapersdelight~trendyol-scraper',cap:.009},
  ]);
});

test('an eligible Quick Audit rival counts only if it is shown with qualifying demand in a chosen channel', () => {
  const { quickAuditDetails } = require('../src/lib/quick-audit-report.ts');
  const ownUrl='https://trendyol.com/product-p-1';
  const offer={name:'Karadut Özü 500 ml',url:ownUrl,brand:'Owner',price:120,currency:'TRY',
    availability:'in stock',rating:4.7,reviewCount:4,promotions:[],themes:[]};
  const selected=Array.from({length:13},(_,i)=>({...offer,url:`https://trendyol.com/product-p-${i+100}`}));
  const rival={...offer,url:'https://trendyol.com/product-p-2',brand:'Rival',demand:[
    {kind:'sales',units:20,period:'Past month',atLeast:false,url:'https://trendyol.com/product-p-2'},
  ]};
  const outside={...rival,url:'https://amazon.com.tr/dp/B000000001',demand:[
    {kind:'sales',units:40,period:'Past month',atLeast:false,url:'https://amazon.com.tr/dp/B000000001'},
  ]};
  const unproved={...rival,url:'https://trendyol.com/product-p-8'};
  const result=quickAuditDetails({market:'TR',channels:['trendyol'],locations:[]},'competition','TRY',.1,undefined,
    [rival,outside,unproved],selected,undefined,undefined,{terms:['karadut','ozu'],traffic:[],contentBudget:false,contentReadFailed:false});
  assert.equal(result.distinctRivals,1);
  assert.equal(result.channels[0].offers[1].url,rival.url);
  assert.equal(result.channels[0].offers[1].role,'rival');
});

test('Quick Audit ranks objective-led evidence, separates assumptions and builds a measurable two-stage plan', () => {
  const {buildAuditDecisionPlan} = require('../src/lib/audit-decisions.ts');
  const {auditPriorityOrder} = require('../src/lib/audit-objectives.ts');
  const selection = {market:'TR',channels:['trendyol','hepsiburada'],locations:[]};
  const offer = (id,role,unitPrice,rank) => ({
    name:`Mulberry extract ${id}`,url:`https://www.trendyol.com/x/product-p-${id}`,role,fit:role === 'rival' ? 'direct' : undefined,
    currency:'TRY',price:unitPrice,rating:4.2,reviewCount:10,availability:'in stock',collectedAt:'2027-01-02T10:00:00Z',
    unitPrice:{unit:'kg',basis:'standard',amount:unitPrice,packCount:1},
    verifiedDemand:[{kind:'rank',metric:'bestselling',scope:'Mulberry extracts',position:rank,url:'https://www.trendyol.com/mulberry/bestsellers'}],
    feedback:{sampled:10,positive:6,negative:3,topics:[{topic:'Packaging',negative:2,positive:1}]},
    auditContent:{title:`Extract ${id}`,observedAt:'2027-01-02T10:00:00Z',url:`https://www.trendyol.com/x/product-p-${id}`,photos:role === 'own' ? 2 : 5},
  });
  const channels=[
    {channel:'trendyol',label:'Trendyol',offers:[offer(100,'own',180,25),...[1,2,3,4,5].map(id=>offer(id,'rival',130+id,id))],places:[]},
    {channel:'hepsiburada',label:'Hepsiburada',offers:[],places:[]},
  ];
  const details={selection,channels,locale:'tr',focus:'competition',currency:'TRY',reservedUsd:.286,distinctRivals:5,comparisons:[]};
  const before=JSON.stringify(details);
  const revenue=buildAuditDecisionPlan(details,{objective:'revenue'},'Karadut Özü');
  const visibility=buildAuditDecisionPlan(details,{objective:'visibility'},'Karadut Özü');
  const reviews=buildAuditDecisionPlan(details,{objective:'reviews'},'Karadut Özü');
  const margin=buildAuditDecisionPlan(details,{objective:'margin'},'Karadut Özü');
  assert.equal(revenue.findings.length,3);
  assert.match(revenue.findings[0].id,/^price/);
  assert.match(visibility.findings[0].id,/^demand/);
  assert.match(reviews.findings[0].id,/^reviews/);
  assert.match(margin.roadmap.firstWeek[0].metric,/Sipariş başına katkı/);
  assert.match(revenue.roadmap.firstWeek[0].metric,/Net satış/);
  assert.equal(visibility.findings[0].evidence[0].observedAt,'2027-01-02T10:00:00Z');
  assert.match(visibility.findings[0].evidence[0].value,/#25/);
  assert.ok(revenue.findings.every(item=>item.observation && item.interpretation && item.hypothesis && item.evidence.length));
  assert.ok([...reviews.roadmap.firstWeek,...reviews.roadmap.firstMonth].every(step=>step.channel && step.action && step.metric && step.baseline && step.decision));
  assert.equal(JSON.stringify(details),before);
  assert.deepEqual(auditPriorityOrder(selection.channels,{objective:'reviews',priorityChannel:'hepsiburada'}),['hepsiburada','trendyol']);
  assert.deepEqual(selection.channels,['trendyol','hepsiburada']);
  const idea=buildAuditDecisionPlan({...details,channels:[{...channels[0],offers:channels[0].offers.slice(1)}]},
    {objective:'market-entry'},'Karadut Özü');
  assert.ok(idea.findings.some(item=>item.title==='Karşılaştırılabilir fiyat aralığı'));

  const sparse=buildAuditDecisionPlan({...details,channels:[channels[1]]},{objective:'margin',priorityChannel:'hepsiburada'},'Karadut Özü');
  assert.equal(sparse.findings.length,0);
  assert.equal(sparse.roadmap.firstWeek[0].channel,'hepsiburada');
  assert.match(sparse.roadmap.firstWeek[0].baseline,/doğrulanamadı/);
  assert.match(sparse.roadmap.firstMonth[0].decision,/önceden/);
});

test('Quick Audit calls out a gap for the selected objective and measures before secondary tests', () => {
  const {buildAuditDecisionPlan} = require('../src/lib/audit-decisions.ts');
  const own={name:'Karadut Özü',role:'own',url:'https://www.trendyol.com/karadut-p-100',collectedAt:'2027-01-02T10:00:00Z',
    auditContent:{url:'https://www.trendyol.com/karadut-p-100',description:'Karadut Özü 670 g',observedAt:'2027-01-02T10:00:00Z',photos:2}};
  const rival={name:'Rakip karadut özü',role:'rival',url:'https://www.trendyol.com/karadut-p-101',collectedAt:'2027-01-02T10:00:00Z',
    auditContent:{url:'https://www.trendyol.com/karadut-p-101',ingredients:'Karadut',observedAt:'2027-01-02T10:00:00Z',photos:5}};
  const selection={market:'TR',channels:['trendyol','hepsiburada'],locations:[]};
  const details={locale:'tr',focus:'competition',selection,distinctRivals:5,reservedUsd:.25,currency:'TRY',comparisons:[],
    channels:[
      {channel:'trendyol',label:'Trendyol',offers:[own,rival],places:[],issues:[]},
      {channel:'hepsiburada',label:'Hepsiburada',offers:[],places:[],issues:['request-failed']},
    ]};
  const plan=buildAuditDecisionPlan(details,{objective:'reviews',priorityChannel:'hepsiburada'},'Karadut Özü');
  assert.equal(plan.evidenceGap.channel,'hepsiburada');
  assert.equal(plan.roadmap.firstWeek.length,1);
  assert.match(plan.roadmap.firstWeek[0].metric,/yorum/);
  assert.equal(plan.roadmap.firstWeek[0].channel,'hepsiburada');
  assert.equal(plan.findings[0].title,'İçindekiler bilgisi');
  assert.equal(plan.findings[0].confidence,'indicative');
  assert.deepEqual(plan.findings[0].evidence.map(item=>item.url),[own.url,rival.url]);
  assert.ok(plan.roadmap.firstMonth.some(step=>step.findingId===plan.findings[0].id && /tamamlanınca/.test(step.action)));
});

test('Quick Audit separates same-named leaderboards and uses rank for visibility and sales for entry', () => {
  const {buildAuditDecisionPlan} = require('../src/lib/audit-decisions.ts');
  const category=(id)=>'https://www.amazon.com.tr/gp/bestsellers/grocery/'+id;
  const listing=(id,board,role='rival',date='2027-01-02T10:00:00Z')=>{
    const url='https://www.amazon.com.tr/dp/'+id;
    return {role,name:'Karadut özü '+id,url,collectedAt:date,verifiedDemand:[
      {kind:'rank',metric:'bestselling',scope:'Meyve Özleri',position:10,url:category(board)},
      {kind:'sales',units:22,period:'Son 30 gün',atLeast:true,url},
    ]};
  };
  const offers=[
    listing('B000000000','1','own'),listing('B000000001','1'),listing('B000000002','2'),
    listing('B000000003','2'),listing('B000000004','1','rival','2027-01-01T10:00:00Z'),
  ];
  const selection={market:'TR',channels:['amazon.com.tr'],locations:[]};
  const details={locale:'tr',focus:'competition',selection,distinctRivals:5,reservedUsd:.25,currency:'TRY',comparisons:[],
    channels:[{channel:'amazon.com.tr',label:'Amazon Türkiye',offers,places:[],issues:[]}]};
  const visibility=buildAuditDecisionPlan(details,{objective:'visibility'},'Karadut özü');
  const rank=visibility.findings[0];
  assert.equal(rank.title,'Yayımlanan kategori sırası');
  assert.equal(rank.evidence.length,2);
  assert.equal(new Set(rank.evidence.map(item=>item.url)).size,1);
  assert.equal(new Set(rank.evidence.map(item=>item.observedAt)).size,1);
  assert.equal(visibility.evidenceGap,undefined);
  const entry=buildAuditDecisionPlan(details,{objective:'market-entry'},'Karadut özü');
  assert.equal(entry.findings[0].title,'Yayımlanan satış kanıtı');
  assert.equal(entry.findings[0].evidence.length,4);
  assert.doesNotMatch(entry.roadmap.firstWeek[0].metric,/kategori sırası/);
});

test('Quick Audit keeps public branch reviews separate from the product hypothesis', () => {
  const {buildAuditDecisionPlan} = require('../src/lib/audit-decisions.ts');
  const selection={market:'TR',channels:['physical-store'],locations:['İstanbul']};
  const details={locale:'tr',focus:'reviews',selection,distinctRivals:0,reservedUsd:.03,currency:'TRY',comparisons:[],
    channels:[{channel:'physical-store',label:'Brand store',offers:[],issues:[],places:[
      {name:'Resmî şube',url:'https://merchant.example/stores/besiktas',observedAt:'2027-01-02T10:00:00Z',relationshipVerified:true,
        feedback:{sampled:12,positive:6,negative:3,topics:[{topic:'Packaging',negative:2,positive:0}]}},
    ]}]};
  const plan=buildAuditDecisionPlan(details,{objective:'reviews'},'Karadut özü');
  assert.equal(plan.findings[0].product,'Doğrulanmış şubeler');
  assert.match(plan.findings[0].interpretation,/ürün özelinde bir sorun olduğunu doğrulamıyor/);
  assert.match(plan.roadmap.firstWeek[0].action,/şube/);
  assert.match(plan.roadmap.firstMonth[0].metric,/şube yorumlarında/);
});
