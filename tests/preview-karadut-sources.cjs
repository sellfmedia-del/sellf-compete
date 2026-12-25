async function main() {
  if (process.env.VERCEL_ENV !== 'preview') return;
  const tavily = process.env.TAVILY_API_KEY;
  const apify = process.env.APIFY_API_TOKEN;
  const queries = [
    { query:'karadut özü Trendyol ürünlerinin listelendiği resmi kategori sayfası', include_domains:['trendyol.com'] },
    { query:'Gurme ve Organik Ürünler Trendyol alışveriş kategori sayfası', include_domains:['trendyol.com'] },
    { query:'karadut özü Trendyol ürün, fiyat, kategori, satış sıralaması', include_domains:['trendyol.com'] }
  ];
  const validate = async () => {
    if (!apify) return console.log('COMPETE_DIAG_APIFY_KEY missing');
    const response = await fetch('https://api.apify.com/v2/users/me', {
      headers:{Authorization:'Bearer '+apify},redirect:'error',signal:AbortSignal.timeout(12000)
    });
    console.log('COMPETE_DIAG_APIFY_KEY', response.status);
  };
  const lookup = async (input, index) => {
    if (!tavily) return;
    const response = await fetch('https://api.tavily.com/search', {
      method:'POST',headers:{Authorization:'Bearer '+tavily,'Content-Type':'application/json'},redirect:'error',
      signal:AbortSignal.timeout(12000),
      body:JSON.stringify({ search_depth:'basic',country:'turkey',auto_parameters:false,max_results:20,include_raw_content:'markdown',...input })
    });
    const data = await response.json().catch(() => ({}));
    const hits = Array.isArray(data.results) ? data.results : [];
    const paths = hits.flatMap(item => {
      try { const u = new URL(item.url);return /-x-c\d+\/?$/.test(u.pathname) ? [u.pathname] : []; }
      catch { return []; }
    });
    const linked = hits.flatMap(item => [...String(item.raw_content ?? '').slice(0,100000)
      .matchAll(/(?:https:\/\/www\.trendyol\.com)?(\/[a-z0-9-]+-x-c\d+)\b/ig)].map(x=>x[1]));
    console.log('COMPETE_DIAG_CATEGORY', JSON.stringify({ index,status:response.status,n:hits.length,paths,linked:[...new Set(linked)].slice(0,25) }));
  };
  await Promise.allSettled([validate(),...queries.map((query,i)=>lookup(query,i))]);
}

main().catch(() => { console.log('COMPETE_DIAG_RUNTIME_ERROR'); });
