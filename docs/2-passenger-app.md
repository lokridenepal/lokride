# Passenger app (Android)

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
A mobile-first passenger app, ready to package with Capacitor for Android.

- Email sign up and login, profile
- Home map with current location
- Choose pickup and drop-off by moving a pin
- Choose bike or car and see the fare estimate
- Request a ride and show searching, expired and retry states
- Rider details, live location and trip status
- Cancel trip
- Cash payment summary and rating
- Trip history
