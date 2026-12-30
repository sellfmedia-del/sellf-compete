import { canonicalUrl } from './arena-data';
import type { LocalCompetitor, SourceAttempt } from './channel-report-evidence';
import { normalizedText } from './competition-evidence';
import { publicUrl } from './input-validation';
import { readCappedActor, ReportBudget, TAVILY_BASIC_USD } from './report-budget';

export type ReportPublisher = { name: string; website: string };
type Directory = { url: string; markdown: string; html?: string };

const locationTypes = {
  'physical-store': /\b(magazalarimiz|our stores|our boutiques|offiziellen [a-z]+-store|filialen|nos boutiques|nuestros establecimientos|onze winkels|nasze sklepy)\b/,
  franchise: /\b(franchise (?:magazalar|locations|stores|standorte|filialen)|magaza tipi:? franchise|franchised store|franchise outlet|boutiques franchisees)\b/,
  dealer: /\b(yetkili (?:bayi|bayilerimiz|satis noktalarimiz)|bayilerimiz|authorized (?:dealers?|distributors?)|autorisierte handler|revendeurs agrees|distribuidores autorizados)\b/,
  'retail-partner': /\b(yetkili satis noktas[ıi]|satis noktalarimiz|perakende satis ortaklari|retail(?:er| partners?)s?|stockists?|points? de vente|verkaufsstellen|puntos de venta)\b/,
} satisfies Record<string, RegExp>;

type LocationChannel = keyof typeof locationTypes;
const directoryPattern = /(?:^|\/|[-_])(?:stores?|storelocator|find-retailer|store-locator|stockists?|dealers?|franchise|standorte|filialen|points-de-vente|magasins|magazalarimiz|bayilerimiz|satis-noktalari)(?:[/_.-]|$)/i;
const streetPattern = /\b(cad(?:de(?:si)?)?|sok(?:ak)?|bulvar[iı]?|mah(?:allesi)?|no|rue|street|st|road|rd|lane|avenue|ave|strasse|straße|straat|via|calle|plaza|ulica|ul|boulevard|blvd|shopping cent(?:re|er))\b/;
const postcodePattern = /\b[a-z]{1,2}\d[a-z\d]?\s+\d[a-z]{2}\b/;
const addressWords = (text: string) => normalizedText(text).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const franchisePolicy = /\b(?:all |each )?(?:retail |store )?locations? (?:are|is) independently owned and operated by franchise(?:es| owners)\b/i;
const branchFranchisePolicy = /\bthis (?:store|branch|location) is (?:independently )?owned and operated by (?:(?:an?|the) (?:(?:independent|proud) )?)?franchise(?:e| owner)(?:s)?\b/i;
const franchisePolicyException = /\b(?:one or more|some|certain)\b[^.]{0,90}\b(?:company|corporate)[- ]owned\b/i;
const franchiseDirectoryIntro = /\b(?:franchise magazalarimizi kesfedin|explore our franchise locations|find our franchised stores)\b/;
const corporateBranch = /\b(?:merkez|company owned|corporate owned|head office|flagship)\b/;
const directoryPageCost = 0.005;

function isBranchPage(url: URL) {
  return /^locations\./.test(url.hostname) && /^\/[a-z]{2}\/[a-z0-9-]+\/\d+[a-z0-9-]+(?:\/[^/]+)?\/?$/i.test(url.pathname);
}

function onPublisher(value: string, website: string) {
  const url = publicUrl(value);
  const origin = publicUrl(website);
  if (!url?.startsWith('https:') || !origin?.startsWith('https:')) return false;
  if (new URL(url).port || new URL(origin).port) return false;
  const host = new URL(url).hostname.replace(/^www\./, '');
  const domain = new URL(origin).hostname.replace(/^www\./, '');
  // A public suffix is not a publisher identity.
  if (/^(?:co|com|org|net|gov|edu)\.[a-z]{2}$/.test(domain)) return false;
  return host === domain || host.endsWith(`.${domain}`);
}

function directoryUrl(value: unknown, publisher: ReportPublisher) {
  if (typeof value !== 'string' || !onPublisher(value,publisher.website)) return undefined;
  const url = new URL(value);
  return directoryPattern.test(url.pathname) || isBranchPage(url) ? value : undefined;
}

