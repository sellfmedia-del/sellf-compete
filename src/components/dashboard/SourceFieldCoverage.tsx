import { sourceFieldLabels, type FieldCoverage } from '@/src/lib/channel-report-evidence';

const fieldStatus: Record<FieldCoverage['status'],string> = {
  verified:'Verified', partial:'Partially verified', 'not-published':'Publisher reports none',
  'no-match':'No comparable listing in the checked results', 'identity-unverified':'Product variant could not be matched',
  'request-failed':'Source could not be read', budget:'Outside the source budget', unverified:'Unverified',
};

const trFields: Record<FieldCoverage['field'],string> = {
  price:'Fiyat',stock:'Stok',sales:'Yayımlanan satış adedi',rank:'Resmî çok satan sırası',rating:'Puan',
  'review-count':'Yayımlanmış puan veya yorum sayısı','positive-reviews':'Yüksek puanlı yazılı yorumlar',
  'critical-reviews':'Düşük puanlı yazılı yorumlar',promotions:'Yayımlanmış kampanya veya kuponlar',
  address:'Şube adresi',affiliation:'Resmî şube bağlantısı',
};
const trStatus: Record<FieldCoverage['status'],string> = {
  verified:'Doğrulandı',partial:'Kısmen doğrulandı','not-published':'Kaynak, ilgili veri olmadığını bildiriyor',
  'no-match':'İncelenen sonuçlarda karşılaştırılabilir ilan yok','identity-unverified':'Ürün varyantı eşleştirilemedi',
  'request-failed':'Kaynak okunamadı',budget:'Kaynak bütçesi dışında',unverified:'Doğrulanamadı',
};

export function auditFieldLabel(field: FieldCoverage['field'], tr = false) {
  return tr ? trFields[field] : sourceFieldLabels[field];
}

export function auditFieldLine(item: FieldCoverage, tr = false) {
  const labels = tr ? trStatus : fieldStatus;
  const checks = item.checked ? ` (${item.verified}/${item.checked})` : '';
  const none = item.publisherReportsNone && item.status !== 'not-published' ? (tr ? ` · Kaynak, ${item.publisherReportsNone} kayıtta ilgili veri olmadığını bildiriyor` : ` · Publisher reports none for ${item.publisherReportsNone}`) : '';
  const issues = item.issues?.filter(issue => issue !== item.status).map(issue => ` · ${labels[issue]}`).join('') ?? '';
  return `${labels[item.status]}${checks}${none}${issues}`;
}

export default function SourceFieldCoverage({ fields, tr = false }: { fields?: FieldCoverage[]; tr?: boolean }) {
  if (!fields?.length) return null;
  return <details className="my-1 text-xs text-zinc-400">
    <summary className="cursor-pointer text-zinc-300">{tr ? 'Kontrol edilen alanlar' : 'Fields checked'}</summary>
    <dl className="ml-3 mt-1 grid gap-1 sm:grid-cols-2">
      {fields.map(item => <div key={item.field}>
        <dt className="inline text-zinc-300">{auditFieldLabel(item.field,tr)}</dt>
        <dd className="inline"> · {auditFieldLine(item,tr)}
        </dd>
      </div>)}
    </dl>
  </details>;
}
