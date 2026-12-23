import type { User } from '@supabase/supabase-js';
import { AccessError, adminClient } from './server-access';
import { readTrialDetails, TRIAL_DETAILS_MESSAGE, TRIAL_DETAILS_REQUIRED } from './trial-details';

export async function activateTrial(user: User, correctedDetails?: unknown) {
  if (!user.email_confirmed_at) throw new AccessError('Verify your email before starting your trial.', 403, 'EMAIL_UNVERIFIED');
  const metadata = user.user_metadata;
  if (metadata.trial_requested !== true) {
    throw new AccessError('Please request a trial on the trial signup page.', 400, 'TRIAL_REQUEST_MISSING');
  }
  const details = readTrialDetails(metadata) ?? readTrialDetails(correctedDetails);
  if (!details) throw new AccessError(TRIAL_DETAILS_MESSAGE, 400, TRIAL_DETAILS_REQUIRED);
  const { data, error } = await adminClient().rpc('activate_compete_trial', {
    p_user_id: user.id, p_full_name: details.full_name, p_company_name: details.company_name,
  }).single<{ credits: number; trial_ends_at: string }>();
  if (error?.code === '23505') throw new AccessError('This company has already used a free trial.', 409, 'TRIAL_ALREADY_USED');
  if (error?.code === 'P0001') throw new AccessError('This account is no longer eligible for a trial.', 409, 'TRIAL_INELIGIBLE');
  if (error || !data) throw new AccessError('Trial activation is temporarily unavailable. Please try again.', 503, 'TRIAL_UNAVAILABLE');
  return { success: true, credits: data.credits, trialEndsAt: data.trial_ends_at };
}
