-- ============================================================================
-- LokRide â€” Ride-Sharing Platform Schema (Supabase / PostgreSQL + PostGIS)
-- Single source of truth for Passenger, Rider (Driver), and Admin apps.
-- Run this entire file in Supabase SQL Editor.
-- ============================================================================

-- 1. Extensions
CREATE EXTENSION IF NOT EXISTS postgis WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

-- 2. Custom Enums
DO $$ BEGIN
  CREATE TYPE public.user_role AS ENUM ('passenger', 'rider', 'admin');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.vehicle_type AS ENUM ('bike', 'car');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.application_status AS ENUM ('pending', 'approved', 'rejected');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.trip_status AS ENUM (
    'requested',
    'accepted',
    'arrived',
    'started',
    'completed',
    'cancelled',
    'expired'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.payment_method AS ENUM ('cash', 'digital');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.payment_status AS ENUM ('pending', 'processing', 'paid', 'failed', 'refunded');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- 3. Utility Timestamp Trigger
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

-- 4. Tables

-- 4.1 Profiles
CREATE TABLE IF NOT EXISTS public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email text NOT NULL,
  full_name text NOT NULL DEFAULT '',
  phone text NOT NULL DEFAULT '',
  role public.user_role NOT NULL DEFAULT 'passenger',
  blocked boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 4.2 Vehicles (one active vehicle per rider)
CREATE TABLE IF NOT EXISTS public.vehicles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  rider_id uuid NOT NULL UNIQUE REFERENCES public.profiles(id) ON DELETE CASCADE,
  vehicle_type public.vehicle_type NOT NULL,
  plate_number text NOT NULL CHECK (char_length(trim(plate_number)) >= 2),
  make_model text NOT NULL DEFAULT '',
  color text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 4.3 Rider Applications (documents & approval workflow)
CREATE TABLE IF NOT EXISTS public.rider_applications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  rider_id uuid NOT NULL UNIQUE REFERENCES public.profiles(id) ON DELETE CASCADE,
  license_doc_path text,
  registration_doc_path text,
  id_doc_path text,
  status public.application_status NOT NULL DEFAULT 'pending',
  reviewer_notes text NOT NULL DEFAULT '',
  reviewed_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  submitted_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 4.4 Rider Live Status & PostGIS Location
CREATE TABLE IF NOT EXISTS public.rider_status (
  rider_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  is_online boolean NOT NULL DEFAULT false,
  location extensions.geography(Point, 4326),
  heading double precision,
  speed_mps double precision,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 4.5 Fare Settings (server-authoritative pricing)
CREATE TABLE IF NOT EXISTS public.fare_settings (
  vehicle_type public.vehicle_type PRIMARY KEY,
  base_fare numeric(10, 2) NOT NULL CHECK (base_fare >= 0),
  per_km_rate numeric(10, 2) NOT NULL CHECK (per_km_rate >= 0),
  minimum_fare numeric(10, 2) NOT NULL CHECK (minimum_fare >= 0),
  road_factor numeric(5, 2) NOT NULL DEFAULT 1.30 CHECK (road_factor >= 1.00 AND road_factor <= 3.00),
  search_radius_km numeric(6, 2) NOT NULL DEFAULT 8.00 CHECK (search_radius_km > 0 AND search_radius_km <= 50),
  currency text NOT NULL DEFAULT 'NPR' CHECK (char_length(currency) = 3),
  updated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Seed default fare settings if absent
INSERT INTO public.fare_settings (vehicle_type, base_fare, per_km_rate, minimum_fare, road_factor, search_radius_km, currency)
VALUES
  ('bike', 30.00, 18.00, 50.00, 1.30, 8.00, 'NPR'),
  ('car',  80.00, 42.00, 150.00, 1.30, 10.00, 'NPR')
ON CONFLICT (vehicle_type) DO NOTHING;

-- 4.6 Trips
CREATE TABLE IF NOT EXISTS public.trips (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  passenger_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  rider_id uuid REFERENCES public.profiles(id) ON DELETE RESTRICT,
  vehicle_type public.vehicle_type NOT NULL,
  status public.trip_status NOT NULL DEFAULT 'requested',
  pickup_location extensions.geography(Point, 4326) NOT NULL,
  pickup_lat double precision NOT NULL,
  pickup_lng double precision NOT NULL,
  pickup_address text NOT NULL DEFAULT '',
  dropoff_location extensions.geography(Point, 4326) NOT NULL,
  dropoff_lat double precision NOT NULL,
  dropoff_lng double precision NOT NULL,
  dropoff_address text NOT NULL DEFAULT '',
  distance_km numeric(10, 2) NOT NULL CHECK (distance_km >= 0),
  fare_amount numeric(10, 2) NOT NULL CHECK (fare_amount >= 0),
  currency text NOT NULL DEFAULT 'NPR',
  payment_method public.payment_method NOT NULL DEFAULT 'cash',
  payment_status public.payment_status NOT NULL DEFAULT 'pending',
  payment_reference text,
  paid_at timestamptz,
  cancel_reason text,
  cancelled_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  expires_at timestamptz NOT NULL,
  requested_at timestamptz NOT NULL DEFAULT now(),
  accepted_at timestamptz,
  arrived_at timestamptz,
  started_at timestamptz,
  completed_at timestamptz,
  cancelled_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Enforce one active trip per passenger and one active trip per rider
CREATE UNIQUE INDEX IF NOT EXISTS idx_one_active_trip_per_passenger
  ON public.trips (passenger_id)
  WHERE status IN ('requested', 'accepted', 'arrived', 'started');

CREATE UNIQUE INDEX IF NOT EXISTS idx_one_active_trip_per_rider
  ON public.trips (rider_id)
  WHERE rider_id IS NOT NULL AND status IN ('accepted', 'arrived', 'started');

-- Spatial & lookup indexes
CREATE INDEX IF NOT EXISTS idx_rider_status_location
  ON public.rider_status USING GIST (location);
CREATE INDEX IF NOT EXISTS idx_trips_pickup_location
  ON public.trips USING GIST (pickup_location);
CREATE INDEX IF NOT EXISTS idx_trips_dropoff_location
  ON public.trips USING GIST (dropoff_location);
CREATE INDEX IF NOT EXISTS idx_trips_status_vehicle
  ON public.trips (status, vehicle_type, expires_at);
CREATE INDEX IF NOT EXISTS idx_trips_passenger_history
  ON public.trips (passenger_id, requested_at DESC);
CREATE INDEX IF NOT EXISTS idx_trips_rider_history
  ON public.trips (rider_id, requested_at DESC);

-- 4.7 Trip Events (immutable audit trail)
CREATE TABLE IF NOT EXISTS public.trip_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  trip_id uuid NOT NULL REFERENCES public.trips(id) ON DELETE CASCADE,
  actor_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  event_type text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_trip_events_trip_id
  ON public.trip_events (trip_id, created_at ASC);

-- 4.8 Ratings (one rating per user per trip)
CREATE TABLE IF NOT EXISTS public.ratings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  trip_id uuid NOT NULL REFERENCES public.trips(id) ON DELETE CASCADE,
  rater_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  ratee_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  score smallint NOT NULL CHECK (score BETWEEN 1 AND 5),
  comment text NOT NULL DEFAULT '' CHECK (char_length(comment) <= 500),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (trip_id, rater_id)
);

CREATE INDEX IF NOT EXISTS idx_ratings_ratee_id
  ON public.ratings (ratee_id);

-- Updated-at triggers
DROP TRIGGER IF EXISTS trg_profiles_updated_at ON public.profiles;
CREATE TRIGGER trg_profiles_updated_at BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_vehicles_updated_at ON public.vehicles;
CREATE TRIGGER trg_vehicles_updated_at BEFORE UPDATE ON public.vehicles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_rider_applications_updated_at ON public.rider_applications;
CREATE TRIGGER trg_rider_applications_updated_at BEFORE UPDATE ON public.rider_applications
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_rider_status_updated_at ON public.rider_status;
CREATE TRIGGER trg_rider_status_updated_at BEFORE UPDATE ON public.rider_status
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_fare_settings_updated_at ON public.fare_settings;
CREATE TRIGGER trg_fare_settings_updated_at BEFORE UPDATE ON public.fare_settings
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

DROP TRIGGER IF EXISTS trg_trips_updated_at ON public.trips;
CREATE TRIGGER trg_trips_updated_at BEFORE UPDATE ON public.trips
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 5. Security Helper Functions (used inside RLS policies)

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, extensions
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND role = 'admin' AND blocked = false
  );
$$;

CREATE OR REPLACE FUNCTION public.is_approved_online_rider(p_vehicle_type public.vehicle_type)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, extensions
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles p
    JOIN public.rider_applications ra ON ra.rider_id = p.id AND ra.status = 'approved'
    JOIN public.rider_status rs ON rs.rider_id = p.id AND rs.is_online = true
    JOIN public.vehicles v ON v.rider_id = p.id AND v.vehicle_type = p_vehicle_type
    WHERE p.id = auth.uid()
      AND p.role = 'rider'
      AND p.blocked = false
  );
$$;

CREATE OR REPLACE FUNCTION public.is_passenger_of_active_trip_rider(p_rider_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, extensions
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.trips t
    WHERE t.rider_id = p_rider_id
      AND t.passenger_id = auth.uid()
      AND t.status IN ('accepted', 'arrived', 'started')
  );
$$;

-- 6. Privilege Escalation Protection Triggers

-- 6.1 Auto-create profile on auth.users signup (NEVER allows admin self-signup)
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_requested_role text;
  v_role public.user_role := 'passenger';
  v_full_name text;
  v_phone text;
BEGIN
  v_requested_role := lower(coalesce(NEW.raw_user_meta_data ->> 'role', 'passenger'));
  -- Explicitly restrict self-signup strictly to passenger or rider
  IF v_requested_role = 'rider' THEN
    v_role := 'rider';
  ELSE
    v_role := 'passenger';
  END IF;

  v_full_name := left(trim(coalesce(NEW.raw_user_meta_data ->> 'full_name', '')), 120);
  v_phone := left(trim(coalesce(NEW.raw_user_meta_data ->> 'phone', '')), 30);

  INSERT INTO public.profiles (id, email, full_name, phone, role, blocked)
  VALUES (NEW.id, coalesce(NEW.email, ''), v_full_name, v_phone, v_role, false)
  ON CONFLICT (id) DO NOTHING;

  IF v_role = 'rider' THEN
    INSERT INTO public.rider_status (rider_id, is_online)
    VALUES (NEW.id, false)
    ON CONFLICT (rider_id) DO NOTHING;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- 6.2 Prevent non-admins from changing their own role or blocked flag
CREATE OR REPLACE FUNCTION public.protect_profile_columns()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.is_admin() THEN
    IF NEW.role IS DISTINCT FROM OLD.role THEN
      RAISE EXCEPTION 'Only administrators can change user roles.';
    END IF;
    IF NEW.blocked IS DISTINCT FROM OLD.blocked THEN
      RAISE EXCEPTION 'Only administrators can change blocked status.';
    END IF;
    IF NEW.email IS DISTINCT FROM OLD.email THEN
      RAISE EXCEPTION 'Email cannot be modified directly.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_profile_columns ON public.profiles;
CREATE TRIGGER trg_protect_profile_columns
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.protect_profile_columns();

-- 6.3 Prevent riders from self-approving their own application
CREATE OR REPLACE FUNCTION public.protect_rider_application()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF auth.uid() IS NOT NULL AND NOT public.is_admin() THEN
      NEW.status := 'pending';
      NEW.reviewed_by := NULL;
      NEW.reviewed_at := NULL;
      NEW.reviewer_notes := '';
    END IF;
  ELSIF TG_OP = 'UPDATE' THEN
    IF auth.uid() IS NOT NULL AND NOT public.is_admin() THEN
      IF NEW.status IS DISTINCT FROM OLD.status AND NOT (OLD.status = 'rejected' AND NEW.status = 'pending') THEN
        RAISE EXCEPTION 'Only administrators can approve or reject rider applications.';
      END IF;
      IF NEW.reviewed_by IS DISTINCT FROM OLD.reviewed_by
         OR NEW.reviewed_at IS DISTINCT FROM OLD.reviewed_at
         OR NEW.reviewer_notes IS DISTINCT FROM OLD.reviewer_notes THEN
        IF OLD.status = 'rejected' AND NEW.status = 'pending' THEN
          NEW.reviewed_by := NULL;
          NEW.reviewed_at := NULL;
        ELSE
          RAISE EXCEPTION 'Only administrators can modify review metadata.';
        END IF;
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_rider_application ON public.rider_applications;
CREATE TRIGGER trg_protect_rider_application
  BEFORE INSERT OR UPDATE ON public.rider_applications
  FOR EACH ROW EXECUTE FUNCTION public.protect_rider_application();

-- 7. Core Server-Side RPC Functions

-- 7.1 Expire unaccepted trips older than 3 minutes
CREATE OR REPLACE FUNCTION public.expire_stale_trips()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_count integer := 0;
  v_trip record;
BEGIN
  FOR v_trip IN
    UPDATE public.trips
    SET status = 'expired'
    WHERE status = 'requested'
      AND expires_at <= now()
    RETURNING id
  LOOP
    INSERT INTO public.trip_events (trip_id, actor_id, event_type, payload)
    VALUES (v_trip.id, NULL, 'expired', jsonb_build_object('reason', 'timeout_3_minutes'));
    v_count := v_count + 1;
  END LOOP;

  RETURN v_count;
END;
$$;

-- 7.2 Server-side Fare Estimate (PostGIS straight-line * road_factor)
CREATE OR REPLACE FUNCTION public.estimate_fare(
  p_pickup_lat double precision,
  p_pickup_lng double precision,
  p_dropoff_lat double precision,
  p_dropoff_lng double precision,
  p_vehicle_type public.vehicle_type
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_settings public.fare_settings%ROWTYPE;
  v_straight_km double precision;
  v_distance_km numeric(10, 2);
  v_raw_fare numeric(10, 2);
  v_final_fare numeric(10, 2);
  v_avg_speed_kmh double precision;
  v_est_minutes integer;
BEGIN
  IF p_pickup_lat NOT BETWEEN -90 AND 90 OR p_dropoff_lat NOT BETWEEN -90 AND 90
     OR p_pickup_lng NOT BETWEEN -180 AND 180 OR p_dropoff_lng NOT BETWEEN -180 AND 180 THEN
    RAISE EXCEPTION 'Invalid coordinates supplied.';
  END IF;

  SELECT * INTO v_settings
  FROM public.fare_settings
  WHERE vehicle_type = p_vehicle_type;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Fare settings missing for vehicle type %.', p_vehicle_type;
  END IF;

  v_straight_km := extensions.ST_Distance(
    extensions.ST_SetSRID(extensions.ST_MakePoint(p_pickup_lng, p_pickup_lat), 4326)::extensions.geography,
    extensions.ST_SetSRID(extensions.ST_MakePoint(p_dropoff_lng, p_dropoff_lat), 4326)::extensions.geography
  ) / 1000.0;

  v_distance_km := round((v_straight_km * v_settings.road_factor)::numeric, 2);
  v_raw_fare := round((v_settings.base_fare + (v_distance_km * v_settings.per_km_rate))::numeric, 2);
  v_final_fare := GREATEST(v_settings.minimum_fare, v_raw_fare);

  v_avg_speed_kmh := CASE WHEN p_vehicle_type = 'bike' THEN 24.0 ELSE 20.0 END;
  v_est_minutes := GREATEST(3, ceil((v_distance_km::double precision / v_avg_speed_kmh) * 60.0)::integer);

  RETURN jsonb_build_object(
    'vehicle_type', p_vehicle_type,
    'distance_km', v_distance_km,
    'straight_km', round(v_straight_km::numeric, 2),
    'road_factor', v_settings.road_factor,
    'base_fare', v_settings.base_fare,
    'per_km_rate', v_settings.per_km_rate,
    'minimum_fare', v_settings.minimum_fare,
    'fare_amount', v_final_fare,
    'currency', v_settings.currency,
    'estimated_minutes', v_est_minutes
  );
END;
$$;

-- 7.3 Request Trip (passenger only, non-blocked, server-calculated fare, 3-min expiry)
CREATE OR REPLACE FUNCTION public.request_trip(
  p_pickup_lat double precision,
  p_pickup_lng double precision,
  p_pickup_address text,
  p_dropoff_lat double precision,
  p_dropoff_lng double precision,
  p_dropoff_address text,
  p_vehicle_type public.vehicle_type,
  p_payment_method public.payment_method DEFAULT 'cash'
)
RETURNS public.trips
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_profile public.profiles%ROWTYPE;
  v_estimate jsonb;
  v_trip public.trips%ROWTYPE;
  v_distance_km numeric(10, 2);
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  SELECT * INTO v_profile FROM public.profiles WHERE id = v_uid;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Profile not found.';
  END IF;
  IF v_profile.blocked THEN
    RAISE EXCEPTION 'Your account is blocked and cannot request trips.';
  END IF;
  IF v_profile.role NOT IN ('passenger', 'admin') THEN
    RAISE EXCEPTION 'Only passenger accounts can request trips.';
  END IF;

  -- Expire stale unaccepted requests first
  PERFORM public.expire_stale_trips();

  IF EXISTS (
    SELECT 1 FROM public.trips
    WHERE passenger_id = v_uid
      AND status IN ('requested', 'accepted', 'arrived', 'started')
  ) THEN
    RAISE EXCEPTION 'You already have an active trip.';
  END IF;

  v_estimate := public.estimate_fare(
    p_pickup_lat, p_pickup_lng, p_dropoff_lat, p_dropoff_lng, p_vehicle_type
  );
  v_distance_km := (v_estimate ->> 'distance_km')::numeric(10, 2);

  IF v_distance_km < 0.10 THEN
    RAISE EXCEPTION 'Pickup and drop-off points must be at least 100 meters apart.';
  END IF;

  INSERT INTO public.trips (
    passenger_id,
    vehicle_type,
    status,
    pickup_location,
    pickup_lat,
    pickup_lng,
    pickup_address,
    dropoff_location,
    dropoff_lat,
    dropoff_lng,
    dropoff_address,
    distance_km,
    fare_amount,
    currency,
    payment_method,
    payment_status,
    expires_at
  )
  VALUES (
    v_uid,
    p_vehicle_type,
    'requested',
    extensions.ST_SetSRID(extensions.ST_MakePoint(p_pickup_lng, p_pickup_lat), 4326)::extensions.geography,
    p_pickup_lat,
    p_pickup_lng,
    left(coalesce(trim(p_pickup_address), ''), 240),
    extensions.ST_SetSRID(extensions.ST_MakePoint(p_dropoff_lng, p_dropoff_lat), 4326)::extensions.geography,
    p_dropoff_lat,
    p_dropoff_lng,
    left(coalesce(trim(p_dropoff_address), ''), 240),
    v_distance_km,
    (v_estimate ->> 'fare_amount')::numeric(10, 2),
    v_estimate ->> 'currency',
    p_payment_method,
    'pending',
    now() + interval '3 minutes'
  )
  RETURNING * INTO v_trip;

  INSERT INTO public.trip_events (trip_id, actor_id, event_type, payload)
  VALUES (
    v_trip.id,
    v_uid,
    'requested',
    jsonb_build_object(
      'vehicle_type', p_vehicle_type,
      'fare_amount', v_trip.fare_amount,
      'currency', v_trip.currency,
      'distance_km', v_trip.distance_km,
      'payment_method', p_payment_method
    )
  );

  RETURN v_trip;
END;
$$;

-- 7.4 List Nearby Requests for Approved, Online Riders
CREATE OR REPLACE FUNCTION public.list_nearby_requests()
RETURNS TABLE (
  id uuid,
  passenger_id uuid,
  passenger_name text,
  vehicle_type public.vehicle_type,
  pickup_lat double precision,
  pickup_lng double precision,
  pickup_address text,
  dropoff_lat double precision,
  dropoff_lng double precision,
  dropoff_address text,
  distance_km numeric,
  pickup_distance_km numeric,
  fare_amount numeric,
  currency text,
  payment_method public.payment_method,
  expires_at timestamptz,
  requested_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_vehicle public.vehicle_type;
  v_location extensions.geography;
  v_online boolean;
  v_radius_km numeric;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  PERFORM public.expire_stale_trips();

  SELECT v.vehicle_type, rs.location, rs.is_online, fs.search_radius_km
    INTO v_vehicle, v_location, v_online, v_radius_km
  FROM public.profiles p
  JOIN public.rider_applications ra ON ra.rider_id = p.id AND ra.status = 'approved'
  JOIN public.vehicles v ON v.rider_id = p.id
  JOIN public.rider_status rs ON rs.rider_id = p.id
  JOIN public.fare_settings fs ON fs.vehicle_type = v.vehicle_type
  WHERE p.id = v_uid
    AND p.role = 'rider'
    AND p.blocked = false;

  IF NOT FOUND OR NOT coalesce(v_online, false) THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT
    t.id,
    t.passenger_id,
    p.full_name,
    t.vehicle_type,
    t.pickup_lat,
    t.pickup_lng,
    t.pickup_address,
    t.dropoff_lat,
    t.dropoff_lng,
    t.dropoff_address,
    t.distance_km,
    CASE
      WHEN v_location IS NOT NULL THEN
        round((extensions.ST_Distance(v_location, t.pickup_location) / 1000.0)::numeric, 2)
      ELSE NULL
    END AS pickup_distance_km,
    t.fare_amount,
    t.currency,
    t.payment_method,
    t.expires_at,
    t.requested_at
  FROM public.trips t
  JOIN public.profiles p ON p.id = t.passenger_id
  WHERE t.status = 'requested'
    AND t.rider_id IS NULL
    AND t.expires_at > now()
    AND t.vehicle_type = v_vehicle
    AND (
      v_location IS NULL
      OR extensions.ST_DWithin(v_location, t.pickup_location, v_radius_km * 1000.0)
    )
  ORDER BY t.requested_at ASC;
END;
$$;

-- 7.5 Atomic Accept Trip (only one rider can win)
CREATE OR REPLACE FUNCTION public.accept_trip(p_trip_id uuid)
RETURNS public.trips
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_profile public.profiles%ROWTYPE;
  v_vehicle public.vehicles%ROWTYPE;
  v_status public.rider_status%ROWTYPE;
  v_app public.rider_applications%ROWTYPE;
  v_trip public.trips%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  PERFORM public.expire_stale_trips();

  SELECT * INTO v_profile FROM public.profiles WHERE id = v_uid;
  IF NOT FOUND OR v_profile.role <> 'rider' THEN
    RAISE EXCEPTION 'Only rider accounts can accept trips.';
  END IF;
  IF v_profile.blocked THEN
    RAISE EXCEPTION 'Your account is blocked and cannot accept trips.';
  END IF;

  SELECT * INTO v_app FROM public.rider_applications WHERE rider_id = v_uid;
  IF NOT FOUND OR v_app.status <> 'approved' THEN
    RAISE EXCEPTION 'Your rider application must be approved before accepting trips.';
  END IF;

  SELECT * INTO v_vehicle FROM public.vehicles WHERE rider_id = v_uid;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Register your vehicle before accepting trips.';
  END IF;

  SELECT * INTO v_status FROM public.rider_status WHERE rider_id = v_uid;
  IF NOT FOUND OR NOT v_status.is_online THEN
    RAISE EXCEPTION 'Go online to accept trip requests.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.trips
    WHERE rider_id = v_uid
      AND status IN ('accepted', 'arrived', 'started')
  ) THEN
    RAISE EXCEPTION 'You already have an active trip.';
  END IF;

  -- Atomic conditional claim so concurrent riders cannot double-accept
  UPDATE public.trips
  SET
    rider_id = v_uid,
    status = 'accepted',
    accepted_at = now()
  WHERE id = p_trip_id
    AND status = 'requested'
    AND rider_id IS NULL
    AND expires_at > now()
    AND vehicle_type = v_vehicle.vehicle_type
  RETURNING * INTO v_trip;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'This ride is no longer available or has expired.';
  END IF;

  INSERT INTO public.trip_events (trip_id, actor_id, event_type, payload)
  VALUES (v_trip.id, v_uid, 'accepted', jsonb_build_object('plate_number', v_vehicle.plate_number));

  RETURN v_trip;
END;
$$;

-- 7.6 Update Trip State (accepted -> arrived -> started -> completed)
CREATE OR REPLACE FUNCTION public.update_trip(
  p_trip_id uuid,
  p_next_status public.trip_status
)
RETURNS public.trips
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_trip public.trips%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  SELECT * INTO v_trip FROM public.trips WHERE id = p_trip_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Trip not found.';
  END IF;

  IF v_trip.rider_id IS DISTINCT FROM v_uid AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'Only the assigned rider can update trip progress.';
  END IF;

  IF p_next_status = 'arrived' AND v_trip.status = 'accepted' THEN
    UPDATE public.trips SET status = 'arrived', arrived_at = now() WHERE id = p_trip_id RETURNING * INTO v_trip;
  ELSIF p_next_status = 'started' AND v_trip.status = 'arrived' THEN
    UPDATE public.trips SET status = 'started', started_at = now() WHERE id = p_trip_id RETURNING * INTO v_trip;
  ELSIF p_next_status = 'completed' AND v_trip.status = 'started' THEN
    UPDATE public.trips SET status = 'completed', completed_at = now() WHERE id = p_trip_id RETURNING * INTO v_trip;
  ELSE
    RAISE EXCEPTION 'Invalid trip transition from % to %.', v_trip.status, p_next_status;
  END IF;

  INSERT INTO public.trip_events (trip_id, actor_id, event_type, payload)
  VALUES (v_trip.id, v_uid, p_next_status::text, '{}'::jsonb);

  RETURN v_trip;
END;
$$;

-- 7.7 Confirm Cash Payment Collected (assigned rider only, after completed)
CREATE OR REPLACE FUNCTION public.confirm_cash_payment(p_trip_id uuid)
RETURNS public.trips
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_trip public.trips%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  SELECT * INTO v_trip FROM public.trips WHERE id = p_trip_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Trip not found.';
  END IF;
  IF v_trip.rider_id IS DISTINCT FROM v_uid AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'Only the assigned rider can confirm cash collection.';
  END IF;
  IF v_trip.status <> 'completed' THEN
    RAISE EXCEPTION 'Cash payment can only be confirmed after trip completion.';
  END IF;
  IF v_trip.payment_method <> 'cash' THEN
    RAISE EXCEPTION 'This trip uses digital payment verification.';
  END IF;
  IF v_trip.payment_status = 'paid' THEN
    RETURN v_trip;
  END IF;

  UPDATE public.trips
  SET payment_status = 'paid',
      paid_at = now(),
      payment_reference = 'CASH-' || left(v_trip.id::text, 8)
  WHERE id = p_trip_id
  RETURNING * INTO v_trip;

  INSERT INTO public.trip_events (trip_id, actor_id, event_type, payload)
  VALUES (v_trip.id, v_uid, 'cash_collected', jsonb_build_object('amount', v_trip.fare_amount, 'currency', v_trip.currency));

  RETURN v_trip;
END;
$$;

-- 7.8 Cancel Trip
CREATE OR REPLACE FUNCTION public.cancel_trip(
  p_trip_id uuid,
  p_reason text DEFAULT ''
)
RETURNS public.trips
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_trip public.trips%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  SELECT * INTO v_trip FROM public.trips WHERE id = p_trip_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Trip not found.';
  END IF;

  IF v_trip.passenger_id <> v_uid AND v_trip.rider_id IS DISTINCT FROM v_uid AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'Not authorized to cancel this trip.';
  END IF;

  IF v_trip.status NOT IN ('requested', 'accepted', 'arrived') AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'Cannot cancel a trip in status %.', v_trip.status;
  END IF;

  IF v_trip.status IN ('completed', 'cancelled', 'expired') THEN
    RAISE EXCEPTION 'Trip is already finalized.';
  END IF;

  UPDATE public.trips
  SET
    status = 'cancelled',
    cancel_reason = left(trim(coalesce(p_reason, '')), 240),
    cancelled_by = v_uid,
    cancelled_at = now()
  WHERE id = p_trip_id
  RETURNING * INTO v_trip;

  INSERT INTO public.trip_events (trip_id, actor_id, event_type, payload)
  VALUES (v_trip.id, v_uid, 'cancelled', jsonb_build_object('reason', v_trip.cancel_reason));

  RETURN v_trip;
END;
$$;

-- 7.9 Rate Trip (passenger <-> rider after completed)
CREATE OR REPLACE FUNCTION public.rate_trip(
  p_trip_id uuid,
  p_score integer,
  p_comment text DEFAULT ''
)
RETURNS public.ratings
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_trip public.trips%ROWTYPE;
  v_ratee_id uuid;
  v_rating public.ratings%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;
  IF p_score < 1 OR p_score > 5 THEN
    RAISE EXCEPTION 'Score must be between 1 and 5.';
  END IF;

  SELECT * INTO v_trip FROM public.trips WHERE id = p_trip_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Trip not found.';
  END IF;
  IF v_trip.status <> 'completed' THEN
    RAISE EXCEPTION 'Only completed trips can be rated.';
  END IF;

  IF v_uid = v_trip.passenger_id THEN
    v_ratee_id := v_trip.rider_id;
  ELSIF v_uid = v_trip.rider_id THEN
    v_ratee_id := v_trip.passenger_id;
  ELSE
    RAISE EXCEPTION 'Only trip participants can submit a rating.';
  END IF;

  IF v_ratee_id IS NULL THEN
    RAISE EXCEPTION 'No counterparty available to rate.';
  END IF;

  INSERT INTO public.ratings (trip_id, rater_id, ratee_id, score, comment)
  VALUES (p_trip_id, v_uid, v_ratee_id, p_score::smallint, left(trim(coalesce(p_comment, '')), 500))
  ON CONFLICT (trip_id, rater_id) DO NOTHING
  RETURNING * INTO v_rating;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'You have already rated this trip.';
  END IF;

  RETURN v_rating;
END;
$$;

-- 7.10 Update Rider Location & Online State
CREATE OR REPLACE FUNCTION public.update_location(
  p_lat double precision,
  p_lng double precision,
  p_online boolean DEFAULT NULL,
  p_heading double precision DEFAULT NULL,
  p_speed_mps double precision DEFAULT NULL
)
RETURNS public.rider_status
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_profile public.profiles%ROWTYPE;
  v_app public.rider_applications%ROWTYPE;
  v_next_online boolean;
  v_status public.rider_status%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  SELECT * INTO v_profile FROM public.profiles WHERE id = v_uid;
  IF NOT FOUND OR v_profile.role <> 'rider' THEN
    RAISE EXCEPTION 'Only rider accounts can update driver location.';
  END IF;

  IF p_online IS TRUE THEN
    IF v_profile.blocked THEN
      RAISE EXCEPTION 'Blocked accounts cannot go online.';
    END IF;
    SELECT * INTO v_app FROM public.rider_applications WHERE rider_id = v_uid;
    IF NOT FOUND OR v_app.status <> 'approved' THEN
      RAISE EXCEPTION 'Your application must be approved before going online.';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.vehicles WHERE rider_id = v_uid) THEN
      RAISE EXCEPTION 'Register your vehicle before going online.';
    END IF;
  END IF;

  IF p_lat IS NOT NULL AND p_lng IS NOT NULL THEN
    IF p_lat NOT BETWEEN -90 AND 90 OR p_lng NOT BETWEEN -180 AND 180 THEN
      RAISE EXCEPTION 'Invalid GPS coordinates.';
    END IF;
  END IF;

  SELECT is_online INTO v_next_online FROM public.rider_status WHERE rider_id = v_uid;
  v_next_online := coalesce(p_online, v_next_online, false);

  INSERT INTO public.rider_status (rider_id, is_online, location, heading, speed_mps, updated_at)
  VALUES (
    v_uid,
    v_next_online,
    CASE
      WHEN p_lat IS NOT NULL AND p_lng IS NOT NULL
        THEN extensions.ST_SetSRID(extensions.ST_MakePoint(p_lng, p_lat), 4326)::extensions.geography
      ELSE NULL
    END,
    p_heading,
    p_speed_mps,
    now()
  )
  ON CONFLICT (rider_id) DO UPDATE SET
    is_online = v_next_online,
    location = CASE
      WHEN p_lat IS NOT NULL AND p_lng IS NOT NULL
        THEN extensions.ST_SetSRID(extensions.ST_MakePoint(p_lng, p_lat), 4326)::extensions.geography
      ELSE public.rider_status.location
    END,
    heading = coalesce(p_heading, public.rider_status.heading),
    speed_mps = coalesce(p_speed_mps, public.rider_status.speed_mps),
    updated_at = now()
  RETURNING * INTO v_status;

  RETURN v_status;
END;
$$;

-- 7.11 Helper: Get Rider Coordinates as JSON (for Realtime / Passenger Map)
CREATE OR REPLACE FUNCTION public.get_trip_rider_location(p_trip_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_trip public.trips%ROWTYPE;
  v_rs record;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  SELECT * INTO v_trip FROM public.trips WHERE id = p_trip_id;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  IF v_trip.passenger_id <> v_uid AND v_trip.rider_id IS DISTINCT FROM v_uid AND NOT public.is_admin() THEN
    RAISE EXCEPTION 'Not authorized to view rider location for this trip.';
  END IF;

  IF v_trip.rider_id IS NULL OR (v_trip.status NOT IN ('accepted', 'arrived', 'started') AND NOT public.is_admin()) THEN
    RETURN NULL;
  END IF;

  SELECT
    extensions.ST_Y(rs.location::extensions.geometry) AS lat,
    extensions.ST_X(rs.location::extensions.geometry) AS lng,
    rs.heading,
    rs.speed_mps,
    rs.is_online,
    rs.updated_at
  INTO v_rs
  FROM public.rider_status rs
  WHERE rs.rider_id = v_trip.rider_id;

  IF NOT FOUND OR v_rs.lat IS NULL THEN
    RETURN NULL;
  END IF;

  RETURN jsonb_build_object(
    'lat', v_rs.lat,
    'lng', v_rs.lng,
    'heading', v_rs.heading,
    'speed_mps', v_rs.speed_mps,
    'is_online', v_rs.is_online,
    'updated_at', v_rs.updated_at
  );
END;
$$;

-- 7.12 Admin RPCs
CREATE OR REPLACE FUNCTION public.admin_review_application(
  p_application_id uuid,
  p_decision public.application_status,
  p_notes text DEFAULT ''
)
RETURNS public.rider_applications
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_app public.rider_applications%ROWTYPE;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Administrator access required.';
  END IF;
  IF p_decision NOT IN ('approved', 'rejected') THEN
    RAISE EXCEPTION 'Decision must be approved or rejected.';
  END IF;

  UPDATE public.rider_applications
  SET
    status = p_decision,
    reviewer_notes = left(trim(coalesce(p_notes, '')), 500),
    reviewed_by = auth.uid(),
    reviewed_at = now()
  WHERE id = p_application_id
  RETURNING * INTO v_app;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Application not found.';
  END IF;

  IF p_decision = 'rejected' THEN
    UPDATE public.rider_status SET is_online = false WHERE rider_id = v_app.rider_id;
  END IF;

  RETURN v_app;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_set_user_blocked(
  p_user_id uuid,
  p_blocked boolean
)
RETURNS public.profiles
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_profile public.profiles%ROWTYPE;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Administrator access required.';
  END IF;
  IF p_user_id = auth.uid() THEN
    RAISE EXCEPTION 'Administrators cannot block themselves.';
  END IF;

  UPDATE public.profiles SET blocked = p_blocked WHERE id = p_user_id RETURNING * INTO v_profile;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'User not found.';
  END IF;

  IF p_blocked THEN
    UPDATE public.rider_status SET is_online = false WHERE rider_id = p_user_id;
  END IF;

  RETURN v_profile;
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_update_fare_settings(
  p_vehicle_type public.vehicle_type,
  p_base_fare numeric,
  p_per_km_rate numeric,
  p_minimum_fare numeric,
  p_road_factor numeric,
  p_search_radius_km numeric,
  p_currency text
)
RETURNS public.fare_settings
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_settings public.fare_settings%ROWTYPE;
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Administrator access required.';
  END IF;

  UPDATE public.fare_settings
  SET
    base_fare = p_base_fare,
    per_km_rate = p_per_km_rate,
    minimum_fare = p_minimum_fare,
    road_factor = p_road_factor,
    search_radius_km = p_search_radius_km,
    currency = upper(left(trim(p_currency), 3)),
    updated_by = auth.uid()
  WHERE vehicle_type = p_vehicle_type
  RETURNING * INTO v_settings;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Fare setting record not found.';
  END IF;

  RETURN v_settings;
END;
$$;

-- 8. Row Level Security (RLS) on Every Table

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.vehicles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rider_applications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rider_status ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fare_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.trips ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.trip_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ratings ENABLE ROW LEVEL SECURITY;

-- 8.1 Profiles Policies
DROP POLICY IF EXISTS profiles_select_own_or_admin ON public.profiles;
CREATE POLICY profiles_select_own_or_admin ON public.profiles
  FOR SELECT TO authenticated
  USING (
    id = auth.uid()
    OR public.is_admin()
    OR EXISTS (
      SELECT 1 FROM public.trips t
      WHERE (t.passenger_id = auth.uid() AND t.rider_id = profiles.id)
         OR (t.rider_id = auth.uid() AND t.passenger_id = profiles.id)
    )
  );

DROP POLICY IF EXISTS profiles_update_own ON public.profiles;
CREATE POLICY profiles_update_own ON public.profiles
  FOR UPDATE TO authenticated
  USING (id = auth.uid() OR public.is_admin())
  WITH CHECK (id = auth.uid() OR public.is_admin());

-- 8.2 Vehicles Policies
DROP POLICY IF EXISTS vehicles_select ON public.vehicles;
CREATE POLICY vehicles_select ON public.vehicles
  FOR SELECT TO authenticated
  USING (
    rider_id = auth.uid()
    OR public.is_admin()
    OR EXISTS (
      SELECT 1 FROM public.trips t
      WHERE t.passenger_id = auth.uid() AND t.rider_id = vehicles.rider_id
    )
  );

DROP POLICY IF EXISTS vehicles_insert_own ON public.vehicles;
CREATE POLICY vehicles_insert_own ON public.vehicles
  FOR INSERT TO authenticated
  WITH CHECK (
    rider_id = auth.uid()
    AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role = 'rider')
  );

DROP POLICY IF EXISTS vehicles_update_own ON public.vehicles;
CREATE POLICY vehicles_update_own ON public.vehicles
  FOR UPDATE TO authenticated
  USING (rider_id = auth.uid() OR public.is_admin())
  WITH CHECK (rider_id = auth.uid() OR public.is_admin());

-- 8.3 Rider Applications Policies
DROP POLICY IF EXISTS applications_select ON public.rider_applications;
CREATE POLICY applications_select ON public.rider_applications
  FOR SELECT TO authenticated
  USING (rider_id = auth.uid() OR public.is_admin());

DROP POLICY IF EXISTS applications_insert_own ON public.rider_applications;
CREATE POLICY applications_insert_own ON public.rider_applications
  FOR INSERT TO authenticated
  WITH CHECK (
    rider_id = auth.uid()
    AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role = 'rider')
  );

