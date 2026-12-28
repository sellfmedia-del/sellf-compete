export const WEEKLY_ATTEMPT_USD = 0.03;
export const SINGLE_REPORT_USD = 0.60;
export const TAVILY_BASIC_USD = 0.008;
const microsPerDollar = 1_000_000;

export class ReportBudget {
  private remainingMicros: number;
  private readonly startingMicros: number;

  constructor(maximum: number) {
    this.startingMicros = Math.round(maximum * microsPerDollar);
    this.remainingMicros = this.startingMicros;
  }

  get remaining() { return this.remainingMicros / microsPerDollar; }
  get reserved() { return (this.startingMicros - this.remainingMicros) / microsPerDollar; }

  reserve(dollars: number) {
    if (!Number.isFinite(dollars) || dollars <= 0) return false;
    const micros = Math.ceil(dollars * microsPerDollar - 1e-8);
    if (micros > this.remainingMicros) return false;
    this.remainingMicros -= micros;
    return true;
  }
}

export async function runCappedActor(actor: string, input: object, dollars: number, budget: ReportBudget,
  signal: AbortSignal, seconds: number): Promise<unknown[]> {
  const key = process.env.APIFY_API_TOKEN;
  if (!key || signal.aborted || !budget.reserve(dollars)) return [];
  const options = new URLSearchParams({
    maxTotalChargeUsd: String(dollars), timeout: String(seconds),
    restartOnError: 'false', forcePermissionLevel: 'LIMITED_PERMISSIONS',
  });
  try {
    const response = await fetch(`https://api.apify.com/v2/acts/${actor}/run-sync-get-dataset-items?${options}`, {
      method:'POST', redirect:'error', headers:{ Authorization:'Bearer ' + key, 'Content-Type':'application/json' },
      body:JSON.stringify(input), signal,
    });
    if (!response.ok) {
      console.warn('Competition source request failed', { source:actor,status:response.status });
      return [];
    }
    const rows: unknown = await response.json();
    return Array.isArray(rows) ? rows.slice(0, 200) : [];
  } catch {
    console.warn('Competition source did not respond', { source:actor,timedOut:signal.aborted });
    return [];
  }
}

// Flash-Lite, with minimal thinking. The reservation includes the maximum input and response.
// Reject oversized prompts instead of silently dropping parts of a user-provided document.
export async function generateReportContent(genAI: import('@google/generative-ai').GoogleGenerativeAI,
  prompt: string, budget: ReportBudget) {
  const maxOutputTokens = 8192;
  const maxInputTokens = 250_000;
  if (Buffer.byteLength(prompt, 'utf8') > maxInputTokens || !budget.reserve(0.076)) {
    throw new Error('The report input exceeds the supported budget. Use a shorter reference document.');
  }
  const generationConfig = { maxOutputTokens, responseMimeType:'application/json', thinkingConfig:{ thinkingLevel:'minimal' } };
  const model = genAI.getGenerativeModel({ model:'gemini-3.1-flash-lite', generationConfig });
  return model.generateContent(prompt, { timeout:25_000 });
}
