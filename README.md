# LokRide — Ride-Sharing PWA

Mobile-first bike and car ride-sharing Progressive Web App built with **React, TypeScript, Vite, Tailwind CSS, MapLibre GL (OpenStreetMap), and Supabase** (Auth, Postgres, PostGIS, Realtime, Storage, Edge Functions). No custom Node server and no Firebase.

It includes all three role experiences from one shared Supabase project:
- **Passenger app**: interactive OpenStreetMap pin-drop booking, GPS recenter, bike/car server-side fare estimate, 3-minute request countdown with expiry & retry, real-time rider GPS tracking, trip cancellation, cash & Edge Function payment summary, ratings, and trip history.
- **Rider (driver) app**: vehicle details, private document upload (`rider-documents` bucket), approval status, explicit location permission pre-prompt, online/offline dispatch toggle, isolated GPS tracking service (`src/services/locationTracking.ts`: **45s idle / 7s on trip**), incoming requests with server-calculated fare & pickup distance, atomic ride accept, external navigation link, arrived/start/complete controls, cash collection confirmation, passenger rating, and earnings/history.
- **Admin console**: KPI overview, rider application approvals with signed private document viewer, user search & block/unblock, trip filters/details with route map & audit event timeline, and fare settings editor.

---

## 1. Create & configure Supabase

1. Create a free project at [supabase.com](https://supabase.com).
2. Open **SQL Editor** and run the full contents of [`supabase/schema.sql`](supabase/schema.sql). This creates:
   - Tables: `profiles`, `vehicles`, `rider_applications`, `rider_status`, `fare_settings`, `trips`, `trip_events`, `ratings`
   - Row Level Security (RLS) on every table and on the private `rider-documents` Storage bucket
   - Triggers preventing users from changing their own `role`, `blocked` flag, or rider approval status
   - Server-side PostGIS RPCs: `estimate_fare`, `request_trip`, `list_nearby_requests`, `accept_trip`, `update_trip`, `confirm_cash_payment`, `cancel_trip`, `rate_trip`, `update_location`, `get_trip_rider_location`, `expire_stale_trips`, and admin RPCs
   - Realtime publications for live trip and GPS updates
3. Enable **Email** sign-in under **Authentication → Providers**.
4. Deploy the Edge Functions in `supabase/functions/` using the Supabase CLI:
   ```bash
   supabase functions deploy expire-trips
   supabase functions deploy create-payment-intent
   supabase functions deploy verify-payment
   ```
5. (Optional, for digital card payments) Set server-only secrets in **Supabase Dashboard → Edge Functions → Secrets**:
   - `STRIPE_SECRET_KEY`
   - `STRIPE_WEBHOOK_SECRET`
   Without these secrets, riders and passengers can complete every trip using Cash Settlement, and the app safely informs passengers when online checkout is unconfigured.

## 2. Configure local environment

Copy `.env.example` to `.env` and fill in your **public** Supabase keys (never place `service_role` in client code):

```env
VITE_SUPABASE_URL="https://your-project-ref.supabase.co"
VITE_SUPABASE_ANON_KEY="your-public-anon-key"
```

If env vars are not yet set, the app opens a clean Supabase setup screen where you can paste the project URL and public anon key for your current browser session (it automatically rejects any `service_role` key).

## 3. Create your first Admin user

Sign up through the app as a normal user first (self-signup strictly restricts roles to `passenger` or `rider`). Then promote that user in the Supabase SQL Editor:

```sql
update public.profiles
set role = 'admin'
where email = 'your-admin-email@example.com';
```

## 4. End-to-end test flow

1. **Rider onboarding**: Sign up as **Rider / Driver**, enter vehicle details (bike or car + plate number), upload license/registration/ID images, and submit for approval.
2. **Admin approval**: Sign in as **Admin**, open **Approvals**, inspect the signed document links, and click **Approve**.
3. **Go online**: Back in the Rider app, tap **Offline → Go online**, accept the location explanation prompt, and allow GPS.
4. **Book ride**: In a second browser/incognito window, sign up as **Passenger**, pan the MapLibre map to confirm pickup and drop-off pins, select **Bike** or **Car**, check the PostGIS fare estimate, and tap **Request ride**.
5. **Dispatch & live tracking**: Accept the incoming request as Rider (atomic claim), then step through **Mark arrived**, **Start trip**, **Complete trip**, and **Confirm cash collected**. Watch the Passenger map update live.
6. **Ratings & expiry**: Rate each other after completion. Leave a second request unaccepted for 3 minutes to verify automatic expiry and **Request again**.

## 5. Android packaging (Capacitor)

All rider GPS tracking is isolated in `src/services/locationTracking.ts`. To package as an Android app with Capacitor:
1. Build the static app (`npm run build` outputs to `dist/`).
2. Add `@capacitor/core`, `@capacitor/cli`, and `@capacitor/android`, pointing `webDir` to `dist`.
3. Swap the browser `navigator.geolocation` calls inside `src/services/locationTracking.ts` for `@capacitor-community/background-geolocation`.
