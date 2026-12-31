import React, { useState } from 'react';
import { AlertCircle, CheckCircle2, Database, ShieldCheck } from 'lucide-react';
import { isForbiddenClientKey, saveRuntimeSupabaseConfig } from '@/src/lib/supabase';
import { RideMap } from '@/src/components/RideMap';
import { PWAInstallButton } from '@/src/components/PWAInstallButton';
import { t } from '@/src/i18n/en';

interface SupabaseSetupScreenProps {
  onConnected: () => void;
}

export const SupabaseSetupScreen: React.FC<SupabaseSetupScreenProps> = ({ onConnected }) => {
  const [url, setUrl] = useState('');
  const [anonKey, setAnonKey] = useState('');
  const [error, setError] = useState<string | null>(null);

  const handleConnect = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const cleanUrl = url.trim();
    const cleanKey = anonKey.trim();
    try {
      const parsed = new URL(cleanUrl);
      if (parsed.protocol !== 'https:' && parsed.hostname !== 'localhost') {
        setError(t.setup.invalidUrl);
        return;
      }
    } catch {
      setError(t.setup.invalidUrl);
      return;
    }

    if (!cleanKey || cleanKey.length < 16) {
      setError('Enter your Supabase public anon or publishable key.');
      return;
    }

    if (isForbiddenClientKey(cleanKey)) {
      setError(t.setup.serviceRoleBlocked);
      return;
    }

    try {
      saveRuntimeSupabaseConfig(cleanUrl, cleanKey);
      onConnected();
    } catch (err) {
      setError(err instanceof Error ? err.message : t.common.errorGeneric);
    }
  };

  return (
    <div className="min-h-screen grid grid-cols-1 lg:grid-cols-12 bg-[#F7F8FA]">
      {/* Left: Live interactive OSM MapLibre preview */}
      <div className="relative h-56 lg:h-auto lg:col-span-6 xl:col-span-7 bg-slate-200">
        <RideMap
          pickup={{ lat: 27.7172, lng: 85.324 }}
          dropoff={{ lat: 27.671, lng: 85.3248 }}
          fitRouteKey="setup-preview"
          className="w-full h-full"
        />
        <div className="pointer-events-none absolute inset-x-0 top-0 p-5 lg:p-8 bg-gradient-to-b from-slate-950/65 via-slate-950/25 to-transparent">
          <div className="flex items-center justify-between gap-4">
            <span className="font-display text-2xl font-bold tracking-tight text-white">
              {t.brand}
            </span>
          </div>
          <p className="mt-1 text-sm text-white/90 max-w-md">{t.tagline}</p>
        </div>
      </div>

      {/* Right: Connection panel */}
      <div className="lg:col-span-6 xl:col-span-5 flex flex-col justify-center px-6 py-8 lg:px-12 bg-white border-t lg:border-t-0 lg:border-l border-slate-200">
        <div className="w-full max-w-md mx-auto space-y-6">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900">
                {t.setup.title}
              </h1>
              <p className="mt-2 text-sm leading-relaxed text-slate-600">{t.setup.subtitle}</p>
            </div>
          </div>

          <form onSubmit={handleConnect} className="space-y-4">
            <div>
              <label htmlFor="supabase-url" className="block text-sm font-medium text-slate-800 mb-1.5">
                {t.setup.urlLabel}
              </label>
              <input
                id="supabase-url"
                type="url"
                required
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder={t.setup.urlPlaceholder}
                className="w-full min-h-[46px] rounded-xl border border-slate-300 bg-white px-3.5 text-sm font-mono text-slate-900 placeholder:text-slate-400 focus:border-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-700/20"
              />
            </div>

            <div>
              <label htmlFor="supabase-anon" className="block text-sm font-medium text-slate-800 mb-1.5">
                {t.setup.anonKeyLabel}
              </label>
              <textarea
                id="supabase-anon"
                required
                rows={3}
                value={anonKey}
                onChange={(e) => setAnonKey(e.target.value)}
                placeholder={t.setup.anonKeyPlaceholder}
                className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-xs font-mono text-slate-900 placeholder:text-slate-400 focus:border-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-700/20 resize-none"
              />
            </div>

            {error && (
              <div className="flex items-start gap-2.5 rounded-xl bg-red-50 border border-red-200 px-3.5 py-3 text-sm text-red-800">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            <button
              type="submit"
              className="w-full min-h-[48px] rounded-xl bg-emerald-700 text-white text-sm font-semibold hover:bg-emerald-800 active:scale-[0.99] transition-all flex items-center justify-center gap-2"
            >
              <Database className="w-4 h-4" />
              <span>{t.setup.connectButton}</span>
            </button>
          </form>

          <div className="pt-5 border-t border-slate-200 space-y-3">
            <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-700" />
              <span>{t.setup.stepsHeading}</span>
            </h2>
            <ul className="space-y-2 text-xs leading-relaxed text-slate-600">
              <li className="flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                <span>{t.setup.step1}</span>
              </li>
              <li className="flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                <span>{t.setup.step2}</span>
              </li>
              <li className="flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                <span>{t.setup.step3}</span>
              </li>
            </ul>
            <p className="text-xs text-slate-500">{t.setup.envHint}</p>
          </div>

          <PWAInstallButton />
        </div>
      </div>
    </div>
  );
};
