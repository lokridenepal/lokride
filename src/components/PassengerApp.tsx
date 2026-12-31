import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Bike,
  Car,
  CheckCircle2,
  Clock,
  CreditCard,
  Crosshair,
  History,
  LogOut,
  MapPin,
  Navigation,
  Phone,
  User,
  Wallet,
} from 'lucide-react';
import { getSupabaseClient } from '@/src/lib/supabase';
import { DEFAULT_MAP_CENTER, RideMap } from '@/src/components/RideMap';
import { RatingForm } from '@/src/components/RatingForm';
import { PWAInstallButton } from '@/src/components/PWAInstallButton';
import { locationTracker } from '@/src/services/locationTracking';
import { formatCoords, reverseGeocode } from '@/src/services/geocoding';
import { useActionGuard } from '@/src/hooks/useActionGuard';
import { formatMoney, formatShortDate, t } from '@/src/i18n/en';
import type {
  Coordinates,
  FareEstimate,
  PaymentMethod,
  Profile,
  RiderLiveLocation,
  Trip,
  Vehicle,
  VehicleType,
} from '@/src/types/database';

interface PassengerAppProps {
  profile: Profile;
  onProfileUpdated: (p: Profile) => void;
  onSignOut: () => Promise<void>;
}

type PassengerTab = 'home' | 'history' | 'profile';
type PinStep = 'none' | 'pickup' | 'dropoff';

const ACTIVE_STATUSES = new Set(['requested', 'accepted', 'arrived', 'started']);

