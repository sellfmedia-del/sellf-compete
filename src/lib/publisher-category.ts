import type { SourceAttempt } from './channel-report-evidence';
import type { DemandEvidence } from './competition-evidence';
import { publicUrl } from './input-validation';
import { hepsiburadaSalesCategory } from './hepsiburada-review-source';
import { ReportBudget, TAVILY_BASIC_USD } from './report-budget';

function n11CategoryUrl(raw: unknown) {
  if (typeof raw !== 'string') return undefined;
  const href = publicUrl(raw);
  if (!href?.startsWith('https:')) return undefined;
  const url = new URL(href);
  if (url.hostname.replace(/^www\./,'') !== 'n11.com' ||
    !/^\/[a-z0-9-]+(?:\/[a-z0-9-]+){2,}\/?$/i.test(url.pathname) ||
    /^\/(?:urun|magaza|arama|kampanya|yardim|kupon|urunler|kampanyalar|blog)\//.test(url.pathname) ||
    [...url.searchParams.keys()].some(key => key !== 'srt' && key !== 'pg') ||
    (url.searchParams.has('pg') && url.searchParams.get('pg') !== '1')) return undefined;
  url.hostname = 'www.n11.com';
  url.pathname = url.pathname.replace(/\/$/, '');
  url.search = 'srt=SALES_VOLUME';
  url.hash = '';
  return url.href;
}

function pazaramaCategoryUrl(raw: unknown) {
  const href = typeof raw === 'string' ? publicUrl(raw) : null;
  if (!href?.startsWith('https:')) return undefined;
  const url = new URL(href);
  if (url.hostname.replace(/^www\./,'') !== 'pazarama.com' || !/^\/[a-z0-9-]+-k-K\d+\/?$/i.test(url.pathname) ||
    url.port || (url.search && url.search !== '?siralama=cok-satanlar')) return undefined;
  url.hostname = 'www.pazarama.com';
  return url.origin + url.pathname.replace(/\/$/, '').replace(/-k-K(\d+)$/i, '-k-k$1');
}

type SortedChannel = 'n11' | 'pazarama' | 'hepsiburada';
const categoryParsers = {n11:n11CategoryUrl,pazarama:pazaramaCategoryUrl,hepsiburada:hepsiburadaSalesCategory};

export function knownSortedCategory(channel: SortedChannel, pages: string[] = []) {
  const parse = categoryParsers[channel];
  for (const value of pages) {
    const url = parse(value);
    if (url) return url;
  }
  return undefined;
}

export async function discoverSortedCategory(channel: SortedChannel, query: string, budget: ReportBudget, signal: AbortSignal) {
  const source = `Tavily · ${channel} category`;
  const domain = channel + '.com';
  const categoryUrl = categoryParsers[channel];
  const attempt = (status: SourceAttempt['status'], rows = 0, httpStatus?: number): SourceAttempt => ({
    source, status, fields:['rank'], rows, offers:0, ...(httpStatus ? {httpStatus} : {}),
  });
  const key = process.env.TAVILY_API_KEY;
  if (!key) return { url:undefined, attempt:attempt('unconfigured') };
  if (!budget.reserve(TAVILY_BASIC_USD)) return { url:undefined, attempt:attempt('budget') };
  try {
    const response = await fetch('https://api.tavily.com/search', {
      method:'POST', headers:{ Authorization:'Bearer ' + key,'Content-Type':'application/json' }, redirect:'error', signal,
      body:JSON.stringify({ query:`${query} ürün kategorisi Çok Satanlar ${channel}`, include_domains:[domain], country:'turkey',
        search_depth:'basic', auto_parameters:false, include_answer:false, max_results:8 }),
    });
    if (!response.ok) return { url:undefined, attempt:attempt('request-failed',0,response.status) };
    const payload = await response.json().catch(() => null);
    if (!Array.isArray(payload?.results)) return { url:undefined,attempt:attempt('invalid-response') };
    const url = payload.results.flatMap((item: { url?: string }) => categoryUrl(item?.url) ?? [])[0];
    // Successful category discovery alone does not prove the order of the product rows.
    return { url, attempt:attempt(url ? 'demand-unverified' : payload.results.length ? 'no-comparable-offers' : 'empty',payload.results.length) };
  } catch {
    return { url:undefined,attempt:attempt(signal.aborted ? 'cancelled' : 'request-failed') };
  }
}

