# Admin web app and database

## Project
Ride-sharing service (bike and car) with three apps: Passenger (Android), Rider/driver (Android) and Admin (web). All three share one Supabase project.

## Stack
- React, TypeScript, Vite, Tailwind CSS
- Static client app with no custom Node server
- Supabase: Auth, Postgres, PostGIS, Realtime, Storage, Edge Functions
- No Firebase for auth or database
- MapLibre GL with OpenStreetMap-based tiles and visible attribution
- Free tiers only

## Rules
- Read `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` from environment variables, and include `.env.example`.
- Never use the `service_role` key in the app.
- The server decides fares, trip status, roles and approval. Never trust the client for these.
- Trip states: requested, accepted, arrived, started, completed, plus cancelled and expired.
- Handle loading, empty, error and offline states. Reload the active trip when the app reopens.
- Prevent double taps from repeating an action.
- Keep all text in one translation file and the currency in settings.
- Write working code, with no mock data or placeholder buttons.
- Include a README with setup and test steps.

## Step 1: database
Write one SQL migration file at `supabase/schema.sql`.

- Tables: `profiles` (passenger, rider, admin; name, phone, blocked), `vehicles` (bike or car, plate number), `rider_applications` (documents; pending, approved, rejected), `rider_status` (online, location, updated_at), `trips` (pickup, drop-off, vehicle type, status, fare, timestamps), `trip_events`, `fare_settings` (base, per km, minimum, road factor, currency), `ratings`
- Row Level Security on every table and on a private Storage bucket for rider documents
- Users cannot change their own role, blocked status or approval
- New sign-ups can only be passenger or rider, never admin
- Functions: `estimate_fare`, `request_trip`, `accept_trip`, `update_trip`, `cancel_trip`, `rate_trip`, `update_location`
- Distance is calculated in the database (PostGIS straight line x road factor), never taken from the client
- `accept_trip` is atomic so only one rider can win
- One active trip per passenger and per rider
- Only approved, online riders see nearby requests for their vehicle type
- Passengers see their rider's location only during an active trip
- Unaccepted requests expire after 3 minutes
- Blocked users cannot request or accept trips
- Enable Realtime for the tables the apps need

## Step 2: admin app (deploy on Vercel)
- Email login, admins only
- Dashboard with trip and rider counts
- Approve or reject riders, with document view
- Block and unblock users
- Trip list with filters and details
- Fare settings
