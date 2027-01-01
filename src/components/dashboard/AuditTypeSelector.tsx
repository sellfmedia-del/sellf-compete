import { Link2, Lightbulb, Package } from 'lucide-react';
import type { AuditTargetKind } from '@/src/lib/audit-markets';

const choices = [
  {id:'saved',label:'Choose a saved product',icon:Package},
  {id:'product',label:'Enter a product link',icon:Link2},
  {id:'idea',label:'Explore a product idea',icon:Lightbulb},
] as const;

export default function AuditTypeSelector({onSelect}: {onSelect:(type:AuditTargetKind) => void}) {
  return <div className="mx-auto grid max-w-4xl gap-4 sm:grid-cols-3">
    {choices.map(({id,label,icon:Icon}) => <button key={id} type="button" onClick={() => onSelect(id)}
      className="group flex min-h-32 items-center gap-4 rounded-2xl border border-zinc-800 bg-zinc-900/40 px-5 py-4 text-left hover:border-orange-500/60 focus-visible:outline-2 focus-visible:outline-orange-400">
      <Icon size={28} className="shrink-0 text-orange-300" aria-hidden="true" />
      <span className="font-semibold text-white">{label}</span>
    </button>)}
  </div>;
}