DROP POLICY IF EXISTS applications_update_own_or_admin ON public.rider_applications;
CREATE POLICY applications_update_own_or_admin ON public.rider_applications
  FOR UPDATE TO authenticated
  USING (rider_id = auth.uid() OR public.is_admin())
  WITH CHECK (rider_id = auth.uid() OR public.is_admin());

-- 8.4 Rider Status Policies (Passengers ONLY see rider location during active trip)
DROP POLICY IF EXISTS rider_status_select ON public.rider_status;
CREATE POLICY rider_status_select ON public.rider_status
  FOR SELECT TO authenticated
  USING (
    rider_id = auth.uid()
    OR public.is_admin()
    OR public.is_passenger_of_active_trip_rider(rider_id)
  );

DROP POLICY IF EXISTS rider_status_upsert_own ON public.rider_status;
CREATE POLICY rider_status_upsert_own ON public.rider_status
  FOR ALL TO authenticated
  USING (rider_id = auth.uid() OR public.is_admin())
  WITH CHECK (rider_id = auth.uid() OR public.is_admin());

-- 8.5 Fare Settings Policies (public read, admin write)
DROP POLICY IF EXISTS fare_settings_select ON public.fare_settings;
CREATE POLICY fare_settings_select ON public.fare_settings
  FOR SELECT TO authenticated, anon
  USING (true);