type N11CategoryRow = {
  category_id?: number; category_names?: unknown; from_url?: string; url?: string;
  is_ad_bidding?: boolean; has_power_ad?: boolean; is_banner?: boolean; background_ad?: boolean; has_background_ad?: boolean;
};

export function n11CategoryPositions(url: string, rows: unknown[]) {
  const positions = new Map<string, DemandEvidence>();
  const official = n11CategoryUrl(url);
  if (!official || rows.length === 0) return positions;
  let organic = 0;
  let categoryId: number | undefined;
  for (const item of rows) {
    const row = item as N11CategoryRow;
    const requested = publicUrl(row?.from_url);
    const category = Array.isArray(row?.category_names) ? row.category_names.filter(name => typeof name === 'string') : [];
    if (!requested || new URL(requested).searchParams.get('srt') !== 'SALES_VOLUME' || n11CategoryUrl(requested) !== official ||
      typeof row.category_id !== 'number' || category.length < 2 || typeof row.is_ad_bidding !== 'boolean' ||
      typeof row.url !== 'string' || !row.url.startsWith('/urun/')) {
      // A mixed or reordered dataset cannot establish where a category's organic positions begin.
      return new Map<string, DemandEvidence>();
    }
    if (row.is_ad_bidding || row.has_power_ad || row.background_ad || row.has_background_ad || row.is_banner) continue;
    categoryId ??= row.category_id;
    if (row.category_id !== categoryId) return new Map<string, DemandEvidence>();
    const url = new URL(row.url,'https://www.n11.com');
    const id = url.pathname.match(/-(\d+)\/?$/)?.[1];
    if (!id || positions.has(id)) continue;
    positions.set(id, { kind:'rank',position:++organic,scope:category.slice(-2).join(' / ') + ' · n11 best-selling sort',
      metric:'bestselling',url:official });
  }
  return positions;
}

type PazaramaCategoryRow = { url?: string; source?: string; sourceQuery?: string; isSponsored?: boolean };

export function pazaramaCategoryPositions(url: string, rows: unknown[]) {
  const positions = new Map<string, DemandEvidence>();
  const official = pazaramaCategoryUrl(url);
  if (!official) return positions;
  const scope = new URL(official).pathname.slice(1).replace(/-k-K\d+$/i,'').replaceAll('-',' ') + ' · Pazarama best-selling sort';
  for (const item of rows) {
    const row = item as PazaramaCategoryRow;
    const href = typeof row?.url === 'string' ? publicUrl(row.url) : null;
    const product = href && new URL(href);
    const id = product && product.pathname.match(/-p-([\w-]+)\/?$/)?.[1]?.toLowerCase();
    if (!product || product.hostname.replace(/^www\./,'') !== 'pazarama.com' || !id || row.source !== 'category' ||
      pazaramaCategoryUrl(row.sourceQuery) !== official) return new Map<string, DemandEvidence>();
    if (row.isSponsored !== true && !positions.has(id)) positions.set(id,{
      kind:'rank',metric:'bestselling',position:positions.size+1,scope,url:official + '?siralama=cok-satanlar',
    });
  }
  return positions;
}

function allegroRankPage(raw: unknown) {
  const url = typeof raw === 'string' ? publicUrl(raw) : null;
  if (!url?.startsWith('https:')) return undefined;
  const page = new URL(url);
  return page.hostname === 'allegro.pl' && /^\/ranking\/[a-z0-9-]+\/?$/.test(page.pathname) && !page.search ?
    page.origin + page.pathname.replace(/\/$/, '') : undefined;
}

const polishMonths = ['stycznia','lutego','marca','kwietnia','maja','czerwca','lipca','sierpnia','września','października','listopada','grudnia'];

