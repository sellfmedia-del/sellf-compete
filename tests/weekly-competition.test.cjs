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
