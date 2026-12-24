export function publicUrl(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 2000) return null;
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase().replace(/\.$/, '');
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.port && !['80', '443'].includes(url.port)) return null;
    if (!host.includes('.') || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.localhost') || host.includes(':') || /^\d+(\.\d+){3}$/.test(host)) return null;
    return url.toString();
  } catch { return null; }
}

export const AMAZON_MARKETPLACES: Readonly<Record<string, string>> = {
  US: 'amazon.com', CA: 'amazon.ca', MX: 'amazon.com.mx', BR: 'amazon.com.br', GB: 'amazon.co.uk',
  IE: 'amazon.ie', DE: 'amazon.de', FR: 'amazon.fr', IT: 'amazon.it', ES: 'amazon.es', NL: 'amazon.nl',
  SE: 'amazon.se', PL: 'amazon.pl', BE: 'amazon.com.be', TR: 'amazon.com.tr', AE: 'amazon.ae',
  SA: 'amazon.sa', EG: 'amazon.eg', IN: 'amazon.in', JP: 'amazon.co.jp', AU: 'amazon.com.au',
  SG: 'amazon.sg', ZA: 'amazon.co.za',
};
const AMAZON_HOSTS = new Set(Object.values(AMAZON_MARKETPLACES));

export function amazonMarketplace(value: string): string | null {
  const safeUrl = publicUrl(value);
  if (!safeUrl) return null;
  const host = new URL(safeUrl).hostname.replace(/^www\./, '').replace(/\.$/, '');
  return AMAZON_HOSTS.has(host) ? host : null;
}

export function validateArenaInput(body: Record<string, unknown>) {
  const platform = typeof body.platform === 'string' ? body.platform.toLowerCase() : '';
  const productLink = typeof body.productLink === 'string' ? body.productLink.trim() : '';
  const category = typeof body.category === 'string' ? body.category.trim() : '';
  if (!['trendyol', 'amazon', 'website'].includes(platform) || !productLink || productLink.length > 2000 || !category || category.length > 500) throw new Error('Please select a platform and provide a target and category.');
  if (!publicUrl(productLink)) throw new Error('Please enter a valid public product or website URL.');
  const brands = body.competitorBrands ?? [];
  const products = body.competitorProducts ?? [];
  if (!Array.isArray(brands) || brands.length > 5 || brands.some(v => typeof v !== 'string' || v.length > 300)) throw new Error('Enter up to 5 competitor brands.');
  if (!Array.isArray(products) || products.length > 5 || products.some(v => !publicUrl(v))) throw new Error('Enter up to 5 valid public competitor URLs.');
  return { productLink, category, platform, competitorBrands: brands as string[], competitorProducts: [...new Set(products as string[])] };
}
