const fs = require('node:fs');
const ts = require('typescript');

async function main() {
  if (process.env.VERCEL_ENV !== 'preview') return;
  const configured = { tavily: Boolean(process.env.TAVILY_API_KEY), apify: Boolean(process.env.APIFY_API_TOKEN) };
  console.log('COMPETE_PILOT_SOURCES', JSON.stringify(configured));
  if (!configured.tavily || !configured.apify) return;
  require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(
    fs.readFileSync(filename, 'utf8'),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }
  ).outputText, filename);
  const { collectWeeklyReport } = require('../src/lib/weekly-competition-server.ts');
  const own = 'https://www.trendyol.com/zuhre-ana/karadut-ozu-670-gr-p-712245449';
  const pilot = {
    product_url: own, brand_name: 'Zühre Ana', market: 'TR', categories: ['Meyve özleri'],
    marketplaces: ['Trendyol','Hepsiburada','amazon.com.tr'],
    product: { name: 'Zühre Ana Karadut Özü 670 g', sku: 'KARADUT-PREVIEW' }, alternateUrls: [own], previous_report: null
  };
  const originalFetch = global.fetch;
  global.fetch = async (input, options) => {
    const url = new URL(input);
    const result = await originalFetch(input, options);
    if (url.hostname === 'api.tavily.com') {
      const body = await result.clone().json().catch(() => ({}));
      const categoryLinks = (Array.isArray(body.results) ? body.results : []).flatMap(item => {
        try {
          const hit = new URL(item.url);
          return hit.hostname === 'www.trendyol.com' && /-x-c\d+\/?$/.test(hit.pathname) ? [hit.pathname] : [];
        } catch { return []; }
      });
      console.log('COMPETE_PILOT_TAVILY', JSON.stringify({ status:result.status, hits:Array.isArray(body.results) ? body.results.length : 0, categoryLinks }));
    }
    if (url.hostname === 'api.apify.com') {
      const request = JSON.parse(options.body);
      const body = await result.clone().json().catch(() => []);
      console.log('COMPETE_PILOT_APIFY', JSON.stringify({
        status:result.status, items:Array.isArray(body) ? body.length : 0,
        mode:request.reviewsOnly ? (request.reviewRatings ? 'critical reviews' : 'recent reviews') : request.sort === 'bestSeller' ? 'category' : 'products',
        cap:url.searchParams.get('maxTotalChargeUsd')
      }));
    }
    return result;
  };
  for (const manual of [false, true]) {
    try {
      const report = await collectWeeklyReport(pilot, manual);
      console.log('COMPETE_PILOT_REPORT', JSON.stringify({
        manual, verified:report.competition.coverage.verified, channels:report.competition.coverage.channelsWithOffers,
        withPrice:report.competitors.filter(item => item.price != null).length,
        withCampaign:report.competitors.filter(item => item.promotions?.length).length,
        ownPositive:report.competition.productFeedback.topics.filter(topic=>topic.positive).length,
        ownNegative:report.competition.productFeedback.topics.filter(topic=>topic.negative).length,
        categoryPositive:report.competition.categoryFeedback.topics.filter(topic=>topic.positive).length,
        categoryNegative:report.competition.categoryFeedback.topics.filter(topic=>topic.negative).length
      }));
    } catch (error) {
      console.log('COMPETE_PILOT_REPORT', JSON.stringify({ manual, reason: error.name === 'CompetitionCoverageError' ? error.message : 'Unexpected source or runtime error' }));
    }
  }
}

main().catch(() => { console.log('COMPETE_PILOT_REPORT', JSON.stringify({ reason:'Unexpected diagnostic error' })); });
