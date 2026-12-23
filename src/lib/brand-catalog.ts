export type BrandProduct = { name: string; sku: string; url: string };
export const MAX_BRAND_PRODUCTS = 250;

function bounded(value: unknown, limit: number) {
  return typeof value === 'string' && value.trim().length <= limit ? value.trim() : '';
}

export function validateBrandCatalog(input: unknown): BrandProduct[] {
  if (!Array.isArray(input) || input.length > MAX_BRAND_PRODUCTS) throw new Error(`Add up to ${MAX_BRAND_PRODUCTS} products per brand.`);
  return input.map((item: Partial<BrandProduct> | null, index) => {
    const name = bounded(item?.name, 200);
    const sku = bounded(item?.sku, 100);
    const url = bounded(item?.url, 500);
    if (!name || (item?.sku && !sku) || (item?.url && !url)) throw new Error(`Check the name, SKU and link for product ${index + 1}.`);
    if (url) {
      try {
        const link = new URL(url);
        if (!['http:', 'https:'].includes(link.protocol) || !link.hostname.includes('.') || link.username || link.password) throw new Error();
      } catch { throw new Error(`Enter a valid product link for product ${index + 1}.`); }
    }
    return { name, sku, url };
  });
}

function readCsv(source: string) {
  const text = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const header = text.split('\n', 1)[0];
  const separator = header.includes('\t') ? '\t' : header.includes(';') && !header.includes(',') ? ';' : ',';
  const rows: string[][] = [];
  let fields: string[] = [];
  let cell = '';
  let quoted = false;
  for (let index = 0; index < text.length; index++) {
    const character = text[index];
    if (character === '"') {
      if (quoted && text[index + 1] === '"') { cell += '"'; index++; }
      else quoted = !quoted;
    } else if (!quoted && (character === separator || character === '\n')) {
      fields.push(cell.trim());
      cell = '';
      if (character === '\n') { rows.push(fields); fields = []; }
    } else {
      cell += character;
    }
  }
  if (quoted) throw new Error('A quoted CSV field is incomplete.');
  if (fields.length || cell) rows.push([...fields, cell.trim()]);
  return rows.filter(row => row.some(Boolean));
}

export function parseBrandCatalogCsv(source: string) {
  const [header = [], ...rows] = readCsv(source);
  const columns = header.map(name => name.toLowerCase());
  const name = columns.findIndex(column => ['name', 'product_name', 'title'].includes(column));
  const sku = columns.findIndex(column => ['sku', 'id'].includes(column));
  const url = columns.findIndex(column => ['url', 'link', 'product_url'].includes(column));
  if (name < 0 || !rows.length) throw new Error('Use a CSV with a name or title column and at least one product.');
  return validateBrandCatalog(rows.map(row => ({ name: row[name], sku: row[sku] ?? '', url: row[url] ?? '' })));
}

export function parseBrandCatalogXml(source: string) {
  if (/<!doctype/i.test(source)) throw new Error('Use an XML feed without a document type declaration.');
  const document = new DOMParser().parseFromString(source, 'application/xml');
  if (document.getElementsByTagName('parsererror').length) throw new Error('This XML feed could not be read.');
  const entries = Array.from(document.getElementsByTagName('*')).filter(element => ['item', 'product'].includes(element.localName.toLowerCase()));
  if (!entries.length) throw new Error('The XML feed needs at least one item or product element.');
  const field = (item: Element, names: string[]) => Array.from(item.children)
    .find(element => names.includes(element.localName.toLowerCase()))?.textContent?.trim() ?? '';
  return validateBrandCatalog(entries.map(item => ({
    name: field(item, ['name', 'title']), sku: field(item, ['sku', 'id']), url: field(item, ['url', 'link']),
  })));
}
