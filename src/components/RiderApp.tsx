import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Bike,
  Car,
  CheckCircle2,
  ExternalLink,
  FileText,
  History,
  LogOut,
  MapPin,
  Power,
  ShieldCheck,
  Upload,
  User,
  Wallet,
} from 'lucide-react';
import { getSupabaseClient } from '@/src/lib/supabase';
import { DEFAULT_MAP_CENTER, RideMap } from '@/src/components/RideMap';
import { RatingForm } from '@/src/components/RatingForm';
import { PWAInstallButton } from '@/src/components/PWAInstallButton';
import { AppNoticeBanner } from '@/src/components/AppNoticeBanner';
import { locationTracker } from '@/src/services/locationTracking';
import { buildExternalNavigationUrl } from '@/src/services/geocoding';
import { useActionGuard } from '@/src/hooks/useActionGuard';
import { formatMoney, formatShortDate, t } from '@/src/i18n/en';
import type {
  Coordinates,
  NearbyTripRequest,
  Profile,
  RiderApplication,
  Trip,
  Vehicle,
  VehicleType,
} from '@/src/types/database';

interface RiderAppProps {
  profile: Profile;
  onProfileUpdated: (p: Profile) => void;
  onSignOut: () => Promise<void>;
}

type RiderTab = 'requests' | 'documents' | 'earnings' | 'profile';

