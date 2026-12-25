import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { isWindowsApp, sendToWindows } from './windowsApp';

const SUPABASE_URL = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() || '';
const SUPABASE_ANON_KEY =
  (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() || '';
const CONFIGURED_API_BASE =
  (import.meta.env.VITE_API_BASE_URL as string | undefined)?.trim() ||
  'https://ocr-scanner-rho.vercel.app';

export const isSupabaseConfigured = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);

export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
        flowType: 'pkce',
      },
      // Browsers slow down timers of a hidden page, which would drop the connection between devices
      realtime: { worker: true },
    })
  : null;

/** Whether this device holds a saved login, known at once without waiting for Supabase */
export function hasStoredSession(): boolean {
  if (!supabase) return false;
  try {
    return Object.keys(localStorage).some((key) => /^sb-.+-auth-token$/.test(key));
  } catch {
    return false;
  }
}

/**
 * Returns same-origin '' on Vercel Web/PWA, or full Vercel API URL when running inside Capacitor Android APK.
 */
export function getApiBaseUrl(): string {
  if (typeof window === 'undefined') return '';
  const hasNative = Boolean(
    (window as unknown as { KlikDoAndroid?: unknown }).KlikDoAndroid,
  );
  const proto = window.location.protocol;
  const host = window.location.hostname;
  if (hasNative || proto === 'capacitor:' || proto === 'file:' || (host === 'localhost' && proto === 'https:')) {
    return CONFIGURED_API_BASE.replace(/\/+$/, '');
  }
  return '';
}

/** Asks for Google Drive on top of the normal login, for the account that is already signed in */
export interface DriveAccessRequest {
  scope: string;
  email: string;
}

export async function signInWithGoogle(drive?: DriveAccessRequest): Promise<void> {
  if (!supabase) {
    throw new Error(
      'Login Google belum dikonfigurasi. Tambahkan VITE_SUPABASE_URL & VITE_SUPABASE_ANON_KEY di Vercel.',
    );
  }

  const googleOptions: { scopes?: string; queryParams: Record<string, string> } = drive
    ? {
        scopes: drive.scope,
        // Google only hands out a refresh token with these two
        queryParams: { access_type: 'offline', prompt: 'consent', login_hint: drive.email },
      }
    : { queryParams: { prompt: 'select_account' } };

  const androidBridge =
    typeof window !== 'undefined'
      ? (window as unknown as { KlikDoAndroid?: { openExternalUrl?: (url: string) => void } })
          .KlikDoAndroid
      : undefined;
  const openInBrowser = isWindowsApp()
    ? (url: string) => sendToWindows({ type: 'openUrl', url })
    : androidBridge?.openExternalUrl && ((url: string) => androidBridge.openExternalUrl?.(url));

  // Inside the Android and Windows apps: Google blocks login in an embedded page, so it opens in the browser
  if (openInBrowser) {
    const { data, error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: 'com.klikdo.scanner://auth-callback',
        skipBrowserRedirect: true,
        ...googleOptions,
      },
    });
    if (error) throw error;
    if (data?.url) {
      openInBrowser(data.url);
    }
    return;
  }

  // Web / PWA: standard same-origin redirect back to current path (works for both / and /admin)
  const redirectTo = `${window.location.origin}${window.location.pathname}`;
  const { error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo,
      ...googleOptions,
    },
  });
  if (error) throw error;
}

export async function handleNativeAuthCallback(callbackUrl: string): Promise<boolean> {
  if (!supabase || !callbackUrl) return false;
  try {
    const parsed = new URL(callbackUrl);
    const code = parsed.searchParams.get('code');
    if (code) {
      const { error } = await supabase.auth.exchangeCodeForSession(code);
      return !error;
    }
    if (parsed.hash && parsed.hash.includes('access_token=')) {
      const hashParams = new URLSearchParams(parsed.hash.replace(/^#/, ''));
      const access_token = hashParams.get('access_token');
      const refresh_token = hashParams.get('refresh_token');
      if (access_token && refresh_token) {
        const { error } = await supabase.auth.setSession({ access_token, refresh_token });
        return !error;
      }
    }
  } catch {
    return false;
  }
  return false;
}

export async function signOutGoogle(): Promise<void> {
  if (!supabase) return;
  await supabase.auth.signOut();
}

export async function getAccessToken(): Promise<string | null> {
  if (!supabase) return null;
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token ?? null;
}