DROP POLICY IF EXISTS fare_settings_admin_write ON public.fare_settings;
CREATE POLICY fare_settings_admin_write ON public.fare_settings
  FOR ALL TO authenticated
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

-- 8.6 Trips Policies (mutations go through SECURITY DEFINER RPCs; strict read isolation)
DROP POLICY IF EXISTS trips_select ON public.trips;
CREATE POLICY trips_select ON public.trips
  FOR SELECT TO authenticated
  USING (
    passenger_id = auth.uid()
    OR rider_id = auth.uid()
    OR public.is_admin()
    OR (
      status = 'requested'
      AND rider_id IS NULL
      AND expires_at > now()
      AND public.is_approved_online_rider(vehicle_type)
    )
  );

-- 8.7 Trip Events Policies
DROP POLICY IF EXISTS trip_events_select ON public.trip_events;
CREATE POLICY trip_events_select ON public.trip_events
  FOR SELECT TO authenticated
  USING (
    public.is_admin()
    OR EXISTS (
      SELECT 1 FROM public.trips t
      WHERE t.id = trip_events.trip_id
        AND (t.passenger_id = auth.uid() OR t.rider_id = auth.uid())
    )
  );

-- 8.8 Ratings Policies
DROP POLICY IF EXISTS ratings_select ON public.ratings;
CREATE POLICY ratings_select ON public.ratings
  FOR SELECT TO authenticated
  USING (
    rater_id = auth.uid()
    OR ratee_id = auth.uid()
    OR public.is_admin()
  );

