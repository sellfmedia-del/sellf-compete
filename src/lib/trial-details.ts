export const TRIAL_NAME_MAX_LENGTH = 200;
export const TRIAL_DETAILS_REQUIRED = 'TRIAL_DETAILS_REQUIRED';
export const TRIAL_DETAILS_MESSAGE = `Enter your full name and company name, up to ${TRIAL_NAME_MAX_LENGTH} characters each.`;

export type TrialDetails = { full_name: string; company_name: string };

export function readTrialDetails(value: unknown): TrialDetails | null {
  if (!value || typeof value !== 'object') return null;
  const details = value as Record<string, unknown>;
  const fullName = typeof details.full_name === 'string' ? details.full_name.trim() : '';
  const companyName = typeof details.company_name === 'string' ? details.company_name.trim() : '';
  if (!fullName || !companyName || fullName.length > TRIAL_NAME_MAX_LENGTH || companyName.length > TRIAL_NAME_MAX_LENGTH) {
    return null;
  }
  return { full_name: fullName, company_name: companyName };
}