export function readAllegroRankPage(rawUrl: string, markdown: string, now: Date) {
  const url = allegroRankPage(rawUrl);
  if (!url) return [];
  const lines = markdown.slice(0, 100_000).split(/\r?\n/);
  const updated = lines.flatMap(line => {
    const date = line.match(/Aktualizacja rankingu:\s*(\d{1,2})\s+(\p{L}+)\s+(\d{4})/iu);
    if (!date) return [];
    const month = polishMonths.indexOf(date[2].toLowerCase());
    const [day, year] = [Number(date[1]), Number(date[3])];
    const stamp = Date.UTC(year, month, day);
    return month >= 0 && new Date(stamp).getUTCDate() === day ? [stamp] : [];
  });
  const today = new Date(now.toLocaleDateString('en-CA', {timeZone:'Europe/Warsaw'}) + 'T00:00:00Z').getTime();
  if (updated.length !== 1 || updated[0] > today || today - updated[0] > 86_400_000) return [];

  const section = lines.findIndex(line => /^\s*#{1,3}\s+Najczęściej kupowane produkty\s*$/i.test(line));
  if (section < 0) return [];
  const entries = new Map<number,string>();
  let rank = 0;
  for (const line of lines.slice(section + 1)) {
    if (/^\s*#{1,2}\s+/.test(line)) break;
    const heading = line.match(/^\s*(?:\d+\.[ \t]+)?#{3,5}\s+(?:\[)?(\d+)\./);
    if (heading) rank = Number(heading[1]);
    if (!rank || rank > 50 || entries.has(rank)) continue;
    for (const match of line.matchAll(/\]\((https:\/\/allegro\.pl\/(?:produkt|oferta)\/[^ )]+)\)/gi)) {
      const link = publicUrl(match[1]);
      if (link) { entries.set(rank,link); break; }
    }
  }
  const scope = new URL(url).pathname.split('/').pop()!.replaceAll('-',' ') + ' · Allegro most purchased';
  return [...entries].map(([position, productUrl]) => ({
    productUrl, evidence:{ kind:'rank',metric:'bestselling',position,scope,url } satisfies DemandEvidence,
  }));
}

export async function discoverAllegroRanks(query: string, now: Date, budget: ReportBudget, signal: AbortSignal) {
  let source = 'Tavily · Allegro ranking';
  const failure = (status: SourceAttempt['status'], httpStatus?: number) => ({
    listings:[], attempt:{ source,status,fields:['rank'],rows:0,offers:0,...(httpStatus ? {httpStatus} : {}) } satisfies SourceAttempt,
  });
  const key = process.env.TAVILY_API_KEY;
  if (!key) return failure('unconfigured');
  if (!budget.reserve(TAVILY_BASIC_USD)) return failure('budget');
  try {
    const response = await fetch('https://api.tavily.com/search', {
      method:'POST', headers:{ Authorization:'Bearer ' + key,'Content-Type':'application/json' }, redirect:'error', signal,
      body:JSON.stringify({ query:`${query} Allegro „Najczęściej kupowane produkty” „Aktualizacja rankingu”`,
        include_domains:['allegro.pl'],country:'poland',search_depth:'basic',auto_parameters:false,
        include_answer:false,include_raw_content:'markdown',max_results:8 }),
    });
    if (!response.ok) return failure('request-failed',response.status);
    const payload = await response.json().catch(() => null);
    if (!Array.isArray(payload?.results)) return failure('invalid-response');
    let listings: ReturnType<typeof readAllegroRankPage> = payload.results.flatMap((item: {url?: string; raw_content?: string}) =>
      typeof item?.url === 'string' && typeof item.raw_content === 'string' ? readAllegroRankPage(item.url,item.raw_content,now) : []);
    const urls = [...new Set<string>(payload.results.flatMap((item: {url?: string}) => allegroRankPage(item?.url) ?? []))].slice(0,3);
    let rows = payload.results.length;
    if (!listings.length && urls.length && !signal.aborted && budget.reserve(TAVILY_BASIC_USD)) {
      source = 'Tavily · Allegro ranking extraction';
      const extracted = await fetch('https://api.tavily.com/extract',{
        method:'POST',headers:{Authorization:'Bearer ' + key,'Content-Type':'application/json'},redirect:'error',signal,
        body:JSON.stringify({ urls,extract_depth:'basic',include_images:false,format:'markdown',timeout:12 }),
      });
      if (!extracted.ok) return failure('request-failed',extracted.status);
      const result = await extracted.json().catch(() => null);
      if (!Array.isArray(result?.results)) return failure('invalid-response');
      rows = result.results.length;
      if (!rows && result.failed_results?.length) return failure('request-failed');
      listings = result.results.flatMap((item: {url?: string; raw_content?: string}) => {
        const url = allegroRankPage(item?.url);
        return url && urls.includes(url) && typeof item.raw_content === 'string' ? readAllegroRankPage(url,item.raw_content,now) : [];
      });
    }
    return { listings,attempt:{ source,fields:['rank'],status:listings.length ? 'verified' : rows ? 'demand-unverified' : 'empty',
      rows,offers:listings.length } satisfies SourceAttempt };
  } catch { return failure(signal.aborted ? 'cancelled' : 'request-failed'); }
}
