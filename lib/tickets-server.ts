// Serverseitiger Teil des Ticketverkaufs: Stripe, Ausstellen der Tickets und
// die Mails an Kaeuferinnen und Kaeufer. Nur auf dem Server verwenden.

import crypto from 'crypto';
import QRCode from 'qrcode';
import Stripe from 'stripe';
import { getSupabase } from '@/lib/supabase';
import { getTransporter, ABSENDER } from '@/lib/mailer';
import { SITE_URL } from '@/lib/site';
import { paypalConfig, settlePaypalOrder } from '@/lib/paypal';
import {
  formatPrice,
  ticketPagePath,
  ticketQrUrl,
  type Ticket,
  type TicketMethod,
  type TicketOrder,
} from '@/lib/tickets';

// Links in Mails und QR-Codes. NEXT_PUBLIC_BASE_URL gilt schon fuer die
// uebrigen Mail-Links; ohne sie die kanonische Adresse.
export function baseUrl(): string {
  return (process.env.NEXT_PUBLIC_BASE_URL || SITE_URL).replace(/\/+$/, '');
}

let _stripe: Stripe | null = null;

export function getStripe(): Stripe | null {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) return null;
  if (!_stripe) _stripe = new Stripe(key);
  return _stripe;
}

export interface BankDetails {
  holder: string;
  iban: string;
  bic: string;
}

// Ohne IBAN wird Ueberweisung gar nicht erst angeboten
export function bankDetails(): BankDetails | null {
  const iban = (process.env.BANK_IBAN || '').trim();
  if (!iban) return null;
  return {
    holder: (process.env.BANK_HOLDER || 'Syrische Gemeinschaft im Saarland e.V.').trim(),
    iban,
    bic: (process.env.BANK_BIC || '').trim(),
  };
}

// Welche Zahlarten tatsaechlich gehen: was die Veranstaltung erlaubt UND
// technisch eingerichtet ist
export function availableMethods(eventMethods: string[] | null | undefined): TicketMethod[] {
  const allowed = new Set(eventMethods || []);
  const result: TicketMethod[] = [];
  if (allowed.has('paypal') && paypalConfig()) result.push('paypal');
  if (allowed.has('online') && getStripe()) result.push('online');
  if (allowed.has('transfer') && bankDetails()) result.push('transfer');
  if (allowed.has('cash')) result.push('cash');
  return result;
}

// Ohne 0/O und 1/I, damit der Code am Telefon und im Verwendungszweck nicht
// verwechselt wird
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function newOrderCode(): string {
  const bytes = crypto.randomBytes(6);
  let code = '';
  for (const b of bytes) code += CODE_CHARS[b % CODE_CHARS.length];
  return `T-${code}`;
}

export function newAccessKey(): string {
  return crypto.randomBytes(18).toString('base64url');
}

