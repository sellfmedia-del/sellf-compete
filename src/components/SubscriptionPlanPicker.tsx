import { SUBSCRIPTION_PLANS, type SubscriptionTier } from '@/src/lib/payment-policy';

export default function SubscriptionPlanPicker({ value, onChange, disabled }: {
  value: SubscriptionTier;
  onChange: (value: SubscriptionTier) => void;
  disabled?: boolean;
}) {
  return (
    <fieldset disabled={disabled}>
      <legend className="mb-3 text-sm font-semibold text-zinc-200">Choose a monthly plan</legend>
      <div className="grid grid-cols-2 gap-3">
        {(['essential', 'pro'] as const).map(tier => {
          const plan = SUBSCRIPTION_PLANS[tier];
          return (
            <label key={tier} className="cursor-pointer rounded-2xl border border-zinc-700 bg-zinc-950 p-3 text-zinc-200 has-checked:border-orange-400 has-checked:bg-orange-500/10 has-disabled:cursor-default has-disabled:opacity-70 sm:p-4">
              <span className="flex items-center gap-2 text-sm font-semibold">
                <input type="radio" name="subscription-plan" value={tier} checked={value === tier}
                  onChange={() => onChange(tier)} className="accent-orange-500" />
                {plan.title}
              </span>
              <span className="mt-2 block text-lg font-bold text-white">{'$'}{plan.monthlyPrice}<span className="pl-1 text-xs font-normal text-zinc-400">/ month</span></span>
            </label>
          );
        })}
      </div>
      <p className="mt-2 text-xs text-zinc-400">Each subscription covers one brand.</p>
    </fieldset>
  );
}