-- 9. Private Storage Bucket for Rider Documents
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'rider-documents',
  'rider-documents',
  false,
  5242880, -- 5 MB
  ARRAY['image/jpeg', 'image/png', 'image/webp', 'application/pdf']
)
ON CONFLICT (id) DO NOTHING;

-- Storage RLS: rider owns folder `<rider_uid>/...`, admin can read all
DROP POLICY IF EXISTS rider_docs_upload_own ON storage.objects;
CREATE POLICY rider_docs_upload_own ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'rider-documents'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS rider_docs_update_own ON storage.objects;
CREATE POLICY rider_docs_update_own ON storage.objects
  FOR UPDATE TO authenticated
  USING (
    bucket_id = 'rider-documents'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS rider_docs_select_own_or_admin ON storage.objects;
CREATE POLICY rider_docs_select_own_or_admin ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'rider-documents'
    AND (
      (storage.foldername(name))[1] = auth.uid()::text
      OR public.is_admin()
    )
  );

DROP POLICY IF EXISTS rider_docs_delete_own_or_admin ON storage.objects;
CREATE POLICY rider_docs_delete_own_or_admin ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'rider-documents'
    AND (
      (storage.foldername(name))[1] = auth.uid()::text
      OR public.is_admin()
    )
  );

-- 10. Enable Supabase Realtime
DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.trips;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.rider_status;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.trip_events;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.rider_applications;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.fare_settings;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- 11. Explicit RPC Execute Grants
GRANT EXECUTE ON FUNCTION public.estimate_fare(double precision, double precision, double precision, double precision, public.vehicle_type) TO authenticated, anon;
GRANT EXECUTE ON FUNCTION public.request_trip(double precision, double precision, text, double precision, double precision, text, public.vehicle_type, public.payment_method) TO authenticated;
GRANT EXECUTE ON FUNCTION public.list_nearby_requests() TO authenticated;
GRANT EXECUTE ON FUNCTION public.accept_trip(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.update_trip(uuid, public.trip_status) TO authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_cash_payment(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_trip(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rate_trip(uuid, integer, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.update_location(double precision, double precision, boolean, double precision, double precision) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_trip_rider_location(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.expire_stale_trips() TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_review_application(uuid, public.application_status, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_set_user_blocked(uuid, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_update_fare_settings(public.vehicle_type, numeric, numeric, numeric, numeric, numeric, text) TO authenticated;


-- ---------------------------------------------------------------------------
-- 8.x Grants (required for PostgREST/Supabase client access; RLS still applies)
-- ---------------------------------------------------------------------------
GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO anon, authenticated;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO anon, authenticated;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO anon, authenticated;


-- ============================================================================
-- 9. App Settings (admin-managed service area, cash-only, support, notice)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.app_settings (
  id int PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  service_area_enabled boolean NOT NULL DEFAULT true,
  service_area_name text NOT NULL DEFAULT 'Kathmandu Valley',
  service_area_lat double precision NOT NULL DEFAULT 27.7172,
  service_area_lng double precision NOT NULL DEFAULT 85.3240,
  service_area_radius_km numeric(6,2) NOT NULL DEFAULT 18,
  cash_only boolean NOT NULL DEFAULT true,
  support_phone text NOT NULL DEFAULT '',
  support_whatsapp text NOT NULL DEFAULT '',
  notice_text text NOT NULL DEFAULT '',
  updated_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.app_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;
ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS app_settings_select ON public.app_settings;
CREATE POLICY app_settings_select ON public.app_settings FOR SELECT TO authenticated USING (true);
DROP POLICY IF EXISTS app_settings_admin_write ON public.app_settings;
CREATE POLICY app_settings_admin_write ON public.app_settings FOR ALL TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());
GRANT SELECT, INSERT, UPDATE, DELETE ON public.app_settings TO anon, authenticated;
ALTER PUBLICATION supabase_realtime ADD TABLE public.app_settings;

CREATE OR REPLACE FUNCTION public.admin_update_app_settings(
  p_service_area_enabled boolean,
  p_service_area_name text,
  p_service_area_lat double precision,
  p_service_area_lng double precision,
  p_service_area_radius_km numeric,
  p_cash_only boolean,
  p_support_phone text,
  p_support_whatsapp text,
  p_notice_text text
) RETURNS public.app_settings
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE v_row public.app_settings%ROWTYPE;
BEGIN
  IF NOT public.is_admin() THEN RAISE EXCEPTION 'Administrator access required.'; END IF;
  IF p_service_area_lat NOT BETWEEN -90 AND 90 OR p_service_area_lng NOT BETWEEN -180 AND 180 THEN
    RAISE EXCEPTION 'Invalid service area coordinates.';
  END IF;
  IF p_service_area_radius_km < 1 OR p_service_area_radius_km > 200 THEN
    RAISE EXCEPTION 'Service radius must be between 1 and 200 km.';
  END IF;
  UPDATE public.app_settings SET
    service_area_enabled = coalesce(p_service_area_enabled,true),
    service_area_name = left(trim(coalesce(p_service_area_name,'Kathmandu Valley')), 80),
    service_area_lat = p_service_area_lat,
    service_area_lng = p_service_area_lng,
    service_area_radius_km = p_service_area_radius_km,
    cash_only = coalesce(p_cash_only,true),
    support_phone = left(trim(coalesce(p_support_phone,'')), 40),
    support_whatsapp = left(trim(coalesce(p_support_whatsapp,'')), 40),
    notice_text = left(trim(coalesce(p_notice_text,'')), 280),
    updated_by = auth.uid(),
    updated_at = now()
  WHERE id = 1 RETURNING * INTO v_row;
  RETURN v_row;
END; $$;

CREATE OR REPLACE FUNCTION public.request_trip(
  p_pickup_lat double precision,
  p_pickup_lng double precision,
  p_pickup_address text,
  p_dropoff_lat double precision,
  p_dropoff_lng double precision,
  p_dropoff_address text,
  p_vehicle_type public.vehicle_type,
  p_payment_method public.payment_method DEFAULT 'cash'
)
RETURNS public.trips
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_profile public.profiles%ROWTYPE;
  v_settings public.app_settings%ROWTYPE;
  v_estimate jsonb;
  v_trip public.trips%ROWTYPE;
  v_distance_km numeric(10, 2);
  v_pickup_km double precision;
  v_dropoff_km double precision;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Authentication required.'; END IF;
  SELECT * INTO v_profile FROM public.profiles WHERE id = v_uid;
  IF NOT FOUND THEN RAISE EXCEPTION 'Profile not found.'; END IF;
  IF v_profile.blocked THEN RAISE EXCEPTION 'Your account is blocked and cannot request trips.'; END IF;
  IF v_profile.role NOT IN ('passenger', 'admin') THEN RAISE EXCEPTION 'Only passenger accounts can request trips.'; END IF;

  SELECT * INTO v_settings FROM public.app_settings WHERE id = 1;
  IF FOUND AND v_settings.service_area_enabled THEN
    v_pickup_km := extensions.ST_Distance(
      extensions.ST_SetSRID(extensions.ST_MakePoint(p_pickup_lng, p_pickup_lat), 4326)::extensions.geography,
      extensions.ST_SetSRID(extensions.ST_MakePoint(v_settings.service_area_lng, v_settings.service_area_lat), 4326)::extensions.geography
    ) / 1000.0;
    v_dropoff_km := extensions.ST_Distance(
      extensions.ST_SetSRID(extensions.ST_MakePoint(p_dropoff_lng, p_dropoff_lat), 4326)::extensions.geography,
      extensions.ST_SetSRID(extensions.ST_MakePoint(v_settings.service_area_lng, v_settings.service_area_lat), 4326)::extensions.geography
    ) / 1000.0;
    IF v_pickup_km > v_settings.service_area_radius_km OR v_dropoff_km > v_settings.service_area_radius_km THEN
      RAISE EXCEPTION 'Service is currently available only in % (within % km).', v_settings.service_area_name, v_settings.service_area_radius_km;
    END IF;
  END IF;

  PERFORM public.expire_stale_trips();
  IF EXISTS (SELECT 1 FROM public.trips WHERE passenger_id = v_uid AND status IN ('requested','accepted','arrived','started')) THEN
    RAISE EXCEPTION 'You already have an active trip.';
  END IF;

  v_estimate := public.estimate_fare(p_pickup_lat, p_pickup_lng, p_dropoff_lat, p_dropoff_lng, p_vehicle_type);
  v_distance_km := (v_estimate ->> 'distance_km')::numeric(10, 2);
  IF v_distance_km < 0.10 THEN RAISE EXCEPTION 'Pickup and drop-off points must be at least 100 meters apart.'; END IF;

  INSERT INTO public.trips (
    passenger_id, vehicle_type, status, pickup_location, pickup_lat, pickup_lng, pickup_address,
    dropoff_location, dropoff_lat, dropoff_lng, dropoff_address,
    distance_km, estimated_fare, fare_amount, currency, payment_method, payment_status, requested_at, expires_at
  ) VALUES (
    v_uid, p_vehicle_type, 'requested',
    extensions.ST_SetSRID(extensions.ST_MakePoint(p_pickup_lng, p_pickup_lat), 4326)::extensions.geography,
    p_pickup_lat, p_pickup_lng, nullif(trim(p_pickup_address), ''),
    extensions.ST_SetSRID(extensions.ST_MakePoint(p_dropoff_lng, p_dropoff_lat), 4326)::extensions.geography,
    p_dropoff_lat, p_dropoff_lng, nullif(trim(p_dropoff_address), ''),
    v_distance_km, (v_estimate ->> 'fare_amount')::numeric(10,2), (v_estimate ->> 'fare_amount')::numeric(10,2),
    (v_estimate ->> 'currency'), 'cash', 'pending', now(), now() + interval '3 minutes'
  ) RETURNING * INTO v_trip;

  INSERT INTO public.trip_events (trip_id, actor_id, event_type, payload)
  VALUES (v_trip.id, v_uid, 'trip_requested', jsonb_build_object('vehicle_type', p_vehicle_type, 'distance_km', v_distance_km, 'fare_amount', v_trip.fare_amount, 'payment_method', 'cash'));
  RETURN v_trip;
END; $$;

GRANT EXECUTE ON FUNCTION public.admin_update_app_settings(boolean,text,double precision,double precision,numeric,boolean,text,text,text) TO authenticated;
