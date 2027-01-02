import { ChartNoAxesCombined, ListChecks } from 'lucide-react';
import { auditFieldLabel, auditFieldLine } from './SourceFieldCoverage';
import type { AuditObjective } from '@/src/lib/audit-objectives';
import type { SourceField } from '@/src/lib/channel-report-evidence';
import { AUDIT_OBJECTIVES } from '@/src/lib/audit-objectives';
import type { AuditDecisionEvidence, AuditRoadmapStep } from '@/src/lib/audit-decisions';
import type { QuickAuditDetails } from '@/src/types/audit';
import { panel, ProductSource } from './competition-report-ui';

function copy(details: QuickAuditDetails) {
  const tr = details.locale === 'tr';
  const t = (en: string, turkish: string) => tr ? turkish : en;
  return {
    tr,t,channel:(id: string) => details.channels.find(item => item.channel === id)?.label ?? id,
    objective:t('Audit objective','Analiz amacı'),priority:t('Priority channel','Öncelikli kanal'),
    findings:t('Priority findings','Öncelikli bulgular'),roadmap:t('7- and 30-day roadmap','7 ve 30 günlük yol haritası'),
    firstWeek:t('First 7 days','İlk 7 gün'),firstMonth:t('By day 30','30. güne kadar'),
    measurement:t('Observation','Ölçüm ve gözlem'),interpretation:t('Interpretation','Yorum'),
    hypothesis:t('Hypothesis to test','Test edilecek varsayım'),sources:t('Sources','Kaynaklar'),
    metric:t('Metric','Başarı metriği'),baseline:t('Baseline','Başlangıç ölçümü'),decision:t('Decision rule','Karar kuralı'),
    supported:t('Supported observation','Desteklenen gözlem'),indicative:t('Indicative evidence','Sınırlı kanıt'),
    coverageGap:t('Evidence needed for this objective','Bu amaç için gereken kanıt'),
    noFinding:t('The available evidence supports gathering a baseline for this objective.',
      'Mevcut kanıt, bu amaç için önce başlangıç ölçümü alınmasını destekliyor.'),
  };
}

function sourceLine(item: AuditDecisionEvidence, labels: ReturnType<typeof copy>) {
  const date = item.observedAt?.slice(0,10) ?? (item.url ? labels.t('Observation date unavailable','Gözlem tarihi kaydedilmedi') : '');
  return [item.value,date].filter(Boolean).join(' · ');
}

const objectiveFields: Record<AuditObjective,SourceField[]> = {
  revenue:['price','promotions'],margin:['price','promotions'],reviews:['positive-reviews','critical-reviews'],
  visibility:['rank'],'market-entry':['sales','rank','price'],
};

function objectiveCoverageGap(details: QuickAuditDetails, labels: ReturnType<typeof copy>) {
  const plan = details.decisionPlan;
  const gap = plan?.evidenceGap;
  if (!plan || !gap) return [];
  const channel = details.channels.find(item => item.channel === gap.channel);
  const fields = (channel?.fields ?? []).filter(item =>
    objectiveFields[plan.objective].includes(item.field) && item.status !== 'verified');
  return [
    [labels.channel(gap.channel),gap.detail].filter(Boolean).join(' · '),
    ...fields.map(item => `${auditFieldLabel(item.field,labels.tr)} · ${auditFieldLine(item,labels.tr)}`),
  ];
}

export function auditDecisionWordSections(details: QuickAuditDetails) {
  const plan = details.decisionPlan;
  if (!plan) return [];
  const labels = copy(details);
  const gap = objectiveCoverageGap(details,labels);
  const steps = (items: AuditRoadmapStep[]) => items.flatMap(item => [
    ...(item.findingId ? [plan.findings.find(finding => finding.id === item.findingId)?.title ?? ''].filter(Boolean) : []),
    [labels.channel(item.channel),item.action].filter(Boolean).join(' · '),
    `${labels.metric} · ${item.metric}`,`${labels.baseline} · ${item.baseline}`,`${labels.decision} · ${item.decision}`,
  ]);
  return [
    {title:labels.objective,lines:[AUDIT_OBJECTIVES[plan.objective][labels.tr ? 'tr' : 'en'],
      ...(plan.priorityChannel ? [`${labels.priority} · ${labels.channel(plan.priorityChannel)}`] : [])]},
    ...(gap.length ? [{title:labels.coverageGap,lines:gap}] : []),
    {title:labels.findings,lines:plan.findings.length ? plan.findings.flatMap(item => [
      item.title,`${labels.channel(item.channel)} · ${item.product} · ${labels.tr ? 'Pazar' : 'Market'} ${details.selection.market}`,
      item.confidence === 'supported' ? labels.supported : labels.indicative,
      `${labels.measurement} · ${item.observation}`,`${labels.interpretation} · ${item.interpretation}`,`${labels.hypothesis} · ${item.hypothesis}`,
      ...item.evidence.flatMap(source => [`${source.source} · ${sourceLine(source,labels)}`,...(source.url ? [source.url] : [])]),
    ]) : [labels.noFinding]},
    {title:labels.roadmap,lines:[labels.firstWeek,...steps(plan.roadmap.firstWeek),labels.firstMonth,...steps(plan.roadmap.firstMonth)]},
  ];
}

