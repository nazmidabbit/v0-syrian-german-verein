import { NextResponse } from 'next/server';
import type Stripe from 'stripe';
import { getSupabase } from '@/lib/supabase';
import { fulfillOrder, getStripe } from '@/lib/tickets-server';

export const dynamic = 'force-dynamic';

// Stripe meldet hier, wenn eine Zahlung durch ist. Im Stripe-Dashboard unter
// Entwickler -> Webhooks einrichten:
//   URL:      https://www.sygs.de/api/stripe/webhook
//   Ereignisse: checkout.session.completed,
//               checkout.session.async_payment_succeeded,
//               checkout.session.async_payment_failed,
//               checkout.session.expired
// Das Signatur-Geheimnis kommt nach STRIPE_WEBHOOK_SECRET.

function orderIdOf(session: Stripe.Checkout.Session): string | null {
  return session.metadata?.order_id || session.client_reference_id || null;
}

export async function POST(request: Request) {
  const stripe = getStripe();
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!stripe || !secret) return NextResponse.json({ error: 'not configured' }, { status: 503 });

  // Die Signatur gilt fuer den Rohtext — deshalb nicht als JSON lesen
  const body = await request.text();
  const signature = request.headers.get('stripe-signature') || '';

  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(body, signature, secret);
  } catch {
    return NextResponse.json({ error: 'invalid signature' }, { status: 400 });
  }

  try {
    switch (event.type) {
      case 'checkout.session.completed':
      case 'checkout.session.async_payment_succeeded': {
        const session = event.data.object as Stripe.Checkout.Session;
        const orderId = orderIdOf(session);
        // SEPA-Lastschrift meldet "completed" schon vor dem Geldeingang —
        // Tickets gibt es erst, wenn wirklich bezahlt ist
        if (orderId && (session.payment_status === 'paid' || session.payment_status === 'no_payment_required')) {
          await fulfillOrder(orderId, {
            confirmedBy: 'stripe',
            paymentIntent: typeof session.payment_intent === 'string' ? session.payment_intent : null,
          });
        }
        break;
      }
      case 'checkout.session.async_payment_failed':
      case 'checkout.session.expired': {
        const session = event.data.object as Stripe.Checkout.Session;
        const orderId = orderIdOf(session);
        if (orderId) {
          await getSupabase()
            .from('ticket_orders')
            .update({ status: 'expired' })
            .eq('id', orderId)
            .eq('status', 'pending');
        }
        break;
      }
    }
  } catch (error) {
    // 500 -> Stripe versucht es spaeter erneut
    console.error('Stripe-Webhook:', event.type, (error as Error)?.message);
    return NextResponse.json({ error: 'processing failed' }, { status: 500 });
  }

  return NextResponse.json({ received: true });
}
