# Rider app (Android)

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

## Database
Use the attached `schema.sql`. Do not change it or invent tables. If it is not attached, ask for it before writing code.

## Build
A mobile-first rider (driver) app, ready to package with Capacitor for Android.

- Email sign up and login, profile and vehicle details
- Document upload and approval status
- Online/offline switch
- Incoming requests with fare and pickup distance
- Accept, navigate (open an external maps app), arrived, start, complete
- Collect cash and rate the passenger
- Trip history and earnings

## Location tracking
- Keep it in one service file so a Capacitor background location plugin can be connected
- Send location only while online: every 5-10 seconds on a trip, every 30-60 seconds when idle
- Explain to the rider why location permission is needed before asking
