import { useCallback, useEffect, useState } from 'react';
import { getSupabaseClient } from '@/src/lib/supabase';
import { SupabaseSetupScreen } from '@/src/components/SupabaseSetupScreen';
import { AuthScreen } from '@/src/components/AuthScreen';
import { PassengerApp } from '@/src/components/PassengerApp';
import { RiderApp } from '@/src/components/RiderApp';
import { AdminApp } from '@/src/components/AdminApp';
import { OfflineIndicator } from '@/src/components/OfflineIndicator';
import { t } from '@/src/i18n/en';
import type { Profile } from '@/src/types/database';

export default function App() {
  const [configVersion, setConfigVersion] = useState(0);
  const [sessionUserId, setSessionUserId] = useState<string | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const supabase = getSupabaseClient();

  const loadProfile = useCallback(
    async (userId: string) => {
      if (!supabase) return;
      setError(null);
      const { data, error: pErr } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', userId)
        .maybeSingle();
      if (pErr) {
        setError(pErr.message);
        setProfile(null);
        return;
      }
      setProfile((data as Profile | null) ?? null);
    },
    [supabase]
  );

  useEffect(() => {
    if (!supabase) {
      setSessionUserId(null);
      setProfile(null);
      setLoading(false);
      return;
    }

    let active = true;
    setLoading(true);

    supabase.auth
      .getSession()
      .then(async ({ data }) => {
        if (!active) return;
        const uid = data.session?.user?.id ?? null;
        setSessionUserId(uid);
        if (uid) {
          await loadProfile(uid);
        } else {
          setProfile(null);
        }
        if (active) setLoading(false);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : t.common.errorGeneric);
        setLoading(false);
      });

    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      const uid = session?.user?.id ?? null;
      setSessionUserId(uid);
      if (uid) {
        void loadProfile(uid);
      } else {
        setProfile(null);
      }
    });

    return () => {
      active = false;
      sub.subscription.unsubscribe();
    };
  }, [supabase, configVersion, loadProfile]);

  const handleSignOut = async () => {
    if (supabase) {
      await supabase.auth.signOut();
    }
    setSessionUserId(null);
    setProfile(null);
    setError(null);
  };

  if (!supabase) {
    return (
      <>
        <OfflineIndicator />
        <SupabaseSetupScreen onConnected={() => setConfigVersion((v) => v + 1)} />
      </>
    );
  }

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F7F8FA]">
        <OfflineIndicator />
        <p className="text-sm font-medium text-slate-600">{t.common.loading}</p>
      </div>
    );
  }

  if (!sessionUserId) {
    return (
      <>
        <OfflineIndicator />
        <AuthScreen onDisconnected={() => setConfigVersion((v) => v + 1)} />
      </>
    );
  }

  if (!profile) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6 bg-[#F7F8FA]">
        <OfflineIndicator />
        <div className="max-w-md w-full bg-white rounded-2xl border border-slate-200 p-6 space-y-4 text-center">
          <h1 className="font-display text-lg font-bold text-slate-900">
            Profile unavailable
          </h1>
          <p className="text-sm text-slate-600">
            {error || 'Your profile row could not be loaded. Confirm supabase/schema.sql has been executed in your Supabase project.'}
          </p>
          <div className="flex items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => void loadProfile(sessionUserId)}
              className="min-h-[44px] px-5 rounded-xl bg-emerald-700 text-white text-sm font-semibold"
            >
              {t.common.retry}
            </button>
            <button
              type="button"
              onClick={() => void handleSignOut()}
              className="min-h-[44px] px-5 rounded-xl border border-slate-300 text-slate-700 text-sm font-medium"
            >
              {t.common.signOut}
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <>
      <OfflineIndicator />
      {profile.role === 'admin' ? (
        <AdminApp profile={profile} onSignOut={handleSignOut} />
      ) : profile.role === 'rider' ? (
        <RiderApp
          profile={profile}
          onProfileUpdated={setProfile}
          onSignOut={handleSignOut}
        />
      ) : (
        <PassengerApp
          profile={profile}
          onProfileUpdated={setProfile}
          onSignOut={handleSignOut}
        />
      )}
    </>
  );
}
