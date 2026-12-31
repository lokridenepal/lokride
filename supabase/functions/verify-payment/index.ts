// Supabase Edge Function: verify-payment
// Verifies Stripe webhook signatures (or authenticated server verification) before marking
// a trip's payment_status as 'paid'.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.4';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, stripe-signature',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

async function verifyStripeSignature(
  payload: string,
  sigHeader: string,
  secret: string
): Promise<boolean> {
  const parts = sigHeader.split(',').reduce<Record<string, string>>((acc, item) => {
    const [k, v] = item.split('=');
    if (k && v) acc[k.trim()] = v.trim();
    return acc;
  }, {});
  const timestamp = parts['t'];
  const signature = parts['v1'];
  if (!timestamp || !signature) return false;

  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const signedBytes = await crypto.subtle.sign(
    'HMAC',
    key,
    encoder.encode(`${timestamp}.${payload}`)
  );
  const computedHex = Array.from(new Uint8Array(signedBytes))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');

  return computedHex === signature;
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    const webhookSecret = Deno.env.get('STRIPE_WEBHOOK_SECRET');

    if (!supabaseUrl || !serviceRoleKey || !webhookSecret) {
      return new Response(
        JSON.stringify({ error: 'Webhook verification secrets are not configured.' }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const rawBody = await req.text();
    const sigHeader = req.headers.get('stripe-signature') ?? '';
    const isValid = await verifyStripeSignature(rawBody, sigHeader, webhookSecret);
    if (!isValid) {
      return new Response(
        JSON.stringify({ error: 'Invalid webhook signature.' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const event = JSON.parse(rawBody);
    const adminClient = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false },
    });

    if (event.type === 'payment_intent.succeeded') {
      const pi = event.data?.object;
      const tripId = pi?.metadata?.trip_id;
      if (tripId) {
        await adminClient
          .from('trips')
          .update({
            payment_status: 'paid',
            payment_reference: pi.id,
            paid_at: new Date().toISOString(),
          })
          .eq('id', tripId);

        await adminClient.from('trip_events').insert({
          trip_id: tripId,
          actor_id: null,
          event_type: 'digital_payment_succeeded',
          payload: { payment_intent_id: pi.id, amount_received: pi.amount_received, currency: pi.currency },
        });
      }
    } else if (event.type === 'payment_intent.payment_failed') {
      const pi = event.data?.object;
      const tripId = pi?.metadata?.trip_id;
      if (tripId) {
        await adminClient
          .from('trips')
          .update({ payment_status: 'failed' })
          .eq('id', tripId);
      }
    }

    return new Response(JSON.stringify({ received: true }), {
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (err) {
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : 'Unexpected error' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
});