export function keyMatches(expected: string, given: string): boolean {
  const a = Buffer.from(expected);
  const b = Buffer.from(given || '');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

interface EventInfo {
  id: string;
  title: string;
  title_ar: string;
  date: string;
}

async function loadEvent(eventId: string): Promise<EventInfo | null> {
  const { data } = await getSupabase()
    .from('events')
    .select('id, title, title_ar, date')
    .eq('id', eventId)
    .maybeSingle();
  return (data as EventInfo | null) ?? null;
}

async function loadOrderFull(orderId: string) {
  const supabase = getSupabase();
  const { data: order } = await supabase
    .from('ticket_orders')
    .select('*')
    .eq('id', orderId)
    .maybeSingle();
  if (!order) return null;
  const { data: tickets } = await supabase
    .from('tickets')
    .select('*')
    .eq('order_id', orderId)
    .order('nr');
  return { order: order as TicketOrder & { access_key: string }, tickets: (tickets || []) as Ticket[] };
}

// Bezahlt -> Tickets ausstellen und verschicken. Gefahrlos mehrfach
// aufrufbar; die Mail geht nur beim Aufruf raus, der die Tickets erzeugt hat.
export async function fulfillOrder(
  orderId: string,
  opts: { confirmedBy?: string; paymentIntent?: string | null } = {},
): Promise<boolean> {
  const { data: issued, error } = await getSupabase().rpc('issue_tickets', {
    p_order_id: orderId,
    p_confirmed_by: opts.confirmedBy || '',
    p_payment_intent: opts.paymentIntent || null,
  });
  if (error) {
    console.error('Tickets ausstellen:', error.code, error.message);
    throw new Error('issue_tickets');
  }
  if (issued) {
    try {
      await sendTicketMail(orderId);
    } catch (mailError) {
      // Die Tickets gelten trotzdem — die Mail laesst sich im Admin erneut senden
      console.error('Ticket-Mail:', (mailError as Error)?.message);
    }
  }
  return Boolean(issued);
}

// Stripe-Sitzung nachpruefen — fuer die Rueckkehr von Stripe, falls der
// Webhook noch nicht da war (oder lokal gar nicht ankommt)
export async function syncStripeOrder(order: { id: string; status: string; stripe_session_id: string | null }) {
  const stripe = getStripe();
  if (!stripe || !order.stripe_session_id || order.status !== 'pending') return;
  try {
    const session = await stripe.checkout.sessions.retrieve(order.stripe_session_id);
    if (session.payment_status === 'paid' || session.payment_status === 'no_payment_required') {
      await fulfillOrder(order.id, {
        confirmedBy: 'stripe',
        paymentIntent: typeof session.payment_intent === 'string' ? session.payment_intent : null,
      });
    } else if (session.status === 'expired') {
      await getSupabase()
        .from('ticket_orders')
        .update({ status: 'expired' })
        .eq('id', order.id)
        .eq('status', 'pending');
    }
  } catch (error) {
    console.error('Stripe-Abgleich:', (error as Error)?.message);
  }
}

// PayPal-Zahlung nachpruefen und — wenn der Kaeufer zugestimmt hat — abbuchen.
// Laeuft bei der Rueckkehr von PayPal und solange die Ticket-Seite wartet.
export async function syncPaypalOrder(order: {
  id: string;
  status: string;
  amount_cents: number;
  expires_at: string | null;
  paypal_order_id: string | null;
}) {
  if (!paypalConfig() || !order.paypal_order_id || order.status !== 'pending') return;
  // Reservierung abgelaufen: nicht mehr abbuchen, der Platz kann weg sein.
  // Eine bereits erfolgte Abbuchung wird trotzdem noch erkannt.
  const expired = Boolean(order.expires_at && new Date(order.expires_at).getTime() < Date.now());
  try {
    const payment = await settlePaypalOrder(
      order.paypal_order_id,
      { orderId: order.id, amountCents: order.amount_cents },
      { capture: !expired },
    );
    if (payment.state === 'paid') {
      await getSupabase().from('ticket_orders').update({ paypal_capture_id: payment.captureId }).eq('id', order.id);
      await fulfillOrder(order.id, { confirmedBy: 'paypal' });
    } else if (payment.state === 'failed') {
      console.error('PayPal-Zahlung abgelehnt:', order.id, payment.reason);
    }
  } catch (error) {
    console.error('PayPal-Abgleich:', (error as Error)?.message);
  }
}

// Offene Online-Zahlung nachpruefen, egal ueber welchen Anbieter
export async function syncOnlineOrder(order: {
  id: string;
  status: string;
  amount_cents: number;
  expires_at: string | null;
  paypal_order_id: string | null;
  stripe_session_id: string | null;
}) {
  if (order.status !== 'pending') return;
  if (order.paypal_order_id) await syncPaypalOrder(order);
  else if (order.stripe_session_id) await syncStripeOrder(order);
}

// ---------------------------------------------------------------- Mails

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatEventDate(date: string, locale: 'de' | 'ar'): string {
  return new Date(date).toLocaleDateString(locale === 'ar' ? 'ar-SY-u-nu-latn' : 'de-DE', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'Europe/Berlin',
  });
}

function mailFrame(dir: 'ltr' | 'rtl', inner: string) {
  return `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;" dir="${dir}">
      ${inner}
      <hr style="border: none; border-top: 1px solid #eee; margin: 20px 0;" />
      <p style="color: #999; font-size: 12px;">${ABSENDER} - sygs.de</p>
    </div>`;
}

function itemsTable(order: TicketOrder, isAr: boolean) {
  const rows = order.items
    .map(
      (item) => `
        <tr>
          <td style="padding: 6px 0;">${item.qty} × ${escapeHtml(isAr && item.name_ar ? item.name_ar : item.name)}</td>
          <td style="padding: 6px 0; text-align: ${isAr ? 'left' : 'right'};" dir="ltr">${formatPrice(item.price_cents * item.qty, isAr ? 'ar' : 'de')}</td>
        </tr>`,
    )
    .join('');
  return `
    <table style="width: 100%; border-collapse: collapse; font-size: 15px;">
      ${rows}
      <tr style="border-top: 1px solid #ddd; font-weight: bold;">
        <td style="padding: 8px 0;">${isAr ? 'المجموع' : 'Summe'}</td>
        <td style="padding: 8px 0; text-align: ${isAr ? 'left' : 'right'};" dir="ltr">${formatPrice(order.amount_cents, isAr ? 'ar' : 'de')}</td>
      </tr>
    </table>`;
}

