import { sourceFieldLabels, type FieldCoverage } from '@/src/lib/channel-report-evidence';

const fieldStatus: Record<FieldCoverage['status'],string> = {
  verified:'Verified', partial:'Partially verified', 'not-published':'Publisher reports none',
  'no-match':'No comparable listing in the checked results', 'identity-unverified':'Product variant could not be matched',
  'request-failed':'Source could not be read', budget:'Outside the source budget', unverified:'Unverified',
};

export function auditFieldLine(item: FieldCoverage) {
  const checks = item.checked ? ` (${item.verified}/${item.checked})` : '';
  const none = item.publisherReportsNone && item.status !== 'not-published' ? ` · Publisher reports none for ${item.publisherReportsNone}` : '';
  const issues = item.issues?.filter(issue => issue !== item.status).map(issue => ` · ${fieldStatus[issue]}`).join('') ?? '';
  return `${fieldStatus[item.status]}${checks}${none}${issues}`;
}

export default function SourceFieldCoverage({ fields }: { fields?: FieldCoverage[] }) {
  if (!fields?.length) return null;
  return <details className="my-1 text-xs text-zinc-400">
    <summary className="cursor-pointer text-zinc-300">Fields checked</summary>
    <dl className="ml-3 mt-1 grid gap-1 sm:grid-cols-2">
      {fields.map(item => <div key={item.field}>
        <dt className="inline text-zinc-300">{sourceFieldLabels[item.field]}</dt>
        <dd className="inline"> · {auditFieldLine(item)}
        </dd>
      </div>)}
    </dl>
  </details>;
}
