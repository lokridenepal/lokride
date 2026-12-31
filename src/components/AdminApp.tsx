import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  DollarSign,
  ExternalLink,
  LayoutDashboard,
  LogOut,
  Map as MapIcon,
  Settings2,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';
import { getSupabaseClient } from '@/src/lib/supabase';
import { RideMap } from '@/src/components/RideMap';
import { useActionGuard } from '@/src/hooks/useActionGuard';
import { formatMoney, formatShortDate, t } from '@/src/i18n/en';
import type {
  ApplicationStatus,
  FareSettings,
  AppSettings,
  Profile,
  RiderApplication,
  Trip,
  TripEvent,
  TripStatus,
  Vehicle,
} from '@/src/types/database';

interface AdminAppProps {
  profile: Profile;
  onSignOut: () => Promise<void>;
}

type AdminSection = 'dashboard' | 'approvals' | 'users' | 'trips' | 'fares' | 'settings';

interface ApplicationWithRider extends RiderApplication {
  rider?: Profile;
  vehicle?: Vehicle;
}

export const AdminApp: React.FC<AdminAppProps> = ({ profile, onSignOut }) => {
  const supabase = getSupabaseClient()!;
  const guard = useActionGuard();

  const [section, setSection] = useState<AdminSection>('dashboard');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [applications, setApplications] = useState<ApplicationWithRider[]>([]);
  const [trips, setTrips] = useState<Trip[]>([]);
  const [fares, setFares] = useState<FareSettings[]>([]);
  const [appSettings, setAppSettings] = useState<AppSettings | null>(null);
  const [onlineRidersCount, setOnlineRidersCount] = useState(0);

  const [appFilter, setAppFilter] = useState<'all' | ApplicationStatus>('pending');
  const [userSearch, setUserSearch] = useState('');
  const [tripStatusFilter, setTripStatusFilter] = useState<'all' | TripStatus>('all');
  const [notesByApp, setNotesByApp] = useState<Record<string, string>>({});

  const [selectedTrip, setSelectedTrip] = useState<Trip | null>(null);
  const [selectedTripEvents, setSelectedTripEvents] = useState<TripEvent[]>([]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [pRes, aRes, vRes, tRes, fRes, rsRes, sRes] = await Promise.all([
        supabase.from('profiles').select('*').order('created_at', { ascending: false }),
        supabase.from('rider_applications').select('*').order('submitted_at', { ascending: false }),
        supabase.from('vehicles').select('*'),
        supabase.from('trips').select('*').order('requested_at', { ascending: false }).limit(200),
        supabase.from('fare_settings').select('*').order('vehicle_type', { ascending: true }),
        supabase.from('rider_status').select('rider_id, is_online').eq('is_online', true),
        supabase.from('app_settings').select('*').eq('id', 1).maybeSingle(),
      ]);

      if (pRes.error) throw pRes.error;
      if (aRes.error) throw aRes.error;
      if (tRes.error) throw tRes.error;
      if (fRes.error) throw fRes.error;

      const allProfiles = (pRes.data as Profile[]) ?? [];
      const profileMap = new Map(allProfiles.map((u) => [u.id, u]));
      const vehicleMap = new Map(((vRes.data as Vehicle[]) ?? []).map((v) => [v.rider_id, v]));

      setProfiles(allProfiles);
      setApplications(
        ((aRes.data as RiderApplication[]) ?? []).map((app) => ({
          ...app,
          rider: profileMap.get(app.rider_id),
          vehicle: vehicleMap.get(app.rider_id),
        }))
      );
      setTrips((tRes.data as Trip[]) ?? []);
      setFares((fRes.data as FareSettings[]) ?? []);
      setAppSettings((sRes.data as AppSettings) ?? null);
      setOnlineRidersCount(((rsRes.data as { rider_id: string }[]) ?? []).length);
    } catch (err) {
      setError(err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setLoading(false);
    }
  }, [supabase]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const openDocument = async (path: string | null) => {
    if (!path) return;
    setError(null);
    const { data, error: urlErr } = await supabase.storage
      .from('rider-documents')
      .createSignedUrl(path, 120);
    if (urlErr || !data?.signedUrl) {
      setError(urlErr?.message ?? 'Unable to open document.');
      return;
    }
    const anchor = document.createElement('a');
    anchor.href = data.signedUrl;
    anchor.target = '_blank';
    anchor.rel = 'noopener noreferrer';
    anchor.click();
  };

  const handleReviewApplication = async (appId: string, decision: 'approved' | 'rejected') => {
    await guard.run(`review-${appId}`, async () => {
      setError(null);
      setNotice(null);
      const { error: rErr } = await supabase.rpc('admin_review_application', {
        p_application_id: appId,
        p_decision: decision,
        p_notes: notesByApp[appId] ?? '',
      });
      if (rErr) {
        setError(rErr.message);
        return;
      }
      setNotice(`Application marked ${decision}.`);
      await loadAll();
    });
  };

  const handleToggleBlock = async (user: Profile) => {
    await guard.run(`block-${user.id}`, async () => {
      setError(null);
      setNotice(null);
      const { error: bErr } = await supabase.rpc('admin_set_user_blocked', {
        p_user_id: user.id,
        p_blocked: !user.blocked,
      });
      if (bErr) {
        setError(bErr.message);
        return;
      }
      setNotice(`${user.email} is now ${!user.blocked ? 'blocked' : 'active'}.`);
      await loadAll();
    });
  };

  const handleSelectTrip = async (trip: Trip) => {
    setSelectedTrip(trip);
    const { data } = await supabase
      .from('trip_events')
      .select('*')
      .eq('trip_id', trip.id)
      .order('created_at', { ascending: true });
    setSelectedTripEvents((data as TripEvent[]) ?? []);
  };

  const handleSaveFare = async (fare: FareSettings) => {
    await guard.run(`fare-${fare.vehicle_type}`, async () => {
      setError(null);
      setNotice(null);
      const { error: fErr } = await supabase.rpc('admin_update_fare_settings', {
        p_vehicle_type: fare.vehicle_type,
        p_base_fare: Number(fare.base_fare),
        p_per_km_rate: Number(fare.per_km_rate),
        p_minimum_fare: Number(fare.minimum_fare),
        p_road_factor: Number(fare.road_factor),
        p_search_radius_km: Number(fare.search_radius_km),
        p_currency: fare.currency.toUpperCase(),
      });
      if (fErr) {
        setError(fErr.message);
        return;
      }
      setNotice(t.admin.fareSaved);
      await loadAll();
    });
  };

  const handleSaveAppSettings = async () => {
    if (!appSettings) return;
    await guard.run('app-settings', async () => {
      setError(null);
      setNotice(null);
      const { error: sErr } = await supabase.rpc('admin_update_app_settings', {
        p_service_area_enabled: !!appSettings.service_area_enabled,
        p_service_area_name: appSettings.service_area_name,
        p_service_area_lat: Number(appSettings.service_area_lat),
        p_service_area_lng: Number(appSettings.service_area_lng),
        p_service_area_radius_km: Number(appSettings.service_area_radius_km),
        p_cash_only: true,
        p_support_phone: appSettings.support_phone ?? '',
        p_support_whatsapp: appSettings.support_whatsapp ?? '',
        p_notice_text: appSettings.notice_text ?? '',
      });
      if (sErr) { setError(sErr.message); return; }
      setNotice('Settings saved.');
      await loadAll();
    });
  };

  const activeTripsCount = trips.filter((tr) =>
    ['requested', 'accepted', 'arrived', 'started'].includes(tr.status)
  ).length;
  const completedTrips = trips.filter((tr) => tr.status === 'completed');
  const pendingAppsCount = applications.filter((a) => a.status === 'pending').length;
  const ridersCount = profiles.filter((u) => u.role === 'rider').length;
  const passengersCount = profiles.filter((u) => u.role === 'passenger').length;
  const grossCurrency = fares[0]?.currency ?? t.common.currencyFallback;
  const grossFares = completedTrips.reduce((sum, tr) => sum + Number(tr.fare_amount), 0);

  const filteredApps =
    appFilter === 'all' ? applications : applications.filter((a) => a.status === appFilter);

  const filteredUsers = profiles.filter((u) => {
    const q = userSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      u.email.toLowerCase().includes(q) ||
      u.full_name.toLowerCase().includes(q) ||
      u.phone.toLowerCase().includes(q)
    );
  });

  const filteredTrips =
    tripStatusFilter === 'all' ? trips : trips.filter((tr) => tr.status === tripStatusFilter);

  if (profile.role !== 'admin') {
    return (
      <div className="min-h-screen flex items-center justify-center p-6 bg-[#F7F8FA]">
        <div className="max-w-md w-full bg-white rounded-2xl border border-slate-200 p-6 space-y-3 text-center">
          <h1 className="font-display text-xl font-bold text-slate-900">
            {t.admin.accessDeniedTitle}
          </h1>
          <p className="text-sm text-slate-600">{t.admin.accessDeniedBody}</p>
          <button
            type="button"
            onClick={() => void onSignOut()}
            className="min-h-[44px] px-5 rounded-xl bg-slate-900 text-white text-sm font-semibold"
          >
            {t.common.signOut}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col lg:flex-row bg-[#F7F8FA]">
      {/* Sidebar */}
      <aside className="lg:w-60 shrink-0 bg-white border-b lg:border-b-0 lg:border-r border-slate-200 flex flex-col">
        <div className="h-14 px-5 flex items-center justify-between border-b border-slate-100">
          <span className="font-display text-lg font-bold tracking-tight text-slate-900">
            {t.brand}
          </span>
          <button
            type="button"
            onClick={() => void onSignOut()}
            className="lg:hidden min-w-[44px] min-h-[44px] flex items-center justify-center text-slate-600"
            aria-label={t.common.signOut}
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>

        <nav className="flex lg:flex-col overflow-x-auto lg:overflow-visible p-2 gap-1">
          {[
            { id: 'dashboard' as const, label: t.nav.dashboard, Icon: LayoutDashboard },
            { id: 'approvals' as const, label: `${t.nav.approvals}${pendingAppsCount ? ` (${pendingAppsCount})` : ''}`, Icon: ShieldCheck },
            { id: 'users' as const, label: t.nav.users, Icon: Users },
            { id: 'trips' as const, label: t.nav.trips, Icon: MapIcon },
            { id: 'fares' as const, label: t.nav.fares, Icon: DollarSign },
            { id: 'settings' as const, label: 'Settings', Icon: Settings2 },
          ].map(({ id, label, Icon }) => {
            const active = section === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setSection(id)}
                className={`min-h-[44px] px-3.5 rounded-xl flex items-center gap-2.5 text-sm font-medium whitespace-nowrap shrink-0 transition-colors ${
                  active
                    ? 'bg-emerald-50 text-emerald-900'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{label}</span>
              </button>
            );
          })}
        </nav>

        <div className="hidden lg:block mt-auto p-4 border-t border-slate-100 space-y-2">
          <p className="text-xs text-slate-500 truncate">{profile.email}</p>
          <button
            type="button"
            onClick={() => void onSignOut()}
            className="w-full min-h-[40px] rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 flex items-center justify-center gap-1.5"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>{t.common.signOut}</span>
          </button>
        </div>
      </aside>

      {/* Main Workspace */}
      <main className="flex-1 min-w-0 p-4 lg:p-8 space-y-6">
        {error && (
          <div className="flex items-start gap-2 rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-800">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}
        {notice && (
          <div className="flex items-start gap-2 rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-3 text-sm text-emerald-900">
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{notice}</span>
          </div>
        )}

        {loading ? (
          <p className="py-12 text-center text-sm text-slate-500">{t.common.loading}</p>
        ) : section === 'dashboard' ? (
          <div className="space-y-6">
            <h1 className="font-display text-2xl font-bold text-slate-900">{t.admin.title}</h1>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              {[
                { label: t.admin.kpiTotalTrips, value: String(trips.length) },
                { label: t.admin.kpiActiveTrips, value: String(activeTripsCount) },
                { label: t.admin.kpiCompletedTrips, value: String(completedTrips.length) },
                { label: t.admin.kpiGrossFares, value: formatMoney(grossFares, grossCurrency) },
                { label: t.admin.kpiPendingApps, value: String(pendingAppsCount) },
                { label: t.admin.kpiOnlineRiders, value: String(onlineRidersCount) },
                { label: t.admin.kpiRiders, value: String(ridersCount) },
                { label: t.admin.kpiPassengers, value: String(passengersCount) },
              ].map((kpi) => (
                <div key={kpi.label} className="bg-white rounded-2xl border border-slate-200 p-5">
                  <p className="text-xs text-slate-500">{kpi.label}</p>
                  <p className="font-mono tabular-nums text-2xl font-bold text-slate-900 mt-1.5">
                    {kpi.value}
                  </p>
                </div>
              ))}
            </div>
          </div>
        ) : section === 'approvals' ? (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h1 className="font-display text-2xl font-bold text-slate-900">
                {t.admin.approvalsTitle}
              </h1>
              <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-xl">
                {(['pending', 'approved', 'rejected', 'all'] as const).map((status) => (
                  <button
                    key={status}
                    type="button"
                    onClick={() => setAppFilter(status)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium capitalize min-h-[36px] ${
                      appFilter === status
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {status}
                  </button>
                ))}
              </div>
            </div>

            {filteredApps.length === 0 ? (
              <p className="py-12 text-center text-sm text-slate-500">{t.admin.approvalsEmpty}</p>
            ) : (
              <div className="space-y-4">
                {filteredApps.map((app) => (
                  <div key={app.id} className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <p className="text-base font-semibold text-slate-900">
                          {app.rider?.full_name || 'Rider'} ·{' '}
                          <span className="capitalize text-sm font-medium text-slate-600">
                            {app.status}
                          </span>
                        </p>
                        <p className="text-xs text-slate-500 mt-0.5">
                          {app.rider?.email} · {app.rider?.phone || '—'}
                          {app.vehicle ? ` · ${app.vehicle.vehicle_type} (${app.vehicle.plate_number})` : ''}
                        </p>
                      </div>
                      <span className="text-xs text-slate-500 tabular-nums">
                        {formatShortDate(app.submitted_at)}
                      </span>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      {[
                        { label: t.rider.licenseLabel, path: app.license_doc_path },
                        { label: t.rider.registrationLabel, path: app.registration_doc_path },
                        { label: t.rider.idLabel, path: app.id_doc_path },
                      ].map((doc) => (
                        <button
                          key={doc.label}
                          type="button"
                          disabled={!doc.path}
                          onClick={() => void openDocument(doc.path)}
                          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-40 min-h-[40px]"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          <span>{doc.label}: {doc.path ? t.admin.viewDoc : t.admin.noDocUploaded}</span>
                        </button>
                      ))}
                    </div>

                    <input
                      type="text"
                      value={notesByApp[app.id] ?? app.reviewer_notes ?? ''}
                      onChange={(e) =>
                        setNotesByApp((prev) => ({ ...prev, [app.id]: e.target.value }))
                      }
                      placeholder={t.admin.reviewerNotesPlaceholder}
                      className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 text-sm"
                    />

                    <div className="flex items-center gap-2.5">
                      <button
                        type="button"
                        disabled={guard.isBusy}
                        onClick={() => void handleReviewApplication(app.id, 'approved')}
                        className="min-h-[44px] px-5 rounded-xl bg-emerald-700 text-white text-sm font-semibold hover:bg-emerald-800 disabled:opacity-60"
                      >
                        {t.admin.approveBtn}
                      </button>
                      <button
                        type="button"
                        disabled={guard.isBusy}
                        onClick={() => void handleReviewApplication(app.id, 'rejected')}
                        className="min-h-[44px] px-5 rounded-xl border border-red-200 bg-white text-red-700 text-sm font-semibold hover:bg-red-50 disabled:opacity-60"
                      >
                        {t.admin.rejectBtn}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : section === 'users' ? (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h1 className="font-display text-2xl font-bold text-slate-900">{t.admin.usersTitle}</h1>
              <input
                type="search"
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
                placeholder={t.common.search}
                className="min-h-[42px] w-full sm:w-64 rounded-xl border border-slate-300 bg-white px-3.5 text-sm"
              />
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="border-b border-slate-200 text-xs text-slate-500">
                  <tr>
                    <th className="py-3 px-4 font-medium">User</th>
                    <th className="py-3 px-4 font-medium">Role</th>
                    <th className="py-3 px-4 font-medium">Phone</th>
                    <th className="py-3 px-4 font-medium">Status</th>
                    <th className="py-3 px-4 font-medium text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredUsers.map((u) => (
                    <tr key={u.id} className="hover:bg-slate-50">
                      <td className="py-3 px-4">
                        <p className="font-medium text-slate-900">{u.full_name || '—'}</p>
                        <p className="text-xs text-slate-500">{u.email}</p>
                      </td>
                      <td className="py-3 px-4 capitalize text-slate-700">{u.role}</td>
                      <td className="py-3 px-4 font-mono text-xs text-slate-600">{u.phone || '—'}</td>
                      <td className="py-3 px-4 text-xs font-medium">
                        {u.blocked ? (
                          <span className="text-red-700">{t.admin.statusBlocked}</span>
                        ) : (
                          <span className="text-emerald-800">{t.admin.statusActive}</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right">
                        {u.id !== profile.id && (
                          <button
                            type="button"
                            disabled={guard.isBusy}
                            onClick={() => void handleToggleBlock(u)}
                            className={`min-h-[38px] px-3.5 rounded-lg text-xs font-semibold ${
                              u.blocked
                                ? 'bg-slate-900 text-white hover:bg-slate-800'
                                : 'border border-red-200 text-red-700 hover:bg-red-50'
                            }`}
                          >
                            {u.blocked ? t.admin.unblockBtn : t.admin.blockBtn}
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                  {filteredUsers.length === 0 && (
                    <tr>
                      <td colSpan={5} className="py-8 text-center text-slate-500">
                        {t.admin.usersEmpty}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        ) : section === 'trips' ? (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h1 className="font-display text-2xl font-bold text-slate-900">{t.admin.tripsTitle}</h1>
              <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 rounded-xl">
                {(['all', 'requested', 'accepted', 'started', 'completed', 'cancelled', 'expired'] as const).map(
                  (st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setTripStatusFilter(st)}
                      className={`px-2.5 py-1.5 rounded-lg text-xs font-medium capitalize min-h-[34px] ${
                        tripStatusFilter === st
                          ? 'bg-white text-slate-900 shadow-sm'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {st}
                    </button>
                  )
                )}
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="border-b border-slate-200 text-xs text-slate-500">
                  <tr>
                    <th className="py-3 px-4 font-medium">Route</th>
                    <th className="py-3 px-4 font-medium">Vehicle</th>
                    <th className="py-3 px-4 font-medium">Status</th>
                    <th className="py-3 px-4 font-medium text-right">Fare</th>
                    <th className="py-3 px-4 font-medium text-right">Requested</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredTrips.map((tr) => (
                    <tr
                      key={tr.id}
                      onClick={() => void handleSelectTrip(tr)}
                      className="cursor-pointer hover:bg-slate-50"
                    >
                      <td className="py-3 px-4 max-w-xs">
                        <p className="font-medium text-slate-900 truncate">{tr.dropoff_address}</p>
                        <p className="text-xs text-slate-500 truncate">{tr.pickup_address}</p>
                      </td>
                      <td className="py-3 px-4 capitalize text-slate-700">{tr.vehicle_type}</td>
                      <td className="py-3 px-4 text-xs text-slate-700">{t.tripStatus[tr.status]}</td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums font-medium text-slate-900">
                        {formatMoney(tr.fare_amount, tr.currency)}
                      </td>
                      <td className="py-3 px-4 text-right text-xs text-slate-500 tabular-nums whitespace-nowrap">
                        {formatShortDate(tr.requested_at)}
                      </td>
                    </tr>
                  ))}
                  {filteredTrips.length === 0 && (
                    <tr>
                      <td colSpan={5} className="py-8 text-center text-slate-500">
                        {t.admin.tripsEmpty}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        ) : section === 'fares' ? (
          <div className="space-y-5 max-w-3xl">
            <div>
              <h1 className="font-display text-2xl font-bold text-slate-900">{t.admin.faresTitle}</h1>
              <p className="text-sm text-slate-500 mt-1">{t.admin.faresSubtitle}</p>
            </div>
            <div className="space-y-4">
              {fares.map((fare, idx) => (
                <div key={fare.vehicle_type} className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
                  <h2 className="text-base font-semibold text-slate-900 capitalize">
                    {fare.vehicle_type}
                  </h2>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                    {[
                      { label: t.passenger.baseFareLabel, key: 'base_fare' as const },
                      { label: t.passenger.perKmLabel, key: 'per_km_rate' as const },
                      { label: t.passenger.minimumFareLabel, key: 'minimum_fare' as const },
                      { label: t.admin.roadFactorLabel, key: 'road_factor' as const },
                      { label: t.admin.searchRadiusLabel, key: 'search_radius_km' as const },
                    ].map(({ label, key }) => (
                      <div key={key}>
                        <label className="block text-xs font-medium text-slate-600 mb-1">
                          {label}
                        </label>
                        <input
                          type="number"
                          step="0.01"
                          value={fare[key]}
                          onChange={(e) => {
                            const next = [...fares];
                            next[idx] = { ...fare, [key]: Number(e.target.value) };
                            setFares(next);
                          }}
                          className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm font-mono tabular-nums"
                        />
                      </div>
                    ))}
                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">
                        {t.admin.currencyLabel}
                      </label>
                      <input
                        type="text"
                        maxLength={3}
                        value={fare.currency}
                        onChange={(e) => {
                          const next = [...fares];
                          next[idx] = { ...fare, currency: e.target.value.toUpperCase() };
                          setFares(next);
                        }}
                        className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm font-mono uppercase"
                      />
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={guard.isBusy}
                    onClick={() => void handleSaveFare(fare)}
                    className="min-h-[44px] px-5 rounded-xl bg-emerald-700 text-white text-sm font-semibold hover:bg-emerald-800 disabled:opacity-60"
                  >
                    {t.admin.saveFareBtn}
                  </button>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="space-y-5 max-w-3xl">
            <div>
              <h1 className="font-display text-2xl font-bold text-slate-900">Service & App Settings</h1>
              <p className="text-sm text-slate-500 mt-1">Control launch area, support contacts, and app notice without code changes.</p>
            </div>
            {appSettings ? (
              <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-medium text-slate-600 mb-1">Service city / area (Nepal)</label>
                    <select
                      value={appSettings.service_area_name}
                      onChange={(e) => {
                        const name = e.target.value;
                        const presets: Record<string,{lat:number;lng:number;radius:number}> = {
                          'Kathmandu Valley': {lat:27.7172,lng:85.3240,radius:18},
                          'Pokhara': {lat:28.2096,lng:83.9856,radius:12},
                          'Biratnagar': {lat:26.4525,lng:87.2718,radius:10},
                          'Bharatpur (Chitwan)': {lat:27.6833,lng:84.4333,radius:12},
                          'Butwal': {lat:27.7006,lng:83.4484,radius:10},
                          'Birgunj': {lat:27.0104,lng:84.8821,radius:10},
                          'Dharan': {lat:26.8065,lng:87.2846,radius:10},
                          'Nepalgunj': {lat:28.0500,lng:81.6167,radius:10},
                          'Dhangadhi': {lat:28.7014,lng:80.5898,radius:10},
                          'Janakpur': {lat:26.7288,lng:85.9263,radius:10},
                          'Hetauda': {lat:27.4287,lng:85.0322,radius:10},
                          'Itahari': {lat:26.6646,lng:87.2718,radius:10},
                        };
                        const p = presets[name];
                        setAppSettings({ ...appSettings, service_area_name: name, ...(p ? { service_area_lat: p.lat, service_area_lng: p.lng, service_area_radius_km: p.radius } : {}) });
                      }}
                      className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm bg-white"
                    >
                      {['Kathmandu Valley','Pokhara','Biratnagar','Bharatpur (Chitwan)','Butwal','Birgunj','Dharan','Nepalgunj','Dhangadhi','Janakpur','Hetauda','Itahari','Custom'].map((c) => (
                        <option key={c} value={c}>{c}</option>
                      ))}
                    </select>
                    <p className="text-[11px] text-slate-500 mt-1">Choosing a city auto-fills center & radius (you can adjust).</p>
                  </div>
                  <label className="flex items-center gap-2 text-sm text-slate-800">
                    <input type="checkbox" checked={!!appSettings.service_area_enabled} onChange={(e)=>setAppSettings({...appSettings, service_area_enabled: e.target.checked})} />
                    Enable service-area limit (geofence)
                  </label>
                  <label className="flex items-center gap-2 text-sm text-slate-800">
                    <input type="checkbox" checked={true} disabled />
                    Cash-only payments (launch mode)
                  </label>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">Center latitude</label>
                    <input type="number" step="0.0001" value={appSettings.service_area_lat} onChange={(e)=>setAppSettings({...appSettings, service_area_lat: Number(e.target.value)})} className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm font-mono" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">Center longitude</label>
                    <input type="number" step="0.0001" value={appSettings.service_area_lng} onChange={(e)=>setAppSettings({...appSettings, service_area_lng: Number(e.target.value)})} className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm font-mono" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">Service radius (km)</label>
                    <input type="number" step="1" min={1} max={200} value={appSettings.service_area_radius_km} onChange={(e)=>setAppSettings({...appSettings, service_area_radius_km: Number(e.target.value)})} className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm font-mono" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">Support phone</label>
                    <input type="text" value={appSettings.support_phone ?? ''} onChange={(e)=>setAppSettings({...appSettings, support_phone: e.target.value})} className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm" placeholder="+977-..." />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">Support WhatsApp</label>
                    <input type="text" value={appSettings.support_whatsapp ?? ''} onChange={(e)=>setAppSettings({...appSettings, support_whatsapp: e.target.value})} className="w-full min-h-[44px] rounded-xl border border-slate-300 px-3 text-sm" placeholder="+977-..." />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-medium text-slate-600 mb-1">Passenger/rider notice (banner text)</label>
                    <textarea value={appSettings.notice_text ?? ''} onChange={(e)=>setAppSettings({...appSettings, notice_text: e.target.value})} rows={2} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" placeholder="e.g. Cash-only launch in Kathmandu Valley." />
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <button type="button" disabled={guard.isBusy} onClick={() => void handleSaveAppSettings()} className="min-h-[44px] px-5 rounded-xl bg-emerald-700 text-white text-sm font-semibold hover:bg-emerald-800 disabled:opacity-60">Save settings</button>
                  <span className="text-xs text-slate-500">Server-enforced for trip requests when geofence is enabled.</span>
                </div>
              </div>
            ) : (
              <div className="bg-white rounded-2xl border border-slate-200 p-6 text-sm text-slate-600">Loading settings?</div>
            )}
            <div className="bg-white rounded-2xl border border-slate-200 p-5">
              <h2 className="text-sm font-semibold text-slate-900 mb-2">System status</h2>
              <ul className="text-xs text-slate-600 space-y-1.5">
                <li>? Payments: <span className="font-medium text-slate-800">Cash only</span> (digital gateway not configured)</li>
                <li>? Trip expiry: <span className="font-medium text-slate-800">enabled</span> (pg_cron every minute + client check)</li>
                <li>? Maps: OpenStreetMap/MapLibre (no paid map key)</li>
                <li>? App type: PWA (installable). Play Store needs TWA/Capacitor wrapper + signing (see checklist).</li>
              </ul>
            </div>
          </div>
        )}
      </main>

      {/* Trip Details Modal */}
      {selectedTrip && (
        <div className="fixed inset-0 z-50 flex items-center justify-end bg-slate-950/40 backdrop-blur-sm">
          <div className="w-full max-w-md h-full bg-white shadow-xl flex flex-col">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 className="font-display text-lg font-bold text-slate-900">
                {t.admin.tripDetailsTitle}
              </h2>
              <button
                type="button"
                onClick={() => setSelectedTrip(null)}
                className="min-w-[44px] min-h-[44px] flex items-center justify-center text-slate-600 hover:text-slate-900"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              <div className="h-48 rounded-xl overflow-hidden border border-slate-200">
                <RideMap
                  pickup={{ lat: selectedTrip.pickup_lat, lng: selectedTrip.pickup_lng }}
                  dropoff={{ lat: selectedTrip.dropoff_lat, lng: selectedTrip.dropoff_lng }}
                  fitRouteKey={`admin-trip-${selectedTrip.id}`}
                  className="w-full h-full"
                />
              </div>
              <div className="space-y-1 text-sm">
                <p className="font-semibold text-slate-900">
                  {t.tripStatus[selectedTrip.status]} ·{' '}
                  {formatMoney(selectedTrip.fare_amount, selectedTrip.currency)}
                </p>
                <p className="text-xs text-slate-500">
                  {selectedTrip.distance_km} {t.common.kmUnit} · {selectedTrip.payment_method} ({selectedTrip.payment_status})
                </p>
              </div>
              <div className="space-y-1.5 text-xs text-slate-700 py-3 border-y border-slate-100">
                <p><strong>Pickup:</strong> {selectedTrip.pickup_address}</p>
                <p><strong>Drop-off:</strong> {selectedTrip.dropoff_address}</p>
                {selectedTrip.cancel_reason && (
                  <p><strong>Cancel reason:</strong> {selectedTrip.cancel_reason}</p>
                )}
              </div>
              <div>
                <h3 className="text-xs font-semibold text-slate-900 mb-2">
                  {t.admin.eventsTimeline}
                </h3>
                <ul className="space-y-2 text-xs">
                  {selectedTripEvents.map((ev) => (
                    <li key={ev.id} className="flex items-center justify-between gap-2 text-slate-600">
                      <span className="capitalize font-medium text-slate-800">
                        {ev.event_type.replace(/_/g, ' ')}
                      </span>
                      <span className="tabular-nums text-slate-500">
                        {formatShortDate(ev.created_at)}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