function button(href: string, label: string) {
  return `<p style="margin: 24px 0;"><a href="${href}" style="background-color: #006911; color: white; padding: 12px 24px; text-decoration: none; border-radius: 8px; font-weight: bold;">${label}</a></p>`;
}

// Nach Bestellung per Ueberweisung oder bar: Zahlungshinweise
export async function sendPendingMail(orderId: string) {
  const full = await loadOrderFull(orderId);
  if (!full) return;
  const { order } = full;
  const event = await loadEvent(order.event_id);
  if (!event) return;

  const isAr = order.locale === 'ar';
  const title = escapeHtml(isAr && event.title_ar ? event.title_ar : event.title);
  const link = `${baseUrl()}${ticketPagePath(order.id, order.access_key)}`;
  const bank = bankDetails();
  const amount = formatPrice(order.amount_cents, order.locale);
  const until = order.expires_at
    ? new Date(order.expires_at).toLocaleDateString(isAr ? 'ar-SY-u-nu-latn' : 'de-DE', { timeZone: 'Europe/Berlin' })
    : '';

  let instructions = '';
  if (order.method === 'transfer' && bank) {
    const rows = [
      [isAr ? 'صاحب الحساب' : 'Kontoinhaber', bank.holder],
      ['IBAN', bank.iban],
      ...(bank.bic ? [['BIC', bank.bic]] : []),
      [isAr ? 'المبلغ' : 'Betrag', amount],
      [isAr ? 'سبب التحويل' : 'Verwendungszweck', order.code],
    ]
      .map(
        ([k, v]) =>
          `<tr><td style="padding: 4px 0; color: #666;">${k}</td><td style="padding: 4px 0; font-weight: bold;" dir="ltr">${escapeHtml(v)}</td></tr>`,
      )
      .join('');
    instructions = isAr
      ? `<p style="line-height: 1.6;">يرجى تحويل المبلغ${until ? ` حتى <span dir="ltr">${until}</span>` : ''} إلى الحساب التالي، مع ذكر رمز الطلب كسبب للتحويل. ستصلك التذاكر برمز QR فور وصول المبلغ.</p>
         <table style="background: #f6f6f6; border-radius: 8px; padding: 12px 16px; width: 100%;">${rows}</table>`
      : `<p style="line-height: 1.6;">Bitte überweisen Sie den Betrag${until ? ` bis zum ${until}` : ''} auf folgendes Konto und geben Sie den Bestellcode als Verwendungszweck an. Sobald das Geld eingegangen ist, schicken wir Ihnen die Tickets mit QR-Code.</p>
         <table style="background: #f6f6f6; border-radius: 8px; padding: 12px 16px; width: 100%;">${rows}</table>`;
  } else {
    instructions = isAr
      ? `<p style="line-height: 1.6;">لقد اخترت الدفع نقداً. يرجى دفع مبلغ <strong dir="ltr">${amount}</strong> لدى الجمعية مع ذكر رمز الطلب <strong dir="ltr">${order.code}</strong>. بعد الدفع تصلك التذاكر برمز QR.</p>`
      : `<p style="line-height: 1.6;">Sie haben Barzahlung gewählt. Bitte zahlen Sie <strong>${amount}</strong> beim Verein und nennen Sie dabei den Bestellcode <strong>${order.code}</strong>. Nach der Zahlung erhalten Sie die Tickets mit QR-Code.</p>`;
  }

  const inner = isAr
    ? `<h2 style="color: #333;">مرحباً ${escapeHtml(order.buyer_name)}،</h2>
       <p style="line-height: 1.6;">شكراً لطلبك تذاكر «${title}» (${formatEventDate(event.date, 'ar')}). رمز الطلب: <strong dir="ltr">${order.code}</strong></p>
       ${itemsTable(order, true)}
       ${instructions}
       <div dir="ltr">${button(link, 'عرض الطلب')}</div>`
    : `<h2 style="color: #333;">Hallo ${escapeHtml(order.buyer_name)},</h2>
       <p style="line-height: 1.6;">vielen Dank für Ihre Ticketbestellung zu „${title}" (${formatEventDate(event.date, 'de')}). Bestellcode: <strong>${order.code}</strong></p>
       ${itemsTable(order, false)}
       ${instructions}
       ${button(link, 'Bestellung ansehen')}`;

  await getTransporter().sendMail({
    from: `"${ABSENDER}" <${process.env.MAIL_FROM || process.env.SMTP_USER}>`,
    to: order.buyer_email,
    subject: isAr
      ? `طلب التذاكر ${order.code}: ${event.title_ar || event.title} - SYGS`
      : `Ihre Ticketbestellung ${order.code}: ${event.title} - SYGS`,
    html: mailFrame(isAr ? 'rtl' : 'ltr', inner),
  });
}

