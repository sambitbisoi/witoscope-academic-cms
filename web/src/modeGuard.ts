// Real-mode guard (Sambit, 17 Dec 2026): `vite --mode real` must talk to the real Supabase project. Without
// web/.env.real.local Vite silently falls back to .env.local (the local database), so a "real" screen would show local data.
/** True when the URL points at this Mac (localhost, 127.x, ::1, 0.0.0.0) or is missing. */
export function isLocalSupabaseUrl(url: string | undefined | null): boolean {
  if (!url) return true;
  let host: string;
  try { host = new URL(url).hostname.toLowerCase(); } catch { return true; }
  return host === 'localhost' || host.endsWith('.localhost') || /^127\./.test(host) || host === '[::1]' || host === '::1' || host === '0.0.0.0';
}

/** The refusal text for real mode with a local (or missing) address; null when fine. */
export function realModeProblem(mode: string, url: string | undefined | null): string | null {
  if (mode !== 'real' || !isLocalSupabaseUrl(url)) return null;
  return `Real mode, but VITE_SUPABASE_URL is ${url ? `a local address (${url})` : 'not set'}. Copy web/.env.real.local from the main checkout; refusing to start.`;
}
