export function previewIsReadOnly() {
  return process.env.VERCEL_ENV === 'preview' || process.env.COMPETE_UI_REVIEW === '1';
}
