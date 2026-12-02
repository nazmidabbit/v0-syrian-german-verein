import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getSupabase } from '@/lib/supabase';
import { getAuthUser, hasPermission } from '@/lib/auth';
import { fulfillOrder, getStripe, sendPendingMail, sendTicketMail } from '@/lib/tickets-server';

import { refundPaypalCapture } from '@/lib/paypal';

export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const actionSchema = z.discriminatedUnion('action', [
  // Ueberweisung oder Barzahlung ist eingegangen
  z.object({ action: z.literal('confirm') }).strict(),
  // Stornieren; bei Online-Zahlung auf Wunsch gleich erstatten
  z.object({ action: z.literal('cancel'), refund: z.boolean().default(false) }).strict(),
  z.object({ action: z.literal('resend') }).strict(),
  z.object({ action: z.literal('note'), note: z.string().max(500) }).strict(),
]);

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getAuthUser();
  if (!user || !hasPermission(user, 'tickets')) {
    return NextResponse.json({ error: 'Nicht autorisiert.' }, { status: 403 });
  }
  const { id } = await params;
  if (!UUID.test(id)) return NextResponse.json({ error: 'Ungültig.' }, { status: 400 });

  const parsed = actionSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Ungültige Anfrage.' }, { status: 400 });
  const body = parsed.data;

  const supabase = getSupabase();
  const { data: order } = await supabase
    .from('ticket_orders')
    .select('id, status, method, stripe_payment_intent, paypal_capture_id, refunded')
    .eq('id', id)
    .maybeSingle();
  if (!order) return NextResponse.json({ error: 'Bestellung nicht gefunden.' }, { status: 404 });

  const who = user.name || user.email;

  try {
    switch (body.action) {
      case 'confirm': {
        if (order.status === 'paid') return NextResponse.json({ ok: true, already: true });
        if (order.status === 'cancelled') {
          return NextResponse.json({ error: 'Die Bestellung ist storniert.' }, { status: 409 });
        }
        // Auch eine abgelaufene Reservierung laesst sich bestaetigen, wenn das
        // Geld doch noch kam
        await fulfillOrder(id, { confirmedBy: who });
        return NextResponse.json({ ok: true });
      }

      case 'cancel': {
        if (order.status === 'cancelled') return NextResponse.json({ ok: true });

        let refunded = order.refunded;
        if (body.refund && order.status === 'paid' && order.method === 'paypal' && order.paypal_capture_id && !refunded) {
          try {
            await refundPaypalCapture(order.paypal_capture_id, order.id);
            refunded = true;
          } catch (refundError) {
            console.error('PayPal-Erstattung:', (refundError as Error)?.message);
            return NextResponse.json(
              { error: 'Erstattung bei PayPal fehlgeschlagen — Bestellung wurde nicht storniert.' },
              { status: 502 },
            );
          }
        }
        if (body.refund && order.status === 'paid' && order.method === 'online' && order.stripe_payment_intent && !refunded) {
          const stripe = getStripe();
          if (!stripe) return NextResponse.json({ error: 'Stripe ist nicht eingerichtet.' }, { status: 500 });
          try {
            await stripe.refunds.create({ payment_intent: order.stripe_payment_intent });
            refunded = true;
          } catch (refundError) {
            console.error('Erstattung:', (refundError as Error)?.message);
            return NextResponse.json(
              { error: 'Erstattung bei Stripe fehlgeschlagen — Bestellung wurde nicht storniert.' },
              { status: 502 },
            );
          }
        }

        await supabase
          .from('ticket_orders')
          .update({ status: 'cancelled', cancelled_at: new Date().toISOString(), refunded })
          .eq('id', id);
        await supabase.from('tickets').update({ status: 'cancelled' }).eq('order_id', id);
        return NextResponse.json({ ok: true, refunded });
      }

      case 'resend': {
        if (order.status === 'paid') await sendTicketMail(id);
        else if (order.status === 'pending') await sendPendingMail(id);
        else return NextResponse.json({ error: 'Für diese Bestellung gibt es nichts zu senden.' }, { status: 409 });
        return NextResponse.json({ ok: true });
      }

      case 'note': {
        await supabase.from('ticket_orders').update({ admin_note: body.note }).eq('id', id);
        return NextResponse.json({ ok: true });
      }
    }
  } catch (error) {
    console.error('Bestellung bearbeiten:', (error as Error)?.message);
    return NextResponse.json({ error: 'Aktion fehlgeschlagen.' }, { status: 500 });
  }
}