export const RiderApp: React.FC<RiderAppProps> = ({
  profile,
  onProfileUpdated,
  onSignOut,
}) => {
  const supabase = getSupabaseClient()!;
  const guard = useActionGuard();

  const [tab, setTab] = useState<RiderTab>('requests');
  const [vehicle, setVehicle] = useState<Vehicle | null>(null);
  const [application, setApplication] = useState<RiderApplication | null>(null);
  const [isOnline, setIsOnline] = useState(false);
  const [riderCoords, setRiderCoords] = useState<Coordinates>(DEFAULT_MAP_CENTER);
  const [showPermissionPrompt, setShowPermissionPrompt] = useState(false);

  const [requests, setRequests] = useState<NearbyTripRequest[]>([]);
  const [activeTrip, setActiveTrip] = useState<Trip | null>(null);
  const [completedTripToRate, setCompletedTripToRate] = useState<Trip | null>(null);
  const [hasRatedPassenger, setHasRatedPassenger] = useState(false);
  const [passengerInfo, setPassengerInfo] = useState<Pick<Profile, 'id' | 'full_name' | 'phone'> | null>(null);

  const [history, setHistory] = useState<Trip[]>([]);
  const [avgRating, setAvgRating] = useState<number | null>(null);

  // Vehicle form state
  const [vType, setVType] = useState<VehicleType>('bike');
  const [plateNumber, setPlateNumber] = useState('');
  const [makeModel, setMakeModel] = useState('');
  const [vColor, setVColor] = useState('');

  // Document paths
  const [licensePath, setLicensePath] = useState<string | null>(null);
  const [registrationPath, setRegistrationPath] = useState<string | null>(null);
  const [idDocPath, setIdDocPath] = useState<string | null>(null);
  const [uploadingSlot, setUploadingSlot] = useState<string | null>(null);

  // Profile form state
  const [editName, setEditName] = useState(profile.full_name);
  const [editPhone, setEditPhone] = useState(profile.phone);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const isApproved = application?.status === 'approved';

  const loadRiderState = useCallback(async () => {
    setLoading(true);
    try {
      const [vehRes, appRes, statusRes, activeRes] = await Promise.all([
        supabase.from('vehicles').select('*').eq('rider_id', profile.id).maybeSingle(),
        supabase.from('rider_applications').select('*').eq('rider_id', profile.id).maybeSingle(),
        supabase.from('rider_status').select('is_online').eq('rider_id', profile.id).maybeSingle(),
        supabase
          .from('trips')
          .select('*')
          .eq('rider_id', profile.id)
          .in('status', ['accepted', 'arrived', 'started'])
          .order('accepted_at', { ascending: false })
          .limit(1)
          .maybeSingle(),
      ]);

      const veh = (vehRes.data as Vehicle | null) ?? null;
      const app = (appRes.data as RiderApplication | null) ?? null;
      setVehicle(veh);
      if (veh) {
        setVType(veh.vehicle_type);
        setPlateNumber(veh.plate_number);
        setMakeModel(veh.make_model);
        setVColor(veh.color);
      }

      setApplication(app);
      if (app) {
        setLicensePath(app.license_doc_path);
        setRegistrationPath(app.registration_doc_path);
        setIdDocPath(app.id_doc_path);
      } else if (!veh) {
        setTab('documents');
      }

      const onlineFlag = Boolean((statusRes.data as { is_online?: boolean } | null)?.is_online);
      setIsOnline(onlineFlag);
      setActiveTrip((activeRes.data as Trip | null) ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setLoading(false);
    }
  }, [profile.id, supabase]);

  useEffect(() => {
    void loadRiderState();
  }, [loadRiderState]);

  const loadNearbyRequests = useCallback(async () => {
    if (!isOnline || !isApproved || activeTrip) {
      setRequests([]);
      return;
    }
    const { data, error: reqErr } = await supabase.rpc('list_nearby_requests');
    if (reqErr) {
      setError(reqErr.message);
      return;
    }
    setRequests((data as NearbyTripRequest[]) ?? []);
  }, [isOnline, isApproved, activeTrip, supabase]);

  useEffect(() => {
    void loadNearbyRequests();
  }, [loadNearbyRequests]);

  // Keep location tracking service synced with online & activeTrip state
  useEffect(() => {
    if (isOnline && isApproved && !profile.blocked) {
      const mode = activeTrip ? 'trip' : 'idle';
      if (locationTracker.isRunning()) {
        locationTracker.setMode(mode);
      } else {
        void locationTracker.start(mode, {
          onPosition: (snap) => setRiderCoords({ lat: snap.lat, lng: snap.lng }),
          onError: (msg) => setError(msg),
        });
      }
    } else if (locationTracker.isRunning()) {
      void locationTracker.stop(false);
    }
  }, [isOnline, isApproved, profile.blocked, activeTrip]);

  // Cleanup GPS watch on unmount
  useEffect(() => {
    return () => {
      void locationTracker.stop(false);
    };
  }, []);

  // Load passenger details for active or just-completed trip
  useEffect(() => {
    const trip = activeTrip ?? completedTripToRate;
    if (!trip) {
      setPassengerInfo(null);
      return;
    }
    supabase
      .from('profiles')
      .select('id, full_name, phone')
      .eq('id', trip.passenger_id)
      .maybeSingle()
      .then(({ data }) => {
        setPassengerInfo((data as Pick<Profile, 'id' | 'full_name' | 'phone'> | null) ?? null);
      });
  }, [activeTrip, completedTripToRate, supabase]);

  // Realtime listener for incoming trips & application updates
  useEffect(() => {
    const channel = supabase
      .channel(`rider-feed-${profile.id}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'trips' },
        () => {
          void loadNearbyRequests();
          if (activeTrip) {
            supabase
              .from('trips')
              .select('*')
              .eq('id', activeTrip.id)
              .maybeSingle()
              .then(({ data }) => {
                const updated = data as Trip | null;
                if (!updated) return;
                if (['accepted', 'arrived', 'started'].includes(updated.status)) {
                  setActiveTrip(updated);
                } else if (updated.status === 'cancelled') {
                  setActiveTrip(null);
                  setNotice('The passenger cancelled this trip.');
                }
              });
          }
        }
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'rider_applications',
          filter: `rider_id=eq.${profile.id}`,
        },
        (payload) => {
          const updated = payload.new as RiderApplication;
          if (updated?.id) setApplication(updated);
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [profile.id, activeTrip, loadNearbyRequests, supabase]);

  const loadEarnings = useCallback(async () => {
    const [tripsRes, ratingsRes] = await Promise.all([
      supabase
        .from('trips')
        .select('*')
        .eq('rider_id', profile.id)
        .order('requested_at', { ascending: false })
        .limit(50),
      supabase.from('ratings').select('score').eq('ratee_id', profile.id),
    ]);
    setHistory((tripsRes.data as Trip[]) ?? []);
    const scores = ((ratingsRes.data as { score: number }[]) ?? []).map((r) => r.score);
    if (scores.length > 0) {
      setAvgRating(scores.reduce((a, b) => a + b, 0) / scores.length);
    } else {
      setAvgRating(null);
    }
  }, [profile.id, supabase]);

  useEffect(() => {
    if (tab === 'earnings') void loadEarnings();
  }, [tab, loadEarnings]);

  const handleToggleOnlineClick = async () => {
    setError(null);
    setNotice(null);
    if (isOnline) {
      await guard.run('toggleOnline', async () => {
        await locationTracker.stop(true);
        setIsOnline(false);
        setRequests([]);
      });
    } else {
      // Explain why location permission is needed BEFORE requesting browser GPS
      setShowPermissionPrompt(true);
    }
  };

  const confirmGoOnlineWithPermission = async () => {
    setShowPermissionPrompt(false);
    await guard.run('goOnline', async () => {
      setError(null);
      try {
        const pos = await locationTracker.requestOneShotPosition();
        setRiderCoords(pos);
        const { error: upErr } = await supabase.rpc('update_location', {
          p_lat: pos.lat,
          p_lng: pos.lng,
          p_online: true,
          p_heading: null,
          p_speed_mps: null,
        });
        if (upErr) throw upErr;
        setIsOnline(true);
        await locationTracker.start(activeTrip ? 'trip' : 'idle', {
          onPosition: (snap) => setRiderCoords({ lat: snap.lat, lng: snap.lng }),
          onError: (msg) => setError(msg),
        });
      } catch (err) {
        setError(err instanceof Error ? err.message : t.common.errorGeneric);
      }
    });
  };

  const handleAcceptTrip = async (tripId: string) => {
    await guard.run(`accept-${tripId}`, async () => {
      setError(null);
      const { data, error: aErr } = await supabase.rpc('accept_trip', { p_trip_id: tripId });
      if (aErr) {
        setError(aErr.message);
        void loadNearbyRequests();
        return;
      }
      setActiveTrip(data as Trip);
      setRequests([]);
      locationTracker.setMode('trip');
    });
  };

  const handleAdvanceTrip = async (nextStatus: 'arrived' | 'started' | 'completed') => {
    if (!activeTrip) return;
    await guard.run(`status-${nextStatus}`, async () => {
      setError(null);
      const { data, error: uErr } = await supabase.rpc('update_trip', {
        p_trip_id: activeTrip.id,
        p_next_status: nextStatus,
      });
      if (uErr) {
        setError(uErr.message);
        return;
      }
      const updated = data as Trip;
      if (nextStatus === 'completed') {
        setActiveTrip(null);
        setCompletedTripToRate(updated);
        setHasRatedPassenger(false);
        locationTracker.setMode('idle');
      } else {
        setActiveTrip(updated);
      }
    });
  };

  const handleConfirmCash = async () => {
    if (!completedTripToRate) return;
    await guard.run('cash', async () => {
      setError(null);
      const { data, error: cErr } = await supabase.rpc('confirm_cash_payment', {
        p_trip_id: completedTripToRate.id,
      });
      if (cErr) {
        setError(cErr.message);
        return;
      }
      setCompletedTripToRate(data as Trip);
      setNotice(t.rider.cashCollectedDone);
    });
  };

  const handleRatePassenger = async (score: number, comment: string) => {
    if (!completedTripToRate) return;
    await guard.run('ratePassenger', async () => {
      setError(null);
      const { error: rErr } = await supabase.rpc('rate_trip', {
        p_trip_id: completedTripToRate.id,
        p_score: score,
        p_comment: comment,
      });
      if (rErr) {
        setError(rErr.message);
        return;
      }
      setHasRatedPassenger(true);
    });
  };

  const handleSaveVehicle = async (e: React.FormEvent) => {
    e.preventDefault();
    await guard.run('saveVehicle', async () => {
      setError(null);
      setNotice(null);
      const payload = {
        rider_id: profile.id,
        vehicle_type: vType,
        plate_number: plateNumber.trim().toUpperCase(),
        make_model: makeModel.trim(),
        color: vColor.trim(),
      };
      const { data, error: vErr } = await supabase
        .from('vehicles')
        .upsert(payload, { onConflict: 'rider_id' })
        .select()
        .single();
      if (vErr) {
        setError(vErr.message);
        return;
      }
      setVehicle(data as Vehicle);
      setNotice('Vehicle details saved.');
    });
  };

  const handleFileUpload = async (
    slot: 'license' | 'registration' | 'id',
    file: File
  ) => {
    if (file.size > 5 * 1024 * 1024) {
      setError('Files must be smaller than 5 MB.');
      return;
    }
    setUploadingSlot(slot);
    setError(null);
    try {
      const ext = file.name.split('.').pop()?.replace(/[^a-zA-Z0-9]/g, '') || 'jpg';
      const path = `${profile.id}/${slot}-${Date.now()}.${ext}`;
      const { error: upErr } = await supabase.storage
        .from('rider-documents')
        .upload(path, file, { upsert: true });
      if (upErr) throw upErr;

      if (slot === 'license') setLicensePath(path);
      if (slot === 'registration') setRegistrationPath(path);
      if (slot === 'id') setIdDocPath(path);
    } catch (err) {
      setError(err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setUploadingSlot(null);
    }
  };

  const handleSubmitApplication = async () => {
    await guard.run('submitApp', async () => {
      setError(null);
      setNotice(null);
      if (!vehicle) {
        setError('Save your vehicle details first.');
        return;
      }
      const { data, error: appErr } = await supabase
        .from('rider_applications')
        .upsert(
          {
            rider_id: profile.id,
            license_doc_path: licensePath,
            registration_doc_path: registrationPath,
            id_doc_path: idDocPath,
            status: 'pending',
            submitted_at: new Date().toISOString(),
          },
          { onConflict: 'rider_id' }
        )
        .select()
        .single();
      if (appErr) {
        setError(appErr.message);
        return;
      }
      setApplication(data as RiderApplication);
      setNotice('Application submitted for administrator review.');
    });
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    await guard.run('riderProfile', async () => {
      setError(null);
      setNotice(null);
      const { data, error: pErr } = await supabase
        .from('profiles')
        .update({ full_name: editName.trim(), phone: editPhone.trim() })
        .eq('id', profile.id)
        .select()
        .single();
      if (pErr) {
        setError(pErr.message);
        return;
      }
      onProfileUpdated(data as Profile);
      setNotice(t.passenger.profileUpdated);
    });
  };

  const completedHistory = history.filter((tr) => tr.status === 'completed');
  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);
  const currency = completedHistory[0]?.currency ?? t.common.currencyFallback;
  const totalEarnings = completedHistory
    .filter((tr) => tr.payment_status === 'paid')
    .reduce((acc, tr) => acc + Number(tr.fare_amount), 0);
  const todayEarnings = completedHistory
    .filter((tr) => tr.payment_status === 'paid' && tr.completed_at && new Date(tr.completed_at) >= todayStart)
    .reduce((acc, tr) => acc + Number(tr.fare_amount), 0);

  return (
    <div className="h-[100dvh] flex flex-col bg-[#F7F8FA]">
      {/* Compact Top Bar */}
      <header className="shrink-0 h-14 px-4 lg:px-6 bg-white border-b border-slate-200 flex items-center justify-between gap-4 z-30">
        <span className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
          {t.brand}
        </span>

        <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
          {[
            { id: 'requests' as const, label: t.nav.requests },
            { id: 'documents' as const, label: t.nav.documents },
            { id: 'earnings' as const, label: t.nav.earnings },
            { id: 'profile' as const, label: t.nav.profile },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`whitespace-nowrap shrink-0 py-1 ${
                tab === item.id
                  ? 'text-emerald-800 border-b-2 border-emerald-700'
                  : 'hover:text-slate-900'
              }`}
            >
              {item.label}
            </button>
          ))}
        </nav>

        <div className="flex items-center gap-2 shrink-0">
          {isApproved && !profile.blocked && (
            <button
              type="button"
              disabled={guard.isBusy}
              onClick={() => void handleToggleOnlineClick()}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold min-h-[40px] whitespace-nowrap transition-colors ${
                isOnline
                  ? 'bg-emerald-700 text-white hover:bg-emerald-800'
                  : 'bg-slate-200 text-slate-800 hover:bg-slate-300'
              }`}
            >
              <Power className="w-3.5 h-3.5" />
              <span>{isOnline ? t.rider.online : t.rider.offline}</span>
            </button>
          )}
          <PWAInstallButton compact />
        </div>
      </header>
      <AppNoticeBanner />

      {/* Main Content */}
      <main className="flex-1 min-h-0 flex flex-col lg:flex-row relative overflow-hidden">
        {loading ? (
          <div className="flex-1 flex items-center justify-center text-sm text-slate-500">
            {t.common.loading}
          </div>
        ) : tab === 'requests' ? (
          <>
            {/* Interactive Map */}
            <div className="relative flex-1 min-h-[240px] lg:min-h-0 lg:flex-[1.3]">
              <RideMap
                center={riderCoords}
                pickup={
                  activeTrip
                    ? { lat: activeTrip.pickup_lat, lng: activeTrip.pickup_lng }
                    : requests[0]
                    ? { lat: requests[0].pickup_lat, lng: requests[0].pickup_lng }
                    : null
                }
                dropoff={
                  activeTrip
                    ? { lat: activeTrip.dropoff_lat, lng: activeTrip.dropoff_lng }
                    : requests[0]
                    ? { lat: requests[0].dropoff_lat, lng: requests[0].dropoff_lng }
                    : null
                }
                riderLocation={isOnline ? riderCoords : null}
                fitRouteKey={activeTrip ? `rider-trip-${activeTrip.id}-${activeTrip.status}` : ''}
                className="w-full h-full"
              />
            </div>

            {/* Dispatch Panel */}
            <section className="shrink-0 lg:w-[440px] max-h-[58vh] lg:max-h-none overflow-y-auto bg-white border-t lg:border-t-0 lg:border-l border-slate-200 p-4 lg:p-6 space-y-4">
              {profile.blocked && (
                <div className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-3 text-sm text-red-900">
                  <strong>{t.common.blockedAccountTitle}:</strong> {t.common.blockedAccountBody}
                </div>
              )}
              {error && (
                <div className="flex items-start gap-2 rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-sm text-red-800">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}
              {notice && (
                <div className="flex items-start gap-2 rounded-xl bg-emerald-50 border border-emerald-200 px-3.5 py-2.5 text-sm text-emerald-900">
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{notice}</span>
                </div>
              )}

              {!isApproved ? (
                <div className="rounded-xl bg-amber-50 border border-amber-200 p-4 space-y-3">
                  <div className="flex items-start gap-2.5">
                    <ShieldCheck className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
                    <div>
                      <h2 className="text-sm font-semibold text-amber-950">
                        {application?.status === 'pending'
                          ? t.rider.statusPendingTitle
                          : application?.status === 'rejected'
                          ? t.rider.statusRejectedTitle
                          : t.rider.statusMissingTitle}
                      </h2>
                      <p className="mt-1 text-xs text-amber-900 leading-relaxed">
                        {application?.status === 'pending'
                          ? t.rider.statusPendingBody
                          : application?.status === 'rejected'
                          ? application.reviewer_notes || t.rider.statusRejectedBody
                          : t.rider.statusMissingBody}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setTab('documents')}
                    className="w-full min-h-[44px] rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800"
                  >
                    {t.nav.documents}
                  </button>
                </div>
              ) : activeTrip ? (
                <div className="space-y-4">
                  <div>
                    <p className="text-xs text-slate-500">{t.rider.activeTripTitle}</p>
                    <h2 className="font-display text-lg font-bold text-slate-900">
                      {t.tripStatus[activeTrip.status]}
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">{t.rider.locationTripNote}</p>
                  </div>

                  <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 flex items-center justify-between">
                    <div>
                      <p className="text-sm font-semibold text-slate-900">
                        {passengerInfo?.full_name || 'Passenger'}
                      </p>
                      <p className="text-xs text-slate-600 tabular-nums mt-0.5">
                        {activeTrip.distance_km} {t.common.kmUnit}
                        {' · '}
                        {activeTrip.payment_method === 'cash' ? t.common.cash : t.common.digital}
                      </p>
                    </div>
                    <p className="font-mono tabular-nums text-lg font-bold text-slate-900">
                      {formatMoney(activeTrip.fare_amount, activeTrip.currency)}
                    </p>
                  </div>

                  <div className="space-y-2 text-sm py-2 border-y border-slate-100">
                    <div className="flex items-start gap-2.5">
                      <span className="w-2.5 h-2.5 rounded-full bg-emerald-700 mt-1.5 shrink-0" />
                      <span className="text-slate-800">{activeTrip.pickup_address}</span>
                    </div>
                    <div className="flex items-start gap-2.5">
                      <span className="w-2.5 h-2.5 rounded-sm bg-slate-900 mt-1.5 shrink-0" />
                      <span className="text-slate-800">{activeTrip.dropoff_address}</span>
                    </div>
                  </div>

                  <a
                    href={buildExternalNavigationUrl(
                      activeTrip.status === 'started' ? activeTrip.dropoff_lat : activeTrip.pickup_lat,
                      activeTrip.status === 'started' ? activeTrip.dropoff_lng : activeTrip.pickup_lng
                    )}
                    target="_blank"
                    rel="noreferrer"
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white text-slate-900 text-sm font-medium hover:bg-slate-50 flex items-center justify-center gap-2"
                  >
                    <ExternalLink className="w-4 h-4" />
                    <span>{t.rider.navigateBtn}</span>
                  </a>

                  {activeTrip.status === 'accepted' && (
                    <button
                      type="button"
                      disabled={guard.isBusy}
                      onClick={() => void handleAdvanceTrip('arrived')}
                      className="w-full min-h-[48px] rounded-xl bg-emerald-700 text-white text-sm font-semibold hover:bg-emerald-800 disabled:opacity-60"
                    >
                      {t.rider.markArrivedBtn}
                    </button>
                  )}

                  {activeTrip.status === 'arrived' && (
                    <button
                      type="button"
                      disabled={guard.isBusy}
                      onClick={() => void handleAdvanceTrip('started')}
                      className="w-full min-h-[48px] rounded-xl bg-emerald-700 text-white text-sm font-semibold hover:bg-emerald-800 disabled:opacity-60"
                    >
                      {t.rider.startTripBtn}
                    </button>
                  )}

                  {activeTrip.status === 'started' && (
                    <button
                      type="button"
                      disabled={guard.isBusy}
                      onClick={() => void handleAdvanceTrip('completed')}
                      className="w-full min-h-[48px] rounded-xl bg-emerald-700 text-white text-sm font-semibold hover:bg-emerald-800 disabled:opacity-60"
                    >
                      {t.rider.completeTripBtn}
                    </button>
                  )}
                </div>
              ) : completedTripToRate ? (
                <div className="space-y-4">
                  <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 flex items-center justify-between">
                    <div>
                      <p className="text-xs text-slate-500">
                        {t.tripStatus.completed} · {completedTripToRate.payment_method}
                      </p>
                      <p className="font-mono tabular-nums text-2xl font-bold text-slate-900 mt-0.5">
                        {formatMoney(completedTripToRate.fare_amount, completedTripToRate.currency)}
                      </p>
                    </div>
                    <span className="text-xs font-medium text-slate-600 capitalize">
                      {completedTripToRate.payment_status}
                    </span>
                  </div>

                  {completedTripToRate.payment_method === 'cash' &&
                    completedTripToRate.payment_status !== 'paid' && (
                      <button
                        type="button"
                        disabled={guard.isBusy}
                        onClick={() => void handleConfirmCash()}
                        className="w-full min-h-[48px] rounded-xl bg-emerald-700 text-white text-sm font-semibold hover:bg-emerald-800 disabled:opacity-60"
                      >
                        {t.rider.confirmCashBtn}
                      </button>
                    )}

                  {!hasRatedPassenger ? (
                    <RatingForm
                      title={t.rider.ratePassengerTitle}
                      submitting={guard.busyKey === 'ratePassenger'}
                      onSubmit={handleRatePassenger}
                    />
                  ) : (
                    <p className="text-sm font-medium text-emerald-800">Rating saved.</p>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      setCompletedTripToRate(null);
                      setHasRatedPassenger(false);
                      void loadNearbyRequests();
                    }}
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 text-slate-800 text-sm font-medium"
                  >
                    {t.rider.finishTripBtn}
                  </button>
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="font-display text-lg font-bold text-slate-900">
                      {t.rider.requestsTitle}
                    </h2>
                    {isOnline && (
                      <span className="text-xs text-slate-500 tabular-nums">
                        {requests.length} open
                      </span>
                    )}
                  </div>

                  {isOnline && (
                    <p className="text-xs text-slate-500">{t.rider.locationIdleNote}</p>
                  )}

                  {!isOnline ? (
                    <div className="rounded-xl bg-slate-50 border border-slate-200 p-5 text-center space-y-3">
                      <p className="text-sm text-slate-600">{t.rider.requestsOffline}</p>
                      <button
                        type="button"
                        onClick={() => void handleToggleOnlineClick()}
                        className="min-h-[46px] px-6 rounded-xl bg-emerald-700 text-white text-sm font-semibold hover:bg-emerald-800"
                      >
                        {t.rider.goOnline}
                      </button>
                    </div>
                  ) : requests.length === 0 ? (
                    <div className="rounded-xl bg-slate-50 border border-slate-200 p-6 text-center text-sm text-slate-500">
                      {t.rider.requestsEmpty}
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {requests.map((req) => (
                        <div
                          key={req.id}
                          className="rounded-xl border border-slate-200 p-4 space-y-3 bg-white"
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                              <p className="text-sm font-semibold text-slate-900 truncate">
                                {req.passenger_name || 'Passenger'}
                              </p>
                              <p className="text-xs text-slate-500 tabular-nums mt-0.5">
                                {req.pickup_distance_km !== null
                                  ? `${req.pickup_distance_km} ${t.common.kmUnit} ${t.rider.pickupDistanceLabel.toLowerCase()} · `
                                  : ''}
                                {req.distance_km} {t.common.kmUnit} {t.rider.tripDistanceLabel.toLowerCase()}
                                {' · '}
                                {req.payment_method === 'cash' ? t.common.cash : t.common.digital}
                              </p>
                            </div>
                            <span className="font-mono tabular-nums text-base font-bold text-emerald-800 shrink-0">
                              {formatMoney(req.fare_amount, req.currency)}
                            </span>
                          </div>
                          <div className="space-y-1 text-xs text-slate-700">
                            <p className="truncate">From: {req.pickup_address}</p>
                            <p className="truncate">To: {req.dropoff_address}</p>
                          </div>
                          <button
                            type="button"
                            disabled={guard.isBusy}
                            onClick={() => void handleAcceptTrip(req.id)}
                            className="w-full min-h-[46px] rounded-xl bg-emerald-700 text-white text-sm font-semibold hover:bg-emerald-800 disabled:opacity-60"
                          >
                            {guard.busyKey === `accept-${req.id}`
                              ? t.rider.acceptingBtn
                              : t.rider.acceptBtn}
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </section>
          </>
        ) : tab === 'documents' ? (
          <div className="flex-1 overflow-y-auto p-4 lg:p-8">
            <div className="max-w-2xl mx-auto space-y-6">
              <div>
                <h1 className="font-display text-2xl font-bold text-slate-900">
                  {t.rider.docsSectionTitle}
                </h1>
                <p className="text-sm text-slate-500 mt-1">
                  Status: <strong className="capitalize text-slate-900">{application?.status ?? 'not submitted'}</strong>
                  {application?.reviewer_notes ? ` · ${application.reviewer_notes}` : ''}
                </p>
              </div>

              {error && (
                <p className="rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-800">{error}</p>
              )}
              {notice && (
                <p className="rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-3 text-sm text-emerald-900">{notice}</p>
              )}

              {/* Vehicle details */}
              <form
                onSubmit={handleSaveVehicle}
                className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4"
              >
                <h2 className="text-base font-semibold text-slate-900">{t.rider.vehicleSectionTitle}</h2>
                <div className="grid grid-cols-2 gap-3">
                  {(['bike', 'car'] as VehicleType[]).map((vt) => (
                    <button
                      key={vt}
                      type="button"
                      onClick={() => setVType(vt)}
                      className={`min-h-[48px] rounded-xl border flex items-center justify-center gap-2 text-sm font-semibold ${
                        vType === vt
                          ? 'border-emerald-700 bg-emerald-50 text-emerald-950'
                          : 'border-slate-200 text-slate-700'
                      }`}
                    >
                      {vt === 'bike' ? <Bike className="w-4 h-4" /> : <Car className="w-4 h-4" />}
                      <span>{vt === 'bike' ? t.common.bike : t.common.car}</span>
                    </button>
                  ))}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="plate" className="block text-xs font-medium text-slate-700 mb-1">
                      {t.rider.plateNumberLabel}
                    </label>
                    <input
                      id="plate"
                      type="text"
                      required
                      value={plateNumber}
                      onChange={(e) => setPlateNumber(e.target.value)}
                      placeholder={t.rider.platePlaceholder}
                      className="w-full min-h-[46px] rounded-xl border border-slate-300 px-3.5 text-sm font-mono uppercase"
                    />
                  </div>
                  <div>
                    <label htmlFor="make" className="block text-xs font-medium text-slate-700 mb-1">
                      {t.rider.makeModelLabel}
                    </label>
                    <input
                      id="make"
                      type="text"
                      value={makeModel}
                      onChange={(e) => setMakeModel(e.target.value)}
                      placeholder={t.rider.makeModelPlaceholder}
                      className="w-full min-h-[46px] rounded-xl border border-slate-300 px-3.5 text-sm"
                    />
                  </div>
                </div>
                <div>
                  <label htmlFor="color" className="block text-xs font-medium text-slate-700 mb-1">
                    {t.rider.colorLabel}
                  </label>
                  <input
                    id="color"
                    type="text"
                    value={vColor}
                    onChange={(e) => setVColor(e.target.value)}
                    placeholder={t.rider.colorPlaceholder}
                    className="w-full min-h-[46px] rounded-xl border border-slate-300 px-3.5 text-sm"
                  />
                </div>
                <button
                  type="submit"
                  disabled={guard.isBusy}
                  className="min-h-[46px] px-5 rounded-xl bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800 disabled:opacity-60"
                >
                  {t.rider.saveVehicleBtn}
                </button>
              </form>

              {/* Document Uploads */}
              <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
                <h2 className="text-base font-semibold text-slate-900">{t.rider.docsSectionTitle}</h2>
                {[
                  { slot: 'license' as const, label: t.rider.licenseLabel, path: licensePath },
                  { slot: 'registration' as const, label: t.rider.registrationLabel, path: registrationPath },
                  { slot: 'id' as const, label: t.rider.idLabel, path: idDocPath },
                ].map(({ slot, label, path }) => (
                  <div
                    key={slot}
                    className="flex items-center justify-between gap-4 py-3 border-b border-slate-100 last:border-b-0"
                  >
                    <div>
                      <p className="text-sm font-medium text-slate-900">{label}</p>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {path ? t.rider.uploaded : t.rider.uploadFile}
                      </p>
                    </div>
                    <label className="cursor-pointer inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-xs font-medium text-slate-800 hover:bg-slate-50 min-h-[44px] shrink-0">
                      <Upload className="w-4 h-4" />
                      <span>{uploadingSlot === slot ? t.common.loading : path ? 'Replace' : 'Upload'}</span>
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp,application/pdf"
                        className="sr-only"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) void handleFileUpload(slot, file);
                        }}
                      />
                    </label>
                  </div>
                ))}

                <button
                  type="button"
                  disabled={guard.isBusy || !vehicle}
                  onClick={() => void handleSubmitApplication()}
                  className="w-full min-h-[48px] rounded-xl bg-emerald-700 text-white text-sm font-semibold hover:bg-emerald-800 disabled:opacity-50"
                >
                  {application?.status === 'rejected'
                    ? t.rider.resubmitApplicationBtn
                    : t.rider.submitApplicationBtn}
                </button>
              </div>
            </div>
          </div>
        ) : tab === 'earnings' ? (
          <div className="flex-1 overflow-y-auto p-4 lg:p-8">
            <div className="max-w-3xl mx-auto space-y-6">
              <h1 className="font-display text-2xl font-bold text-slate-900">
                {t.rider.earningsTitle}
              </h1>

              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                {[
                  { label: t.rider.todayEarnings, value: formatMoney(todayEarnings, currency) },
                  { label: t.rider.totalEarnings, value: formatMoney(totalEarnings, currency) },
                  { label: t.rider.completedTrips, value: String(completedHistory.length) },
                  { label: t.rider.avgRating, value: avgRating !== null ? `${avgRating.toFixed(1)} / 5` : '—' },
                ].map((stat) => (
                  <div key={stat.label} className="bg-white rounded-2xl border border-slate-200 p-4">
                    <p className="text-xs text-slate-500">{stat.label}</p>
                    <p className="font-mono tabular-nums text-lg font-bold text-slate-900 mt-1">
                      {stat.value}
                    </p>
                  </div>
                ))}
              </div>

              {history.length === 0 ? (
                <p className="py-12 text-center text-sm text-slate-500">{t.rider.historyEmpty}</p>
              ) : (
                <div className="bg-white rounded-2xl border border-slate-200 divide-y divide-slate-100">
                  {history.map((trip) => (
                    <div key={trip.id} className="p-4 flex items-start justify-between gap-4">
                      <div className="min-w-0 space-y-1">
                        <p className="text-sm font-semibold text-slate-900 truncate">
                          {trip.dropoff_address}
                        </p>
                        <p className="text-xs text-slate-500 tabular-nums">
                          {formatShortDate(trip.requested_at)} · {t.tripStatus[trip.status]} · {trip.distance_km} {t.common.kmUnit}
                        </p>
                      </div>
                      <div className="text-right shrink-0">
                        <p className="font-mono tabular-nums text-sm font-semibold text-slate-900">
                          {formatMoney(trip.fare_amount, trip.currency)}
                        </p>
                        <p className="text-xs text-slate-500 capitalize">{trip.payment_status}</p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="flex-1 overflow-y-auto p-4 lg:p-8">
            <div className="max-w-lg mx-auto bg-white rounded-2xl border border-slate-200 p-6 space-y-5">
              <div>
                <h1 className="font-display text-xl font-bold text-slate-900">{t.rider.profileTitle}</h1>
                <p className="text-sm text-slate-500 mt-0.5">{profile.email}</p>
              </div>
              {notice && <p className="rounded-xl bg-emerald-50 border border-emerald-200 px-3.5 py-2.5 text-sm text-emerald-900">{notice}</p>}
              {error && <p className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-sm text-red-800">{error}</p>}

              <form onSubmit={handleSaveProfile} className="space-y-4">
                <div>
                  <label htmlFor="r-name" className="block text-sm font-medium text-slate-800 mb-1.5">
                    {t.auth.fullNameLabel}
                  </label>
                  <input
                    id="r-name"
                    type="text"
                    required
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    className="w-full min-h-[46px] rounded-xl border border-slate-300 px-3.5 text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="r-phone" className="block text-sm font-medium text-slate-800 mb-1.5">
                    {t.auth.phoneLabel}
                  </label>
                  <input
                    id="r-phone"
                    type="tel"
                    required
                    value={editPhone}
                    onChange={(e) => setEditPhone(e.target.value)}
                    className="w-full min-h-[46px] rounded-xl border border-slate-300 px-3.5 text-sm"
                  />
                </div>
                <button
                  type="submit"
                  disabled={guard.isBusy}
                  className="w-full min-h-[48px] rounded-xl bg-emerald-700 text-white text-sm font-semibold hover:bg-emerald-800 disabled:opacity-60"
                >
                  {t.common.save}
                </button>
              </form>

              <div className="pt-4 border-t border-slate-200 space-y-3">
                <PWAInstallButton />
                <p className="text-center text-xs text-slate-500">
                  <a href="/terms.html" target="_blank" rel="noopener noreferrer" className="text-emerald-800 hover:underline">Terms of Service</a>
                  {' ? '}
                  <a href="/privacy.html" target="_blank" rel="noopener noreferrer" className="text-emerald-800 hover:underline">Privacy Policy</a>
                </p>
                <button
                  type="button"
                  onClick={() => void onSignOut()}
                  className="w-full min-h-[46px] rounded-xl border border-slate-300 text-slate-800 text-sm font-medium hover:bg-slate-50 flex items-center justify-center gap-2"
                >
                  <LogOut className="w-4 h-4" />
                  <span>{t.common.signOut}</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </main>

      {/* Mobile Bottom Navigation */}
      <nav className="md:hidden shrink-0 h-16 pb-safe bg-white/95 backdrop-blur-md border-t border-slate-200 grid grid-cols-4 items-center z-30">
        {[
          { id: 'requests' as const, label: t.nav.requests, Icon: MapPin },
          { id: 'documents' as const, label: t.nav.documents, Icon: FileText },
          { id: 'earnings' as const, label: t.nav.earnings, Icon: Wallet },
          { id: 'profile' as const, label: t.nav.profile, Icon: User },
        ].map(({ id, label, Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`min-h-[48px] flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${
              tab === id ? 'text-emerald-800' : 'text-slate-500'
            }`}
          >
            <Icon className="w-5 h-5" />
            <span>{label}</span>
          </button>
        ))}
      </nav>

      {/* Pre-prompt explaining WHY location permission is needed */}
      {showPermissionPrompt && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 backdrop-blur-sm p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-xl border border-slate-200 space-y-4">
            <h3 className="font-display text-lg font-bold text-slate-900">
              {t.rider.permissionTitle}
            </h3>
            <p className="text-sm text-slate-600 leading-relaxed">{t.rider.permissionBody}</p>
            <p className="text-xs text-slate-500">{t.rider.locationIdleNote}</p>
            <div className="space-y-2 pt-1">
              <button
                type="button"
                onClick={() => void confirmGoOnlineWithPermission()}
                className="w-full min-h-[48px] rounded-xl bg-emerald-700 text-white text-sm font-semibold hover:bg-emerald-800"
              >
                {t.rider.permissionAllow}
              </button>
              <button
                type="button"
                onClick={() => setShowPermissionPrompt(false)}
                className="w-full min-h-[44px] rounded-xl border border-slate-300 text-slate-700 text-sm font-medium"
              >
                {t.rider.permissionNotNow}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