// Die Tickets selbst — mit QR-Codes direkt in der Mail, damit sie am Eingang
// auch ohne Netz auf dem Handy zu zeigen sind
export async function sendTicketMail(orderId: string) {
  const full = await loadOrderFull(orderId);
  if (!full) return;
  const { order, tickets } = full;
  const event = await loadEvent(order.event_id);
  if (!event) return;

  const valid = tickets.filter((t) => t.status === 'valid');
  const isAr = order.locale === 'ar';
  const title = escapeHtml(isAr && event.title_ar ? event.title_ar : event.title);
  const link = `${baseUrl()}${ticketPagePath(order.id, order.access_key)}`;

  const attachments = await Promise.all(
    valid.map(async (t) => ({
      filename: `Ticket-${t.nr}.png`,
      content: await QRCode.toBuffer(ticketQrUrl(baseUrl(), t.id), {
        width: 360,
        margin: 2,
        errorCorrectionLevel: 'M',
      }),
      cid: `ticket-${t.id}@sygs`,
    })),
  );

  const cards = valid
    .map(
      (t) => `
      <div style="border: 1px solid #e4e4e4; border-radius: 12px; padding: 16px; margin: 12px 0; text-align: center;">
        <p style="margin: 0; font-size: 22px; font-weight: bold; color: #006911;" dir="ltr">#${t.nr}</p>
        <p style="margin: 4px 0 8px; color: #555;">${escapeHtml(isAr && t.type_name_ar ? t.type_name_ar : t.type_name)}</p>
        <img src="cid:ticket-${t.id}@sygs" width="240" height="240" alt="QR #${t.nr}" style="display: block; margin: 0 auto;" />
        <p style="margin: 10px 0 0; font-family: monospace; font-size: 15px; letter-spacing: 1px; color: #333;" dir="ltr">${escapeHtml(t.ref || '')}</p>
      </div>`,
    )
    .join('');

  const inner = isAr
    ? `<h2 style="color: #333;">مرحباً ${escapeHtml(order.buyer_name)}،</h2>
       <p style="line-height: 1.6;">تم تأكيد الدفع — هذه تذاكرك لـ «${title}» (${formatEventDate(event.date, 'ar')}). يرجى إبراز رمز QR عند المدخل، لكل شخص تذكرة واحدة.</p>
       <p style="color: #666;">رمز الطلب: <strong dir="ltr">${order.code}</strong></p>
       ${cards}
       <div dir="ltr">${button(link, 'عرض التذاكر')}</div>`
    : `<h2 style="color: #333;">Hallo ${escapeHtml(order.buyer_name)},</h2>
       <p style="line-height: 1.6;">Ihre Zahlung ist bestätigt — hier sind Ihre Tickets für „${title}" (${formatEventDate(event.date, 'de')}). Bitte zeigen Sie den QR-Code am Eingang vor, ein Ticket pro Person.</p>
       <p style="color: #666;">Bestellcode: <strong>${order.code}</strong></p>
       ${cards}
       ${button(link, 'Tickets ansehen')}`;

  await getTransporter().sendMail({
    from: `"${ABSENDER}" <${process.env.MAIL_FROM || process.env.SMTP_USER}>`,
    to: order.buyer_email,
    subject: isAr
      ? `تذاكرك: ${event.title_ar || event.title} - SYGS`
      : `Ihre Tickets: ${event.title} - SYGS`,
    html: mailFrame(isAr ? 'rtl' : 'ltr', inner),
    attachments,
  });
}

// Kurze Nachricht an den Verein bei neuen Bestellungen, die jemand
// bestaetigen muss
export async function notifyAdminPending(orderId: string) {
  const full = await loadOrderFull(orderId);
  if (!full) return;
  const { order } = full;
  const event = await loadEvent(order.event_id);
  const lines = [
    `Neue Ticketbestellung (${order.method === 'transfer' ? 'Überweisung' : 'Barzahlung'}) — wartet auf Zahlung:`,
    '',
    `Veranstaltung: ${event?.title || order.event_id}`,
    `Bestellcode: ${order.code}`,
    `Name: ${order.buyer_name}`,
    `E-Mail: ${order.buyer_email}`,
    `Betrag: ${formatPrice(order.amount_cents)}`,
    ...order.items.map((i) => `  ${i.qty} × ${i.name}`),
    '',
    `Zahlung bestätigen: ${baseUrl()}/admin/tickets?event=${order.event_id}&q=${order.code}`,
  ];
  await getTransporter().sendMail({
    from: `"Tickets" <${process.env.MAIL_FROM || process.env.SMTP_USER}>`,
    to: process.env.MAIL_TO || 'info@sygs.de',
    subject: `Ticketbestellung ${order.code} wartet auf Zahlung`,
    text: lines.join('\n'),
  });
}
