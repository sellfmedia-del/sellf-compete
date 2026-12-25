const fs = require('node:fs');
const ts = require('typescript');

async function main() {
  if (process.env.VERCEL_ENV !== 'preview') return;
  const token = process.env.APIFY_API_TOKEN;
  const keyStatus = token ? (await fetch('https://api.apify.com/v2/users/me', {
    headers:{ Authorization:'Bearer '+token },redirect:'error',signal:AbortSignal.timeout(10000)
  })).status : null;
  console.log('COMPETE_PILOT_PREVIEW_APIFY_STATUS',keyStatus);
  if (!process.env.TAVILY_API_KEY) return;
  require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(
    fs.readFileSync(filename, 'utf8'),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }
  ).outputText, filename);
  const { collectWeeklyReport, CompetitionCoverageError } = require('../src/lib/weekly-competition-server.ts');
  const own = 'https://www.trendyol.com/zuhre-ana/karadut-ozu-670-gr-p-712245449';
  const pilot = {
    product_url:own, brand_name:'Zühre Ana', market:'TR', categories:['Meyve özleri'],
    marketplaces:['Trendyol','Hepsiburada','amazon.com.tr'],
    product:{ name:'Zühre Ana Karadut Özü 670 g',sku:'KARADUT-PREVIEW' },alternateUrls:[own],previous_report:null
  };
  const originalFetch = global.fetch;
  global.fetch = async (input, options) => {
    const url = new URL(input);
    if (url.hostname !== 'api.apify.com') return originalFetch(input,options);
    const request = JSON.parse(options.body);
    console.log('COMPETE_PILOT_PREVIEW_SOURCE', JSON.stringify({
      category:request.sort==='bestSeller' ? request.startUrls?.[0] : null,
      mode:request.reviewsOnly ? (request.reviewRatings ? 'critical reviews' : 'recent reviews') : request.sort==='bestSeller' ? 'category' : 'products',
      cap:url.searchParams.get('maxTotalChargeUsd')
    }));
    if (keyStatus!==200) return new Response(null,{status:401});
    const response = await originalFetch(input,options);
    console.log('COMPETE_PILOT_PREVIEW_ACTOR_STATUS',response.status);
    return response;
  };
  for (const manual of keyStatus===200 ? [false,true] : [false]) {
    try {
      const report = await collectWeeklyReport(pilot,manual);
      console.log('COMPETE_PILOT_PREVIEW_REPORT',JSON.stringify({
        manual, verified:report.competition.coverage.verified, channels:report.competition.coverage.channelsWithOffers,
        withPrice:report.competitors.filter(item=>item.price!==null).length,
        withCampaign:report.competitors.filter(item=>item.promotions?.length).length,
        ownPositive:report.competition.productFeedback.topics.some(topic=>topic.positive),
        ownNegative:report.competition.productFeedback.topics.some(topic=>topic.negative),
        categoryPositive:report.competition.categoryFeedback.topics.some(topic=>topic.positive),
        categoryNegative:report.competition.categoryFeedback.topics.some(topic=>topic.negative)
      }));
    } catch (error) {
      console.log('COMPETE_PILOT_PREVIEW_REPORT',JSON.stringify({manual,
        reason:error instanceof CompetitionCoverageError ? error.message : 'Unexpected diagnostic runtime error'
      }));
    }
  }
}

main().catch(() => { console.log('COMPETE_PILOT_PREVIEW_RUNTIME_ERROR'); });