export function readOfficialRetailDirectory(page: Directory, publisher: ReportPublisher, channels: string[],
  locations: string[], observedAt: Date): LocalCompetitor[] {
  if (!directoryUrl(page.url, publisher)) return [];
  const lines = page.markdown.slice(0, 100_000).split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const found: LocalCompetitor[] = [];
  const used = new Set<string>();
  // Some extractors put the publisher's page title on its own line without a Markdown heading.
  const title = addressWords(lines[0]?.split(/\s+[–—-]\s+|\s*\[/)[0] ?? '');
  let pageRole = /^(?:magazalarimiz|our stores|our stockists|stockists)$/.test(title) ? title : '';
  const branch = new URL(page.url);
  const branchNumber = branch.pathname.split('/')[3]?.match(/^\d+/)?.[0];
  const branchHtml = isBranchPage(branch) && channels.includes('franchise') ?
    page.html?.slice(0,600_000).replace(/<(?:script|style)\b[^>]*>[\s\S]*?<\/(?:script|style)>/gi,' ') : undefined;
  const publishedPolicy = [page.markdown.slice(0,100_000), branchHtml ?? ''].join(' ')
    .replace(/<[^>]+>/g,' ').replace(/\s+/g,' ');
  const franchiseBranch = isBranchPage(branch) && !!branchNumber &&
    (branchFranchisePolicy.test(publishedPolicy) || franchisePolicy.test(publishedPolicy) && !franchisePolicyException.test(publishedPolicy));
  if (franchiseBranch && channels.includes('franchise') && branchHtml) {
    const addressLines = [...branchHtml.matchAll(/<div class="address-line">([^]*?)<\/div>/gi)]
      .map(match => match[1].replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').replace(/\s+,/g,',').trim()).filter(Boolean);
    const start = addressLines.findIndex(line => addressWords(line).split(' ')[0] === branchNumber);
    const address = start < 0 ? [] : addressLines.slice(start,start + 3);
    const area = locations.map(value => value.split(' · ')[0]).find(city => address.slice(1).some(line =>
      addressWords(line).startsWith(addressWords(city) + ' ')));
    // When both the explicit franchise policy and the local address are present, the branch is verified.
    if (area && address.length > 1) found.push({ name:publisher.name, url:page.url, location:address.join(', '), area,
      sourceChannel:'franchise', observedAt:observedAt.toISOString(), rating:null, reviews:null, relationshipVerified:true });
  }
  let section = '';
  let sectionDepth = 0;
  const roster = lines.findIndex((line,i) => /^#\s+/.test(line) &&
    locationTypes['physical-store'].test(normalizedText(line)) &&
    lines.slice(i + 1,i + 4).some(description => franchiseDirectoryIntro.test(normalizedText(description))));
  const nextPage = roster < 0 ? -1 : lines.findIndex((line,i) => i > roster && /^#\s+/.test(line));
  for (const [i, line] of lines.entries()) {
    const heading = line.match(/^(?:[*-]\s+)?(#{1,5})\s+([^#].{1,130})$/);
    if (!heading) continue;
    const depth = heading[1].length;
    const name = heading[2].replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/[\*_]/g, '').trim();
    const label = normalizedText(name);
    const rosterBranch = roster >= 0 && i > roster && (nextPage < 0 || i < nextPage) && depth > 1;
    if (rosterBranch && corporateBranch.test(label)) continue;
    if (depth <= sectionDepth) { section = ''; sectionDepth = 0; }
    if (/\b(?:become a|apply to be a|work with us)\b/.test(label)) { pageRole = ''; section = ''; sectionDepth = 0; continue; }
    if (Object.values(locationTypes).some(pattern => pattern.test(label))) { section = label; sectionDepth = depth; continue; }
    const within = lines.slice(i + 1, i + 10);
    const block: string[] = [];
    const addresses: { text: string; addressHeading: boolean }[] = [];
    for (const content of within) {
      if (/^(?:[*-]\s+)?[\[!]/.test(content)) continue;
      const child = content.match(/^(?:[*-]\s+)?(#{1,5})\s+(.+)$/);
      const address = child?.[2] ?? content;
      const addressText = addressWords(address);
      const hasStreet = /\d/.test(addressText) && (streetPattern.test(addressText) || postcodePattern.test(addressText));
      if (child && (child[1].length <= depth || !hasStreet)) break;
      if (hasStreet) addresses.push({ text:address, addressHeading:!!child });
      block.push(address);
    }
    const surrounding = normalizedText(block.join(' '));
    for (const {text, addressHeading} of addresses) {
      const normalizedAddress = addressWords(text);
      const scope = locations.find(area => {
        const city = addressWords(area.split(' · ')[0]);
        if (` ${normalizedAddress} `.includes(` ${city} `)) return true;
        if (rosterBranch) return ` ${addressWords(name)} `.includes(` ${city} `);
        return !addressHeading && block.some(line => addressWords(line) === city || addressWords(line).startsWith(city + ' '));
      })?.split(' · ')[0];
      if (!scope) continue;
      const location = text.slice(0, 240);
      for (const channel of channels) {
        if (channel === 'franchise' && franchiseBranch && found.some(place => place.sourceChannel === channel)) continue;
        if (channel === 'physical-store' && rosterBranch) continue;
        const role = locationTypes[channel as LocationChannel];
        const roleConfirmed = role?.test(`${section || pageRole} ${surrounding}`) || channel === 'franchise' &&
          (rosterBranch || franchiseBranch && normalizedAddress.split(' ')[0] === branchNumber);
        if (!roleConfirmed) continue;
        const key = [channel, normalizedText(name), normalizedText(location)].join('|');
        if (used.has(key)) continue;
        used.add(key);
        found.push({ name, url:page.url, location, area:scope, sourceChannel:channel, observedAt:observedAt.toISOString(),
          rating:null, reviews:null, relationshipVerified:true });
      }
    }
  }
  return found.slice(0, 20);
}

export async function lookupPublisherDirectory(publisher: ReportPublisher | undefined, channels: string[], locations: string[],
  observedAt: Date, budget: ReportBudget, signal: AbortSignal, weekly: boolean, priorDirectoryUrls: string[] = []) {
  const places: LocalCompetitor[] = [];
  const attempts: SourceAttempt[] = [];
  const website = publisher && publicUrl(publisher.website);
  if (!publisher || !website || !onPublisher(website, website) || !channels.length || !locations.length) return { places, attempts };

  const domain = new URL(website).hostname.replace(/^www\./, '');
  const source = 'Official retail directory';
  const note = (status: SourceAttempt['status'], rows = 0, offers = 0, httpStatus?: number, provider = source) =>
    attempts.push({ source:provider, status, rows, offers, ...(httpStatus ? {httpStatus} : {}) });
  const exact = [website, ...priorDirectoryUrls].flatMap(value => directoryUrl(value,publisher) ?? [])
    .filter((url,index,all) => all.findIndex(candidate => canonicalUrl(candidate) === canonicalUrl(url)) === index).slice(0,3);
  const needsHtml = (url: string) => channels.includes('franchise') && isBranchPage(new URL(url));
  const readPublisherPage = async (url: string, findDirectory = false): Promise<Directory | undefined> => {
    const provider = findDirectory ? 'apify~rag-web-browser · publisher navigation' : 'apify~rag-web-browser · official retail page';
    const html = needsHtml(url) && !findDirectory;
    const read = await readCappedActor('apify~rag-web-browser',{
      query:url,maxResults:1,outputFormats:html ? ['markdown','html'] : ['markdown'],
      scrapingTool:'raw-http',maxRequestRetries:0,proxyConfiguration:{useApifyProxy:false},
      ...(html || findDirectory ? {removeElementsCssSelector:'script, style, noscript'} : {}),
    },html ? 0.006 : directoryPageCost,budget,signal,findDirectory ? 13 : 18);
    if (read.status !== 'rows') { note(read.status,0,0,read.httpStatus,provider); return undefined; }
    const row = (read.rows as {crawl?: {httpStatusCode?: number}; metadata?: {url?: string}; markdown?: string; html?: string}[])
      .find(item => canonicalUrl(item?.metadata?.url) === canonicalUrl(url));
    const status = row?.crawl?.httpStatusCode;
    if (status !== 200) { note('request-failed',read.rows.length,0,status,provider); return undefined; }
    if (typeof row?.markdown !== 'string') { note('unparsed',read.rows.length,0,status,provider); return undefined; }
    return {url,markdown:row.markdown,html:row.html};
  };
  const readExact = async (url: string) => {
    const page = await readPublisherPage(url);
    if (!page) return [];
    const found = readOfficialRetailDirectory(page,publisher,channels,locations,observedAt);
    note(found.length ? 'verified' : 'relation-unverified',1,found.length,200,'apify~rag-web-browser · official retail page');
    return found;
  };
  const coversSelection = () => channels.every(channel => locations.every(location => places.some(place =>
    place.sourceChannel === channel && addressWords(place.area) === addressWords(location.split(' · ')[0]))));
  try {
    let pages: Directory[] = [];
    if (!exact.length && budget.remaining >= 2 * directoryPageCost) {
      const home = await readPublisherPage(website,true);
      if (home) {
        const urls = [...home.markdown.slice(0,100_000).matchAll(/\]\((https:\/\/[^ )]+)\)/gi)].flatMap(link => {
          const url = directoryUrl(link[1],publisher);
          return url && !new URL(url).hash ? [url] : [];
        });
        exact.push(...urls.filter((url,index) => urls.findIndex(candidate => canonicalUrl(candidate) === canonicalUrl(url)) === index).slice(0,2));
        note(exact.length ? 'relation-unverified' : 'no-comparable-offers',1,0,200,'apify~rag-web-browser · publisher navigation');
      }
    }
    places.push(...(await Promise.all(exact.map(readExact))).flat());
    if (coversSelection()) return { places, attempts };

    if (!directoryUrl(website, publisher)) {
      const key = process.env.TAVILY_API_KEY;
      if (!key) { note('unconfigured'); return { places, attempts }; }
      if (!budget.reserve(TAVILY_BASIC_USD)) { note('budget'); return { places, attempts }; }
      const response = await fetch('https://api.tavily.com/search', {
        method:'POST', headers:{ Authorization:'Bearer ' + key,'Content-Type':'application/json' }, redirect:'error', signal,
        body:JSON.stringify({ query:`${publisher.name} ${locations.slice(0, 3).map(loc => loc.split(' · ')[0]).join(' ')} official stores dealers stockists franchise mağazalarımız bayilerimiz satış noktaları`,
          include_domains:[domain], search_depth:'basic', auto_parameters:false, include_answer:false, include_raw_content:'markdown', max_results:6 }),
      });
      if (!response.ok) { note('request-failed',0,0,response.status); return { places, attempts }; }
      const payload = await response.json().catch(() => null);
      if (!Array.isArray(payload?.results)) { note('invalid-response'); return { places, attempts }; }
      pages = payload.results.flatMap((item: {url?: unknown; raw_content?: unknown}) => {
        const url = directoryUrl(item?.url, publisher);
        return url ? [{ url, markdown:typeof item.raw_content === 'string' ? item.raw_content : '' }] : [];
      }).filter((page: Directory) => !exact.some(url => canonicalUrl(url) === canonicalUrl(page.url))).slice(0, 3);
    }

    for (const page of pages) places.push(...readOfficialRetailDirectory(page,publisher,channels,locations,observedAt));
    const exactFranchise = pages.find(page => needsHtml(page.url));
    const missingFranchise = exactFranchise && !places.some(place => place.sourceChannel === 'franchise');
    if ((missingFranchise || !weekly && !places.length) && pages.length && !signal.aborted) {
      const page = missingFranchise ? exactFranchise : pages[0];
      places.push(...await readExact(page.url));
    }
    const fallbackUrl = pages[0]?.url ?? exact[0];
    if (!places.length && !weekly && fallbackUrl && !signal.aborted && budget.remaining >= 0.071) {
      const attempt = await readCappedActor('shelvick~smart-page-fetcher',{
        urls:[fallbackUrl],basic:'true',js:'auto',stealth:'false',outputs:['markdown'],runtime_budget_ms:30000,
      },0.071,budget,signal,34);
      for (const item of attempt.rows as {status?: string; response_status?: number; final_url?: string; outputs?: {markdown?: string} }[]) {
        const url = directoryUrl(item?.final_url, publisher);
        if (item?.status === 'success' && item.response_status === 200 && url &&
          canonicalUrl(url) === canonicalUrl(fallbackUrl) && typeof item.outputs?.markdown === 'string') {
          places.push(...readOfficialRetailDirectory({url,markdown:item.outputs.markdown},publisher,channels,locations,observedAt));
        } else note('request-failed',0,0,item?.response_status);
      }
      if (attempt.status !== 'rows') note(attempt.status);
    }
    if (pages.length) note(places.length ? 'verified' : 'relation-unverified', pages.length, places.length);
    else if (!exact.length) note('no-comparable-offers');
  } catch {
    note(signal.aborted ? 'cancelled' : 'request-failed');
  }
  return { places, attempts };
}