export const PassengerApp: React.FC<PassengerAppProps> = ({
  profile,
  onProfileUpdated,
  onSignOut,
}) => {
  const supabase = getSupabaseClient()!;
  const guard = useActionGuard();

  const [tab, setTab] = useState<PassengerTab>('home');
  const [mapCenter, setMapCenter] = useState<Coordinates>(DEFAULT_MAP_CENTER);
  const [crosshairCenter, setCrosshairCenter] = useState<Coordinates>(DEFAULT_MAP_CENTER);
  const [pinStep, setPinStep] = useState<PinStep>('pickup');
  const [pickup, setPickup] = useState<Coordinates | null>(null);
  const [pickupAddress, setPickupAddress] = useState('');
  const [dropoff, setDropoff] = useState<Coordinates | null>(null);
  const [dropoffAddress, setDropoffAddress] = useState('');
  const [vehicleType, setVehicleType] = useState<VehicleType>('bike');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash');
  const [estimate, setEstimate] = useState<FareEstimate | null>(null);
  const [estimating, setEstimating] = useState(false);

  const [activeTrip, setActiveTrip] = useState<Trip | null>(null);
  const [completedTripToReview, setCompletedTripToReview] = useState<Trip | null>(null);
  const [riderProfile, setRiderProfile] = useState<Pick<Profile, 'id' | 'full_name' | 'phone'> | null>(null);
  const [riderVehicle, setRiderVehicle] = useState<Vehicle | null>(null);
  const [riderLiveLoc, setRiderLiveLoc] = useState<RiderLiveLocation | null>(null);
  const [hasRatedCurrent, setHasRatedCurrent] = useState(false);
  const [countdownSec, setCountdownSec] = useState(0);
  const [cancelReason, setCancelReason] = useState('');
  const [showCancelBox, setShowCancelBox] = useState(false);

  const [history, setHistory] = useState<Trip[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);

  const [editName, setEditName] = useState(profile.full_name);
  const [editPhone, setEditPhone] = useState(profile.phone);

  const [locating, setLocating] = useState(false);
  const [loadingInitial, setLoadingInitial] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const geocodeAbortRef = useRef<AbortController | null>(null);

  const displayTrip = activeTrip ?? completedTripToReview;

  // Load current active trip on mount / reopen
  const loadActiveTrip = useCallback(async () => {
    setLoadingInitial(true);
    try {
      await supabase.rpc('expire_stale_trips');
      const { data, error: fetchErr } = await supabase
        .from('trips')
        .select('*')
        .eq('passenger_id', profile.id)
        .in('status', ['requested', 'accepted', 'arrived', 'started'])
        .order('requested_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (fetchErr) throw fetchErr;
      setActiveTrip((data as Trip | null) ?? null);
      if (data) {
        setPinStep('none');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setLoadingInitial(false);
    }
  }, [profile.id, supabase]);

  useEffect(() => {
    void loadActiveTrip();
  }, [loadActiveTrip]);

  // Grab current GPS once on startup
  const locateUser = useCallback(async () => {
    setLocating(true);
    setError(null);
    try {
      const coords = await locationTracker.requestOneShotPosition();
      setMapCenter(coords);
      setCrosshairCenter(coords);
      if (!pickup && !displayTrip) {
        setPickup(coords);
        const addr = await reverseGeocode(coords.lat, coords.lng);
        setPickupAddress(addr);
        setPinStep('dropoff');
      }
    } catch {
      setNotice(t.passenger.gpsUnavailable);
    } finally {
      setLocating(false);
    }
  }, [pickup, displayTrip]);

  useEffect(() => {
    if (!displayTrip && !pickup) {
      void locateUser();
    }
  }, []);

  // Load assigned rider info and live location when trip has a rider
  const loadRiderDetails = useCallback(
    async (trip: Trip) => {
      if (!trip.rider_id) {
        setRiderProfile(null);
        setRiderVehicle(null);
        setRiderLiveLoc(null);
        return;
      }

      const [profRes, vehRes, locRes] = await Promise.all([
        supabase
          .from('profiles')
          .select('id, full_name, phone')
          .eq('id', trip.rider_id)
          .maybeSingle(),
        supabase
          .from('vehicles')
          .select('*')
          .eq('rider_id', trip.rider_id)
          .maybeSingle(),
        ACTIVE_STATUSES.has(trip.status)
          ? supabase.rpc('get_trip_rider_location', { p_trip_id: trip.id })
          : Promise.resolve({ data: null }),
      ]);

      setRiderProfile((profRes.data as Pick<Profile, 'id' | 'full_name' | 'phone'> | null) ?? null);
      setRiderVehicle((vehRes.data as Vehicle | null) ?? null);
      setRiderLiveLoc((locRes.data as RiderLiveLocation | null) ?? null);
    },
    [supabase]
  );

  useEffect(() => {
    if (displayTrip?.rider_id) {
      void loadRiderDetails(displayTrip);
    } else {
      setRiderProfile(null);
      setRiderVehicle(null);
      setRiderLiveLoc(null);
    }
  }, [displayTrip?.id, displayTrip?.rider_id, displayTrip?.status, loadRiderDetails]);

  // Realtime subscription for passenger's trips
  useEffect(() => {
    const channel = supabase
      .channel(`passenger-trips-${profile.id}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'trips',
          filter: `passenger_id=eq.${profile.id}`,
        },
        (payload) => {
          const updated = payload.new as Trip;
          if (!updated?.id) return;
          if (ACTIVE_STATUSES.has(updated.status)) {
            setActiveTrip(updated);
            setCompletedTripToReview(null);
            setPinStep('none');
          } else if (updated.status === 'completed') {
            setActiveTrip(null);
            setCompletedTripToReview(updated);
            setHasRatedCurrent(false);
            setRiderLiveLoc(null);
          } else {
            // expired or cancelled
            setActiveTrip(null);
            setCompletedTripToReview(updated);
            setRiderLiveLoc(null);
          }
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [profile.id, supabase]);

  // Realtime subscription for assigned rider GPS location during active trip
  useEffect(() => {
    if (!activeTrip?.rider_id || !ACTIVE_STATUSES.has(activeTrip.status)) return;

    const channel = supabase
      .channel(`rider-loc-${activeTrip.id}`)
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'rider_status',
          filter: `rider_id=eq.${activeTrip.rider_id}`,
        },
        async () => {
          const { data } = await supabase.rpc('get_trip_rider_location', {
            p_trip_id: activeTrip.id,
          });
          if (data) setRiderLiveLoc(data as RiderLiveLocation);
        }
      )
      .subscribe();

    const pollId = window.setInterval(async () => {
      const { data } = await supabase.rpc('get_trip_rider_location', {
        p_trip_id: activeTrip.id,
      });
      if (data) setRiderLiveLoc(data as RiderLiveLocation);
    }, 10_000);

    return () => {
      window.clearInterval(pollId);
      void supabase.removeChannel(channel);
    };
  }, [activeTrip?.id, activeTrip?.rider_id, activeTrip?.status, supabase]);

  // Countdown timer for requested trip (3 minutes expiry)
  useEffect(() => {
    if (!activeTrip || activeTrip.status !== 'requested') {
      setCountdownSec(0);
      return;
    }

    const tick = () => {
      const remaining = Math.max(
        0,
        Math.ceil((new Date(activeTrip.expires_at).getTime() - Date.now()) / 1000)
      );
      setCountdownSec(remaining);
      if (remaining === 0) {
        void supabase.rpc('expire_stale_trips').then(() => loadActiveTrip());
      }
    };

    tick();
    const id = window.setInterval(tick, 1_000);
    return () => window.clearInterval(id);
  }, [activeTrip, supabase, loadActiveTrip]);

  // Server-side fare estimate whenever pickup, dropoff, or vehicleType changes
  useEffect(() => {
    if (!pickup || !dropoff || displayTrip) {
      setEstimate(null);
      return;
    }

    let cancelled = false;
    setEstimating(true);
    setError(null);

    supabase
      .rpc('estimate_fare', {
        p_pickup_lat: pickup.lat,
        p_pickup_lng: pickup.lng,
        p_dropoff_lat: dropoff.lat,
        p_dropoff_lng: dropoff.lng,
        p_vehicle_type: vehicleType,
      })
      .then(({ data, error: estErr }) => {
        if (cancelled) return;
        if (estErr) {
          setError(estErr.message);
          setEstimate(null);
        } else {
          setEstimate(data as FareEstimate);
        }
        setEstimating(false);
      });

    return () => {
      cancelled = true;
    };
  }, [pickup, dropoff, vehicleType, displayTrip, supabase]);

  // Load history when tab opened
  const loadHistory = useCallback(async () => {
    setHistoryLoading(true);
    try {
      const { data, error: hErr } = await supabase
        .from('trips')
        .select('*')
        .eq('passenger_id', profile.id)
        .order('requested_at', { ascending: false })
        .limit(50);
      if (hErr) throw hErr;
      setHistory((data as Trip[]) ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : t.common.errorGeneric);
    } finally {
      setHistoryLoading(false);
    }
  }, [profile.id, supabase]);

  useEffect(() => {
    if (tab === 'history') void loadHistory();
  }, [tab, loadHistory]);

  const confirmPin = async () => {
    geocodeAbortRef.current?.abort();
    const ctrl = new AbortController();
    geocodeAbortRef.current = ctrl;

    const coords = { ...crosshairCenter };
    if (pinStep === 'pickup') {
      setPickup(coords);
      setPickupAddress(formatCoords(coords.lat, coords.lng));
      setPinStep(dropoff ? 'none' : 'dropoff');
      const addr = await reverseGeocode(coords.lat, coords.lng, ctrl.signal);
      if (!ctrl.signal.aborted) setPickupAddress(addr);
    } else if (pinStep === 'dropoff') {
      setDropoff(coords);
      setDropoffAddress(formatCoords(coords.lat, coords.lng));
      setPinStep('none');
      const addr = await reverseGeocode(coords.lat, coords.lng, ctrl.signal);
      if (!ctrl.signal.aborted) setDropoffAddress(addr);
    }
  };

  const handleRequestRide = async () => {
    if (!pickup || !dropoff) return;
    await guard.run('request', async () => {
      setError(null);
      setNotice(null);
      const { data, error: reqErr } = await supabase.rpc('request_trip', {
        p_pickup_lat: pickup.lat,
        p_pickup_lng: pickup.lng,
        p_pickup_address: pickupAddress || formatCoords(pickup.lat, pickup.lng),
        p_dropoff_lat: dropoff.lat,
        p_dropoff_lng: dropoff.lng,
        p_dropoff_address: dropoffAddress || formatCoords(dropoff.lat, dropoff.lng),
        p_vehicle_type: vehicleType,
        p_payment_method: paymentMethod,
      });
      if (reqErr) {
        setError(reqErr.message);
        return;
      }
      setActiveTrip(data as Trip);
      setCompletedTripToReview(null);
      setPinStep('none');
    });
  };

  const handleCancelTrip = async () => {
    if (!activeTrip) return;
    await guard.run('cancel', async () => {
      setError(null);
      const { data, error: cErr } = await supabase.rpc('cancel_trip', {
        p_trip_id: activeTrip.id,
        p_reason: cancelReason.trim(),
      });
      if (cErr) {
        setError(cErr.message);
        return;
      }
      setActiveTrip(null);
      setCompletedTripToReview(data as Trip);
      setShowCancelBox(false);
      setCancelReason('');
    });
  };

  const handleDigitalPayment = async () => {
    if (!completedTripToReview) return;
    await guard.run('pay', async () => {
      setError(null);
      setNotice(null);
      const { data, error: fnErr } = await supabase.functions.invoke('create-payment-intent', {
        body: { trip_id: completedTripToReview.id },
      });
      if (fnErr) {
        setNotice(t.passenger.digitalPayUnavailable);
        return;
      }
      if (data?.client_secret) {
        setNotice(`Payment reference created (${data.payment_reference}). Complete confirmation with your card provider.`);
      } else if (data?.error) {
        setNotice(String(data.error));
      }
    });
  };

  const handleSubmitRating = async (score: number, comment: string) => {
    if (!completedTripToReview) return;
    await guard.run('rate', async () => {
      setError(null);
      const { error: rErr } = await supabase.rpc('rate_trip', {
        p_trip_id: completedTripToReview.id,
        p_score: score,
        p_comment: comment,
      });
      if (rErr) {
        setError(rErr.message);
        return;
      }
      setHasRatedCurrent(true);
      setNotice(t.passenger.ratingSubmitted);
    });
  };

  const handleResetToBooking = () => {
    setCompletedTripToReview(null);
    setHasRatedCurrent(false);
    setShowCancelBox(false);
    setCancelReason('');
    setNotice(null);
    setError(null);
    setPinStep(pickup ? (dropoff ? 'none' : 'dropoff') : 'pickup');
  };

  const handleRetryExpired = async () => {
    if (!completedTripToReview) return;
    const prev = completedTripToReview;
    setPickup({ lat: prev.pickup_lat, lng: prev.pickup_lng });
    setPickupAddress(prev.pickup_address);
    setDropoff({ lat: prev.dropoff_lat, lng: prev.dropoff_lng });
    setDropoffAddress(prev.dropoff_address);
    setVehicleType(prev.vehicle_type);
    setPaymentMethod(prev.payment_method);
    setCompletedTripToReview(null);
    setPinStep('none');
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    await guard.run('profile', async () => {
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

  const formatCountdown = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m}:${String(s).padStart(2, '0')}`;
  };

  const fitKey = displayTrip
    ? `trip-${displayTrip.id}-${displayTrip.status}-${riderLiveLoc ? 'r' : 'n'}`
    : pickup && dropoff && pinStep === 'none'
    ? `route-${pickup.lat.toFixed(4)}-${dropoff.lat.toFixed(4)}`
    : '';

  return (
    <div className="h-[100dvh] flex flex-col bg-[#F7F8FA]">
      {/* Compact Top Bar */}
      <header className="shrink-0 h-14 px-4 lg:px-6 bg-white border-b border-slate-200 flex items-center justify-between gap-4 z-30">
        <span className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
          {t.brand}
        </span>

        <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
          <button
            type="button"
            onClick={() => setTab('home')}
            className={`whitespace-nowrap shrink-0 py-1 ${tab === 'home' ? 'text-emerald-800 border-b-2 border-emerald-700' : 'hover:text-slate-900'}`}
          >
            {t.nav.home}
          </button>
          <button
            type="button"
            onClick={() => setTab('history')}
            className={`whitespace-nowrap shrink-0 py-1 ${tab === 'history' ? 'text-emerald-800 border-b-2 border-emerald-700' : 'hover:text-slate-900'}`}
          >
            {t.nav.history}
          </button>
          <button
            type="button"
            onClick={() => setTab('profile')}
            className={`whitespace-nowrap shrink-0 py-1 ${tab === 'profile' ? 'text-emerald-800 border-b-2 border-emerald-700' : 'hover:text-slate-900'}`}
          >
            {t.nav.profile}
          </button>
        </nav>

        <div className="flex items-center gap-2 shrink-0">
          <PWAInstallButton compact />
          <button
            type="button"
            onClick={() => void onSignOut()}
            className="hidden md:inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 min-h-[40px]"
          >
            <LogOut className="w-4 h-4" />
            <span>{t.common.signOut}</span>
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 min-h-0 flex flex-col lg:flex-row relative overflow-hidden">
        {profile.blocked && (
          <div className="absolute inset-x-4 top-4 z-40 rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-900 shadow-sm">
            <strong className="font-semibold">{t.common.blockedAccountTitle}:</strong>{' '}
            {t.common.blockedAccountBody}
          </div>
        )}

        {tab === 'home' && (
          <>
            {/* Interactive Map Pane */}
            <div className="relative flex-1 min-h-[260px] lg:min-h-0 lg:flex-[1.35]">
              <RideMap
                center={mapCenter}
                pickup={
                  displayTrip
                    ? { lat: displayTrip.pickup_lat, lng: displayTrip.pickup_lng }
                    : pickup
                }
                dropoff={
                  displayTrip
                    ? { lat: displayTrip.dropoff_lat, lng: displayTrip.dropoff_lng }
                    : dropoff
                }
                riderLocation={riderLiveLoc ? { lat: riderLiveLoc.lat, lng: riderLiveLoc.lng } : null}
                riderHeading={riderLiveLoc?.heading ?? null}
                crosshairMode={displayTrip ? 'none' : pinStep}
                onCenterMoveEnd={(c) => setCrosshairCenter(c)}
                fitRouteKey={fitKey}
                className="w-full h-full"
              />

              {/* GPS Recenter floating button */}
              {!displayTrip && (
                <button
                  type="button"
                  onClick={() => void locateUser()}
                  disabled={locating}
                  aria-label={t.passenger.useCurrentLocation}
                  className="absolute right-3 bottom-12 z-20 min-w-[44px] min-h-[44px] rounded-xl bg-white border border-slate-200 shadow-md flex items-center justify-center text-slate-800 hover:bg-slate-50 active:scale-95 transition-all"
                >
                  <Crosshair className={`w-5 h-5 ${locating ? 'animate-spin text-emerald-700' : ''}`} />
                </button>
              )}

              {/* Crosshair confirm overlay */}
              {!displayTrip && pinStep !== 'none' && (
                <div className="absolute left-3 right-16 bottom-3 z-20 bg-white/95 backdrop-blur-sm border border-slate-200 rounded-xl shadow-md px-3.5 py-2.5 flex items-center justify-between gap-3">
                  <span className="text-xs font-medium text-slate-700 truncate">
                    {pinStep === 'pickup' ? t.passenger.setPickupBtn : t.passenger.setDropoffBtn}
                  </span>
                  <button
                    type="button"
                    onClick={() => void confirmPin()}
                    className="min-h-[40px] px-4 rounded-lg bg-emerald-700 text-white text-xs font-semibold hover:bg-emerald-800 whitespace-nowrap shrink-0"
                  >
                    {t.common.confirm}
                  </button>
                </div>
              )}
            </div>

            {/* Bottom Sheet (mobile) / Side Panel (desktop) */}
            <section className="shrink-0 lg:w-[440px] xl:w-[460px] max-h-[56vh] lg:max-h-none overflow-y-auto bg-white border-t lg:border-t-0 lg:border-l border-slate-200 p-4 lg:p-6 space-y-4">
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

              {loadingInitial ? (
                <p className="py-8 text-center text-sm text-slate-500">{t.common.loading}</p>
              ) : activeTrip ? (
                <div className="space-y-4">
                  {/* Status Header */}
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <h2 className="font-display text-lg font-bold text-slate-900">
                        {t.tripStatus[activeTrip.status]}
                      </h2>
                      <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                        {activeTrip.vehicle_type === 'bike' ? t.common.bike : t.common.car}
                        {' · '}
                        {activeTrip.distance_km} {t.common.kmUnit}
                        {' · '}
                        {formatMoney(activeTrip.fare_amount, activeTrip.currency)}
                      </p>
                    </div>
                    {activeTrip.status === 'requested' && (
                      <div className="text-right">
                        <span className="block text-xs text-slate-500">{t.passenger.expiresIn}</span>
                        <span className="font-mono tabular-nums text-base font-semibold text-amber-700">
                          {formatCountdown(countdownSec)}
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Route summary */}
                  <div className="space-y-2 py-3 border-y border-slate-100 text-sm">
                    <div className="flex items-start gap-2.5">
                      <span className="w-2.5 h-2.5 rounded-full bg-emerald-700 mt-1.5 shrink-0" />
                      <span className="text-slate-800">{activeTrip.pickup_address}</span>
                    </div>
                    <div className="flex items-start gap-2.5">
                      <span className="w-2.5 h-2.5 rounded-sm bg-slate-900 mt-1.5 shrink-0" />
                      <span className="text-slate-800">{activeTrip.dropoff_address}</span>
                    </div>
                  </div>

                  {/* Searching message */}
                  {activeTrip.status === 'requested' && (
                    <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 text-sm text-slate-600 flex items-start gap-3">
                      <Clock className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
                      <div>
                        <p className="font-medium text-slate-900">{t.passenger.searchingTitle}</p>
                        <p className="mt-0.5 text-xs text-slate-500">{t.passenger.searchingSubtitle}</p>
                      </div>
                    </div>
                  )}

                  {/* Assigned Rider details */}
                  {riderProfile && (
                    <div className="rounded-xl border border-slate-200 p-4 space-y-3">
                      <div className="flex items-center justify-between gap-3">
                        <div>
                          <p className="text-xs text-slate-500">{t.passenger.riderHeading}</p>
                          <p className="text-base font-semibold text-slate-900">
                            {riderProfile.full_name || 'Assigned rider'}
                          </p>
                          {riderVehicle && (
                            <p className="text-xs text-slate-600 mt-0.5 font-mono">
                              {riderVehicle.make_model || riderVehicle.vehicle_type}
                              {riderVehicle.color ? ` · ${riderVehicle.color}` : ''}
                              {' · '}
                              {riderVehicle.plate_number}
                            </p>
                          )}
                        </div>
                        {riderProfile.phone && (
                          <a
                            href={`tel:${riderProfile.phone.replace(/[^\d+]/g, '')}`}
                            className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-700 text-white px-3.5 py-2.5 text-xs font-semibold hover:bg-emerald-800 min-h-[44px] shrink-0"
                          >
                            <Phone className="w-4 h-4" />
                            <span>{t.passenger.callRider}</span>
                          </a>
                        )}
                      </div>
                      <p className="text-xs text-slate-500 flex items-center gap-1.5">
                        <Navigation className="w-3.5 h-3.5 text-emerald-700" />
                        <span>
                          {riderLiveLoc ? t.passenger.liveGpsActive : t.passenger.waitingGps}
                        </span>
                      </p>
                    </div>
                  )}

                  {/* Cancel control (allowed before trip starts) */}
                  {['requested', 'accepted', 'arrived'].includes(activeTrip.status) && (
                    <div className="pt-2">
                      {!showCancelBox ? (
                        <button
                          type="button"
                          onClick={() => setShowCancelBox(true)}
                          className="w-full min-h-[44px] rounded-xl border border-red-200 bg-white text-red-700 text-sm font-medium hover:bg-red-50 transition-colors"
                        >
                          {t.passenger.cancelTripBtn}
                        </button>
                      ) : (
                        <div className="space-y-2.5 rounded-xl border border-red-200 bg-red-50/50 p-3.5">
                          <input
                            type="text"
                            value={cancelReason}
                            onChange={(e) => setCancelReason(e.target.value)}
                            placeholder={t.passenger.cancelReasonPlaceholder}
                            className="w-full min-h-[44px] rounded-lg border border-red-200 bg-white px-3 text-sm text-slate-900"
                          />
                          <div className="grid grid-cols-2 gap-2">
                            <button
                              type="button"
                              onClick={() => setShowCancelBox(false)}
                              className="min-h-[44px] rounded-lg border border-slate-300 bg-white text-sm font-medium text-slate-700"
                            >
                              {t.common.back}
                            </button>
                            <button
                              type="button"
                              disabled={guard.isBusy}
                              onClick={() => void handleCancelTrip()}
                              className="min-h-[44px] rounded-lg bg-red-700 text-white text-sm font-semibold hover:bg-red-800 disabled:opacity-60"
                            >
                              {t.passenger.cancelTripBtn}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ) : completedTripToReview ? (
                <div className="space-y-4">
                  {completedTripToReview.status === 'expired' ? (
                    <div className="space-y-3">
                      <h2 className="font-display text-lg font-bold text-amber-800">
                        {t.passenger.expiredTitle}
                      </h2>
                      <p className="text-sm text-slate-600">{t.passenger.expiredSubtitle}</p>
                      <button
                        type="button"
                        onClick={() => void handleRetryExpired()}
                        className="w-full min-h-[48px] rounded-xl bg-emerald-700 text-white text-sm font-semibold hover:bg-emerald-800"
                      >
                        {t.passenger.retryRideBtn}
                      </button>
                      <button
                        type="button"
                        onClick={handleResetToBooking}
                        className="w-full min-h-[44px] rounded-xl border border-slate-300 text-slate-700 text-sm font-medium"
                      >
                        {t.passenger.doneBtn}
                      </button>
                    </div>
                  ) : completedTripToReview.status === 'cancelled' ? (
                    <div className="space-y-3">
                      <h2 className="font-display text-lg font-bold text-slate-900">
                        {t.tripStatus.cancelled}
                      </h2>
                      <p className="text-sm text-slate-600">
                        {completedTripToReview.cancel_reason || 'This trip was cancelled.'}
                      </p>
                      <button
                        type="button"
                        onClick={handleResetToBooking}
                        className="w-full min-h-[48px] rounded-xl bg-slate-900 text-white text-sm font-semibold"
                      >
                        {t.passenger.doneBtn}
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-5">
                      <div>
                        <h2 className="font-display text-lg font-bold text-slate-900">
                          {t.passenger.paymentSummaryTitle}
                        </h2>
                        <div className="mt-3 rounded-xl bg-slate-50 border border-slate-200 p-4 flex items-center justify-between">
                          <div>
                            <p className="text-xs text-slate-500">
                              {completedTripToReview.payment_method === 'cash'
                                ? t.common.cash
                                : t.common.digital}
                              {' · '}
                              {completedTripToReview.payment_status}
                            </p>
                            <p className="font-mono tabular-nums text-2xl font-bold text-slate-900 mt-0.5">
                              {formatMoney(completedTripToReview.fare_amount, completedTripToReview.currency)}
                            </p>
                          </div>
                          <span className="text-xs font-medium text-slate-600 tabular-nums">
                            {completedTripToReview.distance_km} {t.common.kmUnit}
                          </span>
                        </div>
                        {completedTripToReview.payment_status !== 'paid' && (
                          <div className="mt-3 space-y-2">
                            <p className="text-xs text-slate-600">{t.passenger.cashSummaryNote}</p>
                            <button
                              type="button"
                              disabled={guard.isBusy}
                              onClick={() => void handleDigitalPayment()}
                              className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white text-slate-900 text-sm font-medium hover:bg-slate-50 flex items-center justify-center gap-2"
                            >
                              <CreditCard className="w-4 h-4" />
                              <span>{t.passenger.digitalPayBtn}</span>
                            </button>
                          </div>
                        )}
                      </div>

                      {!hasRatedCurrent ? (
                        <div className="pt-4 border-t border-slate-200">
                          <RatingForm
                            title={t.passenger.rateTitle}
                            subtitle={t.passenger.rateSubtitle}
                            submitting={guard.busyKey === 'rate'}
                            onSubmit={handleSubmitRating}
                          />
                        </div>
                      ) : (
                        <p className="text-sm font-medium text-emerald-800">{t.passenger.ratingSubmitted}</p>
                      )}

                      <button
                        type="button"
                        onClick={handleResetToBooking}
                        className="w-full min-h-[46px] rounded-xl bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800"
                      >
                        {t.passenger.doneBtn}
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                /* Booking Form */
                <div className="space-y-4">
                  <div className="space-y-2">
                    <button
                      type="button"
                      onClick={() => setPinStep('pickup')}
                      className={`w-full min-h-[52px] rounded-xl border px-3.5 py-2.5 text-left flex items-center gap-3 transition-colors ${
                        pinStep === 'pickup'
                          ? 'border-emerald-700 bg-emerald-50/60'
                          : 'border-slate-200 bg-white hover:bg-slate-50'
                      }`}
                    >
                      <span className="w-2.5 h-2.5 rounded-full bg-emerald-700 shrink-0" />
                      <div className="min-w-0 flex-1">
                        <span className="block text-xs text-slate-500">{t.passenger.pickupLabel}</span>
                        <span className="block text-sm font-medium text-slate-900 truncate">
                          {pickupAddress || t.passenger.setPickupBtn}
                        </span>
                      </div>
                      <MapPin className="w-4 h-4 text-slate-400 shrink-0" />
                    </button>

                    <button
                      type="button"
                      onClick={() => setPinStep('dropoff')}
                      className={`w-full min-h-[52px] rounded-xl border px-3.5 py-2.5 text-left flex items-center gap-3 transition-colors ${
                        pinStep === 'dropoff'
                          ? 'border-slate-900 bg-slate-100/70'
                          : 'border-slate-200 bg-white hover:bg-slate-50'
                      }`}
                    >
                      <span className="w-2.5 h-2.5 rounded-sm bg-slate-900 shrink-0" />
                      <div className="min-w-0 flex-1">
                        <span className="block text-xs text-slate-500">{t.passenger.dropoffLabel}</span>
                        <span className="block text-sm font-medium text-slate-900 truncate">
                          {dropoffAddress || t.passenger.setDropoffBtn}
                        </span>
                      </div>
                      <MapPin className="w-4 h-4 text-slate-400 shrink-0" />
                    </button>
                  </div>

                  {/* Vehicle Selector */}
                  <div>
                    <span className="block text-xs font-medium text-slate-600 mb-2">
                      {t.passenger.chooseVehicle}
                    </span>
                    <div className="grid grid-cols-2 gap-2.5">
                      {(['bike', 'car'] as VehicleType[]).map((vt) => {
                        const selected = vehicleType === vt;
                        return (
                          <button
                            key={vt}
                            type="button"
                            onClick={() => setVehicleType(vt)}
                            className={`min-h-[52px] rounded-xl border px-3.5 py-2.5 flex items-center justify-center gap-2 text-sm font-semibold transition-colors ${
                              selected
                                ? 'border-emerald-700 bg-emerald-50 text-emerald-950'
                                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                            }`}
                          >
                            {vt === 'bike' ? (
                              <Bike className={`w-5 h-5 ${selected ? 'text-emerald-700' : 'text-slate-500'}`} />
                            ) : (
                              <Car className={`w-5 h-5 ${selected ? 'text-emerald-700' : 'text-slate-500'}`} />
                            )}
                            <span>{vt === 'bike' ? t.common.bike : t.common.car}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Payment Method */}
                  <div className="grid grid-cols-2 gap-2.5">
                    {(['cash', 'digital'] as PaymentMethod[]).map((pm) => {
                      const selected = paymentMethod === pm;
                      return (
                        <button
                          key={pm}
                          type="button"
                          onClick={() => setPaymentMethod(pm)}
                          className={`min-h-[44px] rounded-xl border px-3 py-2 flex items-center justify-center gap-2 text-xs font-medium transition-colors ${
                            selected
                              ? 'border-slate-900 bg-slate-900 text-white'
                              : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          {pm === 'cash' ? <Wallet className="w-4 h-4" /> : <CreditCard className="w-4 h-4" />}
                          <span>{pm === 'cash' ? t.common.cash : t.common.digital}</span>
                        </button>
                      );
                    })}
                  </div>

                  {/* Server Fare Estimate */}
                  {pickup && dropoff && (
                    <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-2">
                      {estimating ? (
                        <p className="text-sm text-slate-500">{t.passenger.calculatingFare}</p>
                      ) : estimate ? (
                        <>
                          <div className="flex items-baseline justify-between gap-2">
                            <span className="text-xs font-medium text-slate-600">
                              {t.passenger.fareEstimateTitle}
                            </span>
                            <span className="font-mono tabular-nums text-xl font-bold text-slate-900">
                              {formatMoney(estimate.fare_amount, estimate.currency)}
                            </span>
                          </div>
                          <div className="flex items-center gap-2 text-xs text-slate-500 tabular-nums">
                            <span>
                              {estimate.distance_km} {t.common.kmUnit}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>
                              ~{estimate.estimated_minutes} {t.common.minUnit}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>
                              Base {formatMoney(estimate.base_fare, estimate.currency)}
                            </span>
                          </div>
                        </>
                      ) : null}
                    </div>
                  )}

                  <button
                    type="button"
                    disabled={!pickup || !dropoff || !estimate || guard.isBusy || profile.blocked}
                    onClick={() => void handleRequestRide()}
                    className="w-full min-h-[48px] rounded-xl bg-emerald-700 text-white text-sm font-semibold hover:bg-emerald-800 disabled:opacity-50 active:scale-[0.99] transition-all"
                  >
                    {guard.busyKey === 'request'
                      ? t.passenger.requestingBtn
                      : t.passenger.requestRideBtn}
                  </button>
                </div>
              )}
            </section>
          </>
        )}

        {tab === 'history' && (
          <div className="flex-1 overflow-y-auto p-4 lg:p-8">
            <div className="max-w-3xl mx-auto space-y-4">
              <h1 className="font-display text-2xl font-bold text-slate-900">
                {t.passenger.historyTitle}
              </h1>
              {historyLoading ? (
                <p className="py-12 text-center text-sm text-slate-500">{t.common.loading}</p>
              ) : history.length === 0 ? (
                <p className="py-12 text-center text-sm text-slate-500">{t.passenger.historyEmpty}</p>
              ) : (
                <div className="bg-white rounded-2xl border border-slate-200 divide-y divide-slate-100">
                  {history.map((trip) => (
                    <div key={trip.id} className="p-4 flex items-start justify-between gap-4">
                      <div className="min-w-0 space-y-1">
                        <p className="text-sm font-semibold text-slate-900 truncate">
                          {trip.dropoff_address}
                        </p>
                        <p className="text-xs text-slate-500 truncate">
                          {trip.pickup_address}
                        </p>
                        <p className="text-xs text-slate-500 tabular-nums">
                          {formatShortDate(trip.requested_at)}
                          {' · '}
                          {t.tripStatus[trip.status]}
                          {' · '}
                          {trip.vehicle_type === 'bike' ? t.common.bike : t.common.car}
                          {' · '}
                          {trip.distance_km} {t.common.kmUnit}
                        </p>
                      </div>
                      <div className="text-right shrink-0">
                        <p className="font-mono tabular-nums text-sm font-semibold text-slate-900">
                          {formatMoney(trip.fare_amount, trip.currency)}
                        </p>
                        <p className="text-xs text-slate-500 capitalize">
                          {trip.payment_status}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {tab === 'profile' && (
          <div className="flex-1 overflow-y-auto p-4 lg:p-8">
            <div className="max-w-lg mx-auto bg-white rounded-2xl border border-slate-200 p-6 space-y-5">
              <div>
                <h1 className="font-display text-xl font-bold text-slate-900">
                  {t.passenger.profileTitle}
                </h1>
                <p className="text-sm text-slate-500 mt-0.5">{profile.email}</p>
              </div>

              {notice && (
                <p className="rounded-xl bg-emerald-50 border border-emerald-200 px-3.5 py-2.5 text-sm text-emerald-900">
                  {notice}
                </p>
              )}
              {error && (
                <p className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-sm text-red-800">
                  {error}
                </p>
              )}

              <form onSubmit={handleSaveProfile} className="space-y-4">
                <div>
                  <label htmlFor="p-name" className="block text-sm font-medium text-slate-800 mb-1.5">
                    {t.auth.fullNameLabel}
                  </label>
                  <input
                    id="p-name"
                    type="text"
                    required
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    className="w-full min-h-[46px] rounded-xl border border-slate-300 px-3.5 text-sm text-slate-900"
                  />
                </div>
                <div>
                  <label htmlFor="p-phone" className="block text-sm font-medium text-slate-800 mb-1.5">
                    {t.auth.phoneLabel}
                  </label>
                  <input
                    id="p-phone"
                    type="tel"
                    required
                    value={editPhone}
                    onChange={(e) => setEditPhone(e.target.value)}
                    className="w-full min-h-[46px] rounded-xl border border-slate-300 px-3.5 text-sm text-slate-900"
                  />
                </div>
                <button
                  type="submit"
                  disabled={guard.isBusy}
                  className="w-full min-h-[48px] rounded-xl bg-emerald-700 text-white text-sm font-semibold hover:bg-emerald-800 disabled:opacity-60"
                >
                  {guard.busyKey === 'profile' ? t.common.saving : t.common.save}
                </button>
              </form>

              <div className="pt-4 border-t border-slate-200 space-y-3">
                <PWAInstallButton />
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

      {/* Mobile Bottom Tab Bar */}
      <nav className="md:hidden shrink-0 h-16 pb-safe bg-white/95 backdrop-blur-md border-t border-slate-200 grid grid-cols-3 items-center z-30">
        {[
          { id: 'home' as const, label: t.nav.home, Icon: MapPin },
          { id: 'history' as const, label: t.nav.history, Icon: History },
          { id: 'profile' as const, label: t.nav.profile, Icon: User },
        ].map(({ id, label, Icon }) => {
          const active = tab === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`min-h-[48px] flex flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${
                active ? 'text-emerald-800' : 'text-slate-500'
              }`}
            >
              <Icon className="w-5 h-5" />
              <span>{label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
};
