import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const STORAGE_KEY_URL = 'lokride_runtime_supabase_url';
const STORAGE_KEY_ANON = 'lokride_runtime_supabase_anon';

/**
 * Rejects privileged server keys in the browser client:
 *  - Legacy JWTs with role === "service_role"
 *  - Modern Supabase secret keys prefixed with "sb_secret_"
 */
export function isForbiddenClientKey(key: string): boolean {
  const trimmed = key.trim();
  if (/^sb_secret_/i.test(trimmed)) return true;

  const parts = trimmed.split('.');
  if (parts.length === 3) {
    try {
      const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
      const decoded = JSON.parse(atob(base64)) as { role?: string };
      if (decoded.role === 'service_role') return true;
    } catch {
      // Not a decodable JWT; allow publishable keys like sb_publishable_...
    }
  }
  return false;
}

export function getSupabaseConfig(): {
  url: string;
  anonKey: string;
  source: 'env' | 'session' | 'missing';
} {
  const env = import.meta.env as Record<string, string | undefined>;
  const envUrl = (env.VITE_SUPABASE_URL ?? env.NEXT_PUBLIC_SUPABASE_URL ?? '').trim();
  const envKey = (
    env.VITE_SUPABASE_ANON_KEY ??
    env.VITE_SUPABASE_PUBLISHABLE_KEY ??
    env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??
    env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??
    ''
  ).trim();

  if (envUrl && envKey && !envUrl.includes('your-project-ref')) {
    return { url: envUrl, anonKey: envKey, source: 'env' };
  }

  try {
    const sessionUrl = sessionStorage.getItem(STORAGE_KEY_URL)?.trim() ?? '';
    const sessionAnon = sessionStorage.getItem(STORAGE_KEY_ANON)?.trim() ?? '';
    if (sessionUrl && sessionAnon) {
      return { url: sessionUrl, anonKey: sessionAnon, source: 'session' };
    }
  } catch {
    // ignore storage errors
  }

  return { url: '', anonKey: '', source: 'missing' };
}

let cachedClient: SupabaseClient | null = null;
let cachedKey = '';

export function getSupabaseClient(): SupabaseClient | null {
  const config = getSupabaseConfig();
  if (!config.url || !config.anonKey) {
    cachedClient = null;
    cachedKey = '';
    return null;
  }

  if (isForbiddenClientKey(config.anonKey)) {
    cachedClient = null;
    cachedKey = '';
    return null;
  }

  const nextKey = `${config.url}::${config.anonKey}`;
  if (cachedClient && cachedKey === nextKey) {
    return cachedClient;
  }

  cachedClient = createClient(config.url, config.anonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
    realtime: {
      params: { eventsPerSecond: 5 },
    },
  });
  cachedKey = nextKey;
  return cachedClient;
}

export function saveRuntimeSupabaseConfig(url: string, anonKey: string): void {
  const cleanUrl = url.trim().replace(/\/$/, '');
  const cleanAnon = anonKey.trim();
  if (isForbiddenClientKey(cleanAnon)) {
    throw new Error('Secret or service_role keys are forbidden in the client app.');
  }
  sessionStorage.setItem(STORAGE_KEY_URL, cleanUrl);
  sessionStorage.setItem(STORAGE_KEY_ANON, cleanAnon);
  cachedClient = null;
  cachedKey = '';
}

export function clearRuntimeSupabaseConfig(): void {
  try {
    sessionStorage.removeItem(STORAGE_KEY_URL);
    sessionStorage.removeItem(STORAGE_KEY_ANON);
  } catch {
    // ignore
  }
  cachedClient = null;
  cachedKey = '';
}