export default function AuditDecisionPanel({details}: {details: QuickAuditDetails}) {
  const plan = details.decisionPlan;
  if (!plan) return null;
  const labels = copy(details);
  const gap = objectiveCoverageGap(details,labels);
  const phases = [{title:labels.firstWeek, steps:plan.roadmap.firstWeek},{title:labels.firstMonth,steps:plan.roadmap.firstMonth}];
  return <div className="space-y-5" lang={labels.tr ? 'tr' : 'en'}>
    <section className={panel} aria-labelledby="audit-objective-heading">
      <p className="text-sm text-orange-200">{labels.objective}</p>
      <h3 id="audit-objective-heading" className="mt-1 text-2xl font-bold">{AUDIT_OBJECTIVES[plan.objective][labels.tr ? 'tr' : 'en']}</h3>
      {plan.priorityChannel && <p className="mt-2 text-sm text-zinc-300">{labels.priority} · {labels.channel(plan.priorityChannel)}</p>}
      {!!gap.length && <div className="mt-3 rounded-lg border border-amber-900/70 bg-amber-950/20 p-3 text-sm text-amber-100">
        <h4 className="font-semibold">{labels.coverageGap}</h4>
        {gap.map(line => <p className="mt-1" key={line}>{line}</p>)}
      </div>}
      <h4 className="mb-3 mt-5 flex items-center gap-2 font-semibold"><ChartNoAxesCombined aria-hidden size={18} />{labels.findings}</h4>
      {plan.findings.length ? <div className="grid gap-3 lg:grid-cols-3">{plan.findings.map(item =>
        <article className="min-w-0 space-y-3 rounded-xl border border-zinc-800 bg-zinc-950/50 p-4" key={item.id} id={`audit-finding-${item.id}`}>
          <div className="space-y-1">
            <p className="text-xs text-zinc-400">{[labels.channel(item.channel),item.product,details.selection.market].filter(Boolean).join(' · ')}</p>
            <h5 className="font-semibold text-white">{item.title}</h5>
            <p className="text-xs text-orange-200">{item.confidence === 'supported' ? labels.supported : labels.indicative}</p>
          </div>
          <dl className="space-y-2 text-sm">
            <div><dt className="font-medium">{labels.measurement}</dt><dd className="text-zinc-300">{item.observation}</dd></div>
            <div><dt className="font-medium">{labels.interpretation}</dt><dd className="text-zinc-300">{item.interpretation}</dd></div>
            <div><dt className="font-medium">{labels.hypothesis}</dt><dd className="text-zinc-300">{item.hypothesis}</dd></div>
          </dl>
          <details className="border-t border-zinc-800 pt-2 text-sm">
            <summary className="cursor-pointer font-medium">{labels.sources} ({item.evidence.length})</summary>
            <ul className="mt-2 space-y-2">{item.evidence.map((source,index) => <li key={`${source.url ?? source.source}-${index}`}>
              {source.url ? <ProductSource url={source.url}>{source.source}</ProductSource> : <p>{source.source}</p>}
              <p className="text-xs text-zinc-400">{sourceLine(source,labels)}</p>
            </li>)}</ul>
          </details>
        </article>)}</div> : <p className="text-sm text-zinc-300">{labels.noFinding}</p>}
    </section>
    <section className={panel} aria-labelledby="audit-roadmap-heading">
      <h3 id="audit-roadmap-heading" className="mb-4 flex items-center gap-2 text-lg font-semibold"><ListChecks aria-hidden size={19} />{labels.roadmap}</h3>
      <div className="grid gap-3 md:grid-cols-2">{phases.map(phase => <section className="min-w-0 rounded-xl border border-zinc-800 p-4" key={phase.title}>
        <h4 className="mb-2 font-semibold text-orange-200">{phase.title}</h4>
        <ol className="divide-y divide-zinc-800">{phase.steps.map((step,index) => {
          const finding = plan.findings.find(item => item.id === step.findingId);
          return <li className="space-y-2 py-3 text-sm" key={step.findingId ?? index}>
            {finding && <a className="font-semibold underline underline-offset-2" href={`#audit-finding-${finding.id}`}>{finding.title}</a>}
            {step.channel && <p className="text-xs text-zinc-400">{labels.channel(step.channel)}</p>}
            <p className="text-zinc-200">{step.action}</p>
            <dl className="space-y-2 text-zinc-300">
              <div><dt className="font-medium text-zinc-100">{labels.metric}</dt><dd>{step.metric}</dd></div>
              <div><dt className="font-medium text-zinc-100">{labels.baseline}</dt><dd>{step.baseline}</dd></div>
              <div><dt className="font-medium text-zinc-100">{labels.decision}</dt><dd>{step.decision}</dd></div>
            </dl>
          </li>;
        })}</ol>
      </section>)}</div>
    </section>
  </div>;
}
