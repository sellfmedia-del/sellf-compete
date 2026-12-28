'use client';

import { useState } from 'react';
import { auditChannels, findAuditMarket, type AuditFormData, type AuditType } from '@/src/lib/audit-markets';
import type { Brand } from '@/src/lib/brand-workspace';
import { useBrandWorkspace } from './BrandWorkspaceProvider';
import AuditInputForm from './AuditInputForm';
import AuditTypeSelector from './AuditTypeSelector';

export default function AuditMarketPreview() {
  const workspace = useBrandWorkspace()?.state;
  const brand = workspace?.brands.find(item => item.id === workspace.selectedId);
  return <PreviewForm key={`${brand?.id ?? ''}:${brand?.details.market ?? ''}`} brand={brand} />;
}

function PreviewForm({ brand }: { brand?: Brand }) {
  const [type, setType] = useState<AuditType | null>(null);
  const [sample, setSample] = useState<AuditFormData | null>(null);
  const market = findAuditMarket(sample?.market);
  return (
    <section className="space-y-5">
      <h2 className="text-2xl font-bold text-white">New Audit</h2>
      <p className="text-sm text-zinc-400">Choose a market and channel to see what the form submits. This preview uses example brands and does not run an audit.</p>
      {type ? <AuditInputForm type={type} primaryMarket={brand?.details.market} brand={brand} demo isLoading={false} onBack={() => {
        setType(null);
        setSample(null);
      }} onStart={setSample} /> : <AuditTypeSelector onSelect={setType} />}
      {sample && market && <p role="status" className="text-sm text-orange-300">
        Audit request for {market.label} · {auditChannels(market).find(channel => channel.id === sample.platform)?.label}
      </p>}
    </section>
  );
}
