import type { User } from '@supabase/supabase-js';
import { AccessError, adminClient } from './server-access';

export async function activateTrial(user: User) {
  if (!user.email_confirmed_at) throw new AccessError('Verify your email before starting your trial.', 403, 'EMAIL_UNVERIFIED');
  const metadata = user.user_metadata;
  const fullName = typeof metadata.full_name === 'string' ? metadata.full_name.trim() : '';
  const companyName = typeof metadata.company_name === 'string' ? metadata.company_name.trim() : '';
  if (metadata.trial_requested !== true || !fullName || fullName.length > 200 || !companyName || companyName.length > 200) {
    throw new AccessError('Please provide your name and company on the trial signup page.', 400, 'TRIAL_REQUEST_MISSING');
  }
  const { data, error } = await adminClient().rpc('activate_compete_trial', {
    p_user_id: user.id, p_full_name: fullName, p_company_name: companyName,
  }).single<{ credits: number; trial_ends_at: string }>();
  if (error?.code === '23505') throw new AccessError('This company has already used a free trial.', 409, 'TRIAL_ALREADY_USED');
  if (error?.code === 'P0001') throw new AccessError('This account is no longer eligible for a trial.', 409, 'TRIAL_INELIGIBLE');
  if (error || !data) throw new AccessError('Trial activation is temporarily unavailable. Please try again.', 503, 'TRIAL_UNAVAILABLE');
  return { success: true, credits: data.credits, trialEndsAt: data.trial_ends_at };
}
