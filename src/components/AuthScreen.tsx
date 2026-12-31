import React, { useState } from 'react';
import { AlertCircle, Bike, Car, CheckCircle2, LogOut } from 'lucide-react';
import { clearRuntimeSupabaseConfig, getSupabaseClient, getSupabaseConfig } from '@/src/lib/supabase';
import { RideMap } from '@/src/components/RideMap';
import { PWAInstallButton } from '@/src/components/PWAInstallButton';
import { t } from '@/src/i18n/en';

interface AuthScreenProps {
  onDisconnected: () => void;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({ onDisconnected }) => {
  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [role, setRole] = useState<'passenger' | 'rider'>('passenger');
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const configSource = getSupabaseConfig().source;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);

    const supabase = getSupabaseClient();
    if (!supabase) {
      setError('Supabase client is not configured.');
      return;
    }

    setLoading(true);
    try {
      if (mode === 'signin') {
        const { error: signInErr } = await supabase.auth.signInWithPassword({
          email: email.trim(),
          password,
        });
        if (signInErr) throw signInErr;
      } else {
        const { data, error: signUpErr } = await supabase.auth.signUp({
          email: email.trim(),
          password,
          options: {
            data: {
              full_name: fullName.trim(),
              phone: phone.trim(),
              role, // Server trigger restricts strictly to 'passenger' or 'rider'
            },
          },
        });
        if (signUpErr) throw signUpErr;
        if (!data.session) {
          setNotice(t.auth.checkEmailNotice);
          setMode('signin');
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen grid grid-cols-1 lg:grid-cols-12 bg-[#F7F8FA]">
      {/* Left interactive map banner */}
      <div className="relative h-52 lg:h-auto lg:col-span-6 xl:col-span-7 bg-slate-200">
        <RideMap
          pickup={{ lat: 27.7172, lng: 85.324 }}
          dropoff={{ lat: 27.671, lng: 85.3248 }}
          fitRouteKey="auth-preview"
          className="w-full h-full"
        />
        <div className="pointer-events-none absolute inset-x-0 top-0 p-5 lg:p-8 bg-gradient-to-b from-slate-950/65 via-slate-950/25 to-transparent">
          <div className="font-display text-2xl font-bold tracking-tight text-white">
            {t.brand}
          </div>
          <p className="mt-1 text-sm text-white/90">{t.tagline}</p>
        </div>
      </div>

      {/* Right auth form */}
      <div className="lg:col-span-6 xl:col-span-5 flex flex-col justify-center px-6 py-8 lg:px-12 bg-white border-t lg:border-t-0 lg:border-l border-slate-200">
        <div className="w-full max-w-md mx-auto space-y-6">
          <div>
            <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900">
              {mode === 'signin' ? t.auth.signInTitle : t.auth.signUpTitle}
            </h1>
            <p className="mt-1.5 text-sm text-slate-600">
              {mode === 'signin' ? t.auth.signInSubtitle : t.auth.signUpSubtitle}
            </p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            {mode === 'signup' && (
              <>
                <div>
                  <span className="block text-sm font-medium text-slate-800 mb-2">
                    {t.auth.roleLabel}
                  </span>
                  <div className="grid grid-cols-2 gap-3">
                    <button
                      type="button"
                      onClick={() => setRole('passenger')}
                      className={`flex flex-col items-start gap-1 rounded-xl border p-3.5 text-left transition-colors min-h-[76px] ${
                        role === 'passenger'
                          ? 'border-emerald-700 bg-emerald-50/70 text-emerald-950'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <Car className={`w-5 h-5 ${role === 'passenger' ? 'text-emerald-700' : 'text-slate-500'}`} />
                      <span className="text-sm font-semibold">{t.auth.rolePassenger}</span>
                      <span className="text-xs text-slate-500 leading-tight">{t.auth.rolePassengerDesc}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setRole('rider')}
                      className={`flex flex-col items-start gap-1 rounded-xl border p-3.5 text-left transition-colors min-h-[76px] ${
                        role === 'rider'
                          ? 'border-emerald-700 bg-emerald-50/70 text-emerald-950'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <Bike className={`w-5 h-5 ${role === 'rider' ? 'text-emerald-700' : 'text-slate-500'}`} />
                      <span className="text-sm font-semibold">{t.auth.roleRider}</span>
                      <span className="text-xs text-slate-500 leading-tight">{t.auth.roleRiderDesc}</span>
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="full-name" className="block text-sm font-medium text-slate-800 mb-1.5">
                      {t.auth.fullNameLabel}
                    </label>
                    <input
                      id="full-name"
                      type="text"
                      required
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder={t.auth.fullNamePlaceholder}
                      className="w-full min-h-[46px] rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-700/20"
                    />
                  </div>
                  <div>
                    <label htmlFor="phone" className="block text-sm font-medium text-slate-800 mb-1.5">
                      {t.auth.phoneLabel}
                    </label>
                    <input
                      id="phone"
                      type="tel"
                      required
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder={t.auth.phonePlaceholder}
                      className="w-full min-h-[46px] rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-700/20"
                    />
                  </div>
                </div>
              </>
            )}

            <div>
              <label htmlFor="auth-email" className="block text-sm font-medium text-slate-800 mb-1.5">
                {t.auth.emailLabel}
              </label>
              <input
                id="auth-email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder={t.auth.emailPlaceholder}
                className="w-full min-h-[46px] rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-700/20"
              />
            </div>

            <div>
              <label htmlFor="auth-password" className="block text-sm font-medium text-slate-800 mb-1.5">
                {t.auth.passwordLabel}
              </label>
              <input
                id="auth-password"
                type="password"
                required
                minLength={6}
                autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={t.auth.passwordPlaceholder}
                className="w-full min-h-[46px] rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-700/20"
              />
            </div>

            {error && (
              <div className="flex items-start gap-2.5 rounded-xl bg-red-50 border border-red-200 px-3.5 py-3 text-sm text-red-800">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            {notice && (
              <div className="flex items-start gap-2.5 rounded-xl bg-emerald-50 border border-emerald-200 px-3.5 py-3 text-sm text-emerald-900">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{notice}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full min-h-[48px] rounded-xl bg-emerald-700 text-white text-sm font-semibold hover:bg-emerald-800 disabled:opacity-60 active:scale-[0.99] transition-all"
            >
              {loading
                ? t.common.loading
                : mode === 'signin'
                ? t.auth.submitSignIn
                : t.auth.submitSignUp}
            </button>
          </form>

          <div className="text-center">
            <button
              type="button"
              onClick={() => {
                setMode(mode === 'signin' ? 'signup' : 'signin');
                setError(null);
                setNotice(null);
              }}
              className="text-sm font-medium text-emerald-800 hover:underline min-h-[44px] px-2"
            >
              {mode === 'signin' ? t.auth.switchToSignUp : t.auth.switchToSignIn}
            </button>
          </div>

          <div className="pt-4 border-t border-slate-200 space-y-3">
            <PWAInstallButton />
            <p className="text-center text-xs text-slate-500">
              By continuing you agree to our{' '}
              <a href="/terms.html" target="_blank" rel="noopener noreferrer" className="text-emerald-800 hover:underline">Terms</a>
              {' '}and{' '}
              <a href="/privacy.html" target="_blank" rel="noopener noreferrer" className="text-emerald-800 hover:underline">Privacy Policy</a>.
            </p>
            {configSource === 'session' && (
              <button
                type="button"
                onClick={() => {
                  clearRuntimeSupabaseConfig();
                  onDisconnected();
                }}
                className="w-full min-h-[44px] flex items-center justify-center gap-2 text-xs font-medium text-slate-500 hover:text-slate-900"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>{t.setup.clearSession}</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
