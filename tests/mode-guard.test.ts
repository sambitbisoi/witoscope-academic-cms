import { describe, expect, it } from 'vitest';
import { isLocalSupabaseUrl, realModeProblem } from '../web/src/modeGuard';

describe('real-mode guard (17 Dec 2026)', () => {
  it('treats this Mac and a missing address as local', () => {
    for (const u of ['http://127.0.0.1:55421', 'http://localhost:55421', 'http://[::1]:55421', 'http://0.0.0.0:1', 'http://api.localhost', '', undefined, 'not a url'])
      expect(isLocalSupabaseUrl(u)).toBe(true);
    expect(isLocalSupabaseUrl('https://abcdefgh.supabase.co')).toBe(false);
  });
  it('refuses only real mode with a local address', () => {
    expect(realModeProblem('real', 'http://127.0.0.1:55421')).toMatch(/Real mode, but VITE_SUPABASE_URL is a local address .*\.env\.real\.local/);
    expect(realModeProblem('real', undefined)).toMatch(/not set/);
    expect(realModeProblem('real', 'https://abcdefgh.supabase.co')).toBeNull();
    expect(realModeProblem('development', 'http://127.0.0.1:55421')).toBeNull();
    expect(realModeProblem('production', 'https://abcdefgh.supabase.co')).toBeNull();
  });
});
