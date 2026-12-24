export type BrandProduct = { name: string; sku: string; url: string; imageUrl?: string };
export const MAX_BRAND_PRODUCTS = 250;
const fields = {
  name: ['name', 'title', 'productname', 'urunadi', 'urunismi', 'baslik'],
  sku: ['sku', 'id', 'productid', 'variantsku', 'urunkodu', 'stokkodu'],
  url: ['url', 'link', 'producturl', 'productlink', 'urunurl', 'urunlinki', 'urunadresi'],
  imageUrl: ['imageurl', 'imagelink', 'imagesrc', 'image', 'image1', 'mainimage', 'productimage', 'resim', 'resim1', 'resimurl', 'resimlinki', 'gorsel', 'gorselurl', 'gorsellinki'],
};

function bounded(value: unknown, limit: number) {
  return typeof value === 'string' && value.trim().length <= limit ? value.trim() : '';
}

function validUrl(value: string) {
  try {
    const link = new URL(value);
    return ['http:', 'https:'].includes(link.protocol) && link.hostname.includes('.') && !link.username && !link.password;
  } catch { return false; }
}

export function validateBrandCatalog(input: unknown): BrandProduct[] {
  if (!Array.isArray(input) || input.length > MAX_BRAND_PRODUCTS) throw new Error(`Add up to ${MAX_BRAND_PRODUCTS} products per brand.`);
  return input.map((item: Partial<BrandProduct> | null, index) => {
    const name = bounded(item?.name, 200);
    const sku = bounded(item?.sku, 100);
    const url = bounded(item?.url, 500);
    const imageUrl = bounded(item?.imageUrl, 2048);
    if (!name || (item?.sku && !sku) || (item?.url && !url)) throw new Error(`Check the name, SKU and link for product ${index + 1}.`);
    if (url && !validUrl(url)) throw new Error(`Enter a valid product link for product ${index + 1}.`);
    if (item?.imageUrl && (!imageUrl || !validUrl(imageUrl))) throw new Error(`Enter a valid image link for product ${index + 1}.`);
    return { name, sku, url, ...(imageUrl ? { imageUrl } : {}) };
  });
}

function fieldName(label: string) {
  return label.replace(/^g:/i, '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ı/g, 'i').replace(/[^a-z0-9]/g, '');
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
  const columns = header.map(fieldName);
  const indexOf = (names: string[]) => names.map(name => columns.indexOf(name)).find(index => index >= 0) ?? -1;
  const name = indexOf(fields.name);
  const sku = indexOf(fields.sku);
  const url = indexOf(fields.url);
  const image = indexOf(fields.imageUrl);
  if (name < 0 || !rows.length) throw new Error('Use a CSV with a name or title column and at least one product.');
  return validateBrandCatalog(rows.map(row => ({ name: row[name], sku: row[sku] ?? '', url: row[url] ?? '', imageUrl: row[image] ?? '' })));
}

export function parseBrandCatalogXml(source: string) {
  if (/<!doctype/i.test(source)) throw new Error('Use an XML feed without a document type declaration.');
  const document = new DOMParser().parseFromString(source, 'application/xml');
  if (document.getElementsByTagName('parsererror').length) throw new Error('This XML feed could not be read.');
  const entries = Array.from(document.getElementsByTagName('*')).filter(element => ['item', 'product'].includes(element.localName.toLowerCase()));
  if (!entries.length) throw new Error('The XML feed needs at least one item or product element.');
  const field = (item: Element, names: string[]) => Array.from(item.children)
    .find(element => names.includes(fieldName(element.localName)))?.textContent?.trim() ?? '';
  return validateBrandCatalog(entries.map(item => ({
    name: field(item, fields.name), sku: field(item, fields.sku), url: field(item, fields.url), imageUrl: field(item, fields.imageUrl),
  })));
}
