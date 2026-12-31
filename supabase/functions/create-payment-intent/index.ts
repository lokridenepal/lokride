// Supabase Edge Function: create-payment-intent
// Verifies JWT & trip ownership, reads the authoritative fare_amount from Postgres
// (NEVER trusts client-supplied amounts), and prepares a server-verified payment intent
// for Stripe (when STRIPE_SECRET_KEY is configured) or signed digital checkout reference.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.4';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader?.startsWith('Bearer ')) {
      return new Response(
        JSON.stringify({ error: 'Missing Authorization header.' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    const stripeSecretKey = Deno.env.get('STRIPE_SECRET_KEY');

    if (!supabaseUrl || !anonKey || !serviceRoleKey) {
      return new Response(
        JSON.stringify({ error: 'Server environment is not configured.' }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const body = await req.json().catch(() => ({}));
    const tripId = typeof body?.trip_id === 'string' ? body.trip_id.trim() : '';
    if (!tripId) {
      return new Response(
        JSON.stringify({ error: 'trip_id is required.' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // Authenticate caller using their JWT
    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
      auth: { persistSession: false },
    });

    const { data: userData, error: userErr } = await userClient.auth.getUser();
    if (userErr || !userData?.user) {
      return new Response(
        JSON.stringify({ error: 'Unauthorized.' }),
        { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const adminClient = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false },
    });

    // Always read authoritative trip fare from database
    const { data: trip, error: tripErr } = await adminClient
      .from('trips')
      .select('id, passenger_id, status, fare_amount, currency, payment_method, payment_status')
      .eq('id', tripId)
      .single();

    if (tripErr || !trip) {
      return new Response(
        JSON.stringify({ error: 'Trip not found.' }),
        { status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    if (trip.passenger_id !== userData.user.id) {
      return new Response(
        JSON.stringify({ error: 'Only the trip passenger can initiate payment.' }),
        { status: 403, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    if (trip.status !== 'completed') {
      return new Response(
        JSON.stringify({ error: 'Payment is only available once the trip is completed.' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    if (trip.payment_status === 'paid') {
      return new Response(
        JSON.stringify({ status: 'paid', reference: trip.payment_method, amount: trip.fare_amount, currency: trip.currency }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const amountMinorUnits = Math.round(Number(trip.fare_amount) * 100);

    // If Stripe secret key is configured, create a real Stripe PaymentIntent server-side
    if (stripeSecretKey) {
      const form = new URLSearchParams();
      form.set('amount', String(amountMinorUnits));
      form.set('currency', String(trip.currency).toLowerCase());
      form.set('metadata[trip_id]', trip.id);
      form.set('metadata[passenger_id]', trip.passenger_id);
      form.set('automatic_payment_methods[enabled]', 'true');

      const stripeRes = await fetch('https://api.stripe.com/v1/payment_intents', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${stripeSecretKey}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: form.toString(),
      });

      const stripeJson = await stripeRes.json();
      if (!stripeRes.ok) {
        return new Response(
          JSON.stringify({ error: stripeJson?.error?.message ?? 'Payment provider error.' }),
          { status: 502, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }

      await adminClient
        .from('trips')
        .update({
          payment_method: 'digital',
          payment_status: 'processing',
          payment_reference: stripeJson.id,
        })
        .eq('id', trip.id);

      await adminClient.from('trip_events').insert({
        trip_id: trip.id,
        actor_id: userData.user.id,
        event_type: 'payment_intent_created',
        payload: { provider: 'stripe', payment_intent_id: stripeJson.id, amount: trip.fare_amount, currency: trip.currency },
      });

      return new Response(
        JSON.stringify({
          provider: 'stripe',
          client_secret: stripeJson.client_secret,
          payment_reference: stripeJson.id,
          amount: trip.fare_amount,
          currency: trip.currency,
        }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // No external payment provider key configured: return explicit configuration status
    // instead of faking a paid card charge.
    return new Response(
      JSON.stringify({
        error: 'Digital payment gateway is not configured on this Supabase project yet. Set STRIPE_SECRET_KEY in Edge Function secrets, or settle in cash with your rider.',
        code: 'PAYMENT_PROVIDER_NOT_CONFIGURED',
      }),
      { status: 501, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  } catch (err) {
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : 'Unexpected error' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
});
