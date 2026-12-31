import React, { useEffect, useState } from 'react';
import { Info, Phone } from 'lucide-react';
import { getSupabaseClient } from '@/src/lib/supabase';
import type { AppSettings } from '@/src/types/database';

export const AppNoticeBanner: React.FC = () => {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const supabase = getSupabaseClient();

  useEffect(() => {
    if (!supabase) return;
    let active = true;
    const load = async () => {
      const { data } = await supabase.from('app_settings').select('*').eq('id', 1).maybeSingle();
      if (active) setSettings((data as AppSettings) ?? null);
    };
    void load();
    const channel = supabase
      .channel('app-settings-public')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'app_settings' }, () => void load())
      .subscribe();
    return () => {
      active = false;
      void supabase.removeChannel(channel);
    };
  }, [supabase]);

  if (!settings) return null;
  const notice = (settings.notice_text ?? '').trim();
  const phone = (settings.support_phone ?? '').trim();
  if (!notice && !phone) return null;

  return (
    <div className="shrink-0 bg-emerald-50 border-b border-emerald-200 px-4 py-2 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-xs text-emerald-900">
      {notice && (
        <span className="inline-flex items-center gap-1.5">
          <Info className="w-3.5 h-3.5 shrink-0" />
          <span>{notice}</span>
        </span>
      )}
      {phone && (
        <a href={`tel:${phone.replace(/[^\d+]/g, '')}`} className="inline-flex items-center gap-1.5 font-medium hover:underline">
          <Phone className="w-3.5 h-3.5 shrink-0" />
          <span>{settings.service_area_name}: {phone}</span>
        </a>
      )}
    </div>
  );
};
