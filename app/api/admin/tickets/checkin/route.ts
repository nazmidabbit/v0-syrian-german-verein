import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getSupabase } from '@/lib/supabase';
import { getAuthUser, hasPermission } from '@/lib/auth';

export const dynamic = 'force-dynamic';

// Einlass mit gekauften Tickets. Antwortet in derselben Form wie der
// Teilnehmer-Check-in, damit die Einlass-Seite beides gleich behandeln kann.

const bodySchema = z
  .object({
    // Ohne Veranstaltung: nur nachschlagen, zu welcher das Ticket gehoert
    eventId: z.string().uuid().optional(),
    code: z.string().min(1).max(300),
    action: z.enum(['lookup', 'checkin', 'undo']).default('lookup'),
  })
  .strict();

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Referenznummer auf dem Ticket: Bestellcode + Position, z. B. T-7K3F9Q-01
const REF = /^T-?[A-Z0-9]{6}-?\d{2,4}$/i;

function resolveCode(raw: string): { id?: string; nr?: number; ref?: string } {
  const code = raw.trim();
  if (UUID.test(code)) return { id: code };
  if (REF.test(code)) {
    // Auch ohne Bindestriche getippt
    const plain = code.toUpperCase().replace(/-/g, '');
    return { ref: `T-${plain.slice(1, 7)}-${plain.slice(7)}` };
  }
  if (/^#?\d{1,6}$/.test(code)) return { nr: Number(code.replace('#', '')) };
  if (/^https?:\/\//i.test(code)) {
    try {
      const url = new URL(code);
      const t = url.searchParams.get('t') || '';
      if (UUID.test(t)) return { id: t };
    } catch {
      // kein gueltiger Link
    }
  }
  return {};
}

interface TicketRow {
  id: string;
  event_id: string;
  nr: number;
  ref: string;
  holder_name: string;
  type_name: string;
  type_name_ar: string;
  status: 'valid' | 'cancelled';
  checked_in_at: string | null;
  order: { code: string; buyer_email: string } | null;
}

// Als "Teilnehmer" verpackt: Name, Nummer und Ticketart an den Stellen, an
// denen die Einlass-Seite sie erwartet
function asParticipant(t: TicketRow) {
  return {
    id: t.id,
    data: {
      first_name: t.holder_name,
      teilnehmer_nr: String(t.nr),
      kategorie_ar: t.type_name_ar || t.type_name,
      notiz_ar: t.ref || t.order?.code || '',
    },
    status: t.status === 'valid' ? 'confirmed' : 'cancelled',
    checked_in_at: t.checked_in_at,
    created_at: '',
    email: t.order?.buyer_email || '',
  };
}

const COLUMNS = 'id, event_id, nr, ref, holder_name, type_name, type_name_ar, status, checked_in_at, order:ticket_orders(code, buyer_email)';

export async function POST(request: Request) {
  const user = await getAuthUser();
  if (!user || !(hasPermission(user, 'tickets') || hasPermission(user, 'teilnehmer'))) {
    return NextResponse.json({ error: 'Nicht autorisiert.' }, { status: 403 });
  }

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Ungültige Anfrage.' }, { status: 400 });
  const { eventId, code, action } = parsed.data;

  const target = resolveCode(code);
  if (!target.id && !target.ref && !(target.nr && eventId)) return NextResponse.json({ found: false, reason: 'unreadable' });

  const supabase = getSupabase();
  let query = supabase.from('tickets').select(COLUMNS);
  query = target.id
    ? query.eq('id', target.id)
    : target.ref
      ? query.eq('ref', target.ref)
      : query.eq('event_id', eventId!).eq('nr', target.nr!);
  const { data, error } = await query.maybeSingle();

  if (error) {
    console.error('Ticket-Einlass:', error.code);
    return NextResponse.json({ error: 'Fehler beim Suchen.' }, { status: 500 });
  }
  if (!data) return NextResponse.json({ found: false, reason: 'unknown' });
  const ticket = data as unknown as TicketRow;

  // Nur nachschlagen: wohin gehoert das Ticket?
  if (!eventId) return NextResponse.json({ found: true, eventId: ticket.event_id });

  // Gueltiges Ticket, aber fuer eine andere Veranstaltung
  if (ticket.event_id !== eventId) {
    const { data: other } = await supabase.from('events').select('title').eq('id', ticket.event_id).maybeSingle();
    return NextResponse.json({ found: false, reason: 'otherEvent', eventTitle: other?.title || '' });
  }

  if (ticket.status === 'cancelled' && action === 'checkin') {
    return NextResponse.json({ found: true, cancelled: true, participant: asParticipant(ticket) });
  }

  const wasCheckedIn = Boolean(ticket.checked_in_at);
  let current = ticket;
  if ((action === 'checkin' && !wasCheckedIn) || action === 'undo') {
    const { data: updated, error: updateError } = await supabase
      .from('tickets')
      .update({ checked_in_at: action === 'undo' ? null : new Date().toISOString() })
      .eq('id', ticket.id)
      .select(COLUMNS)
      .single();
    if (updateError) {
      console.error('Ticket-Check-in:', updateError.code);
      return NextResponse.json({ error: 'Check-in fehlgeschlagen.' }, { status: 500 });
    }
    current = updated as unknown as TicketRow;
  }

  const { count } = await supabase
    .from('tickets')
    .select('*', { count: 'exact', head: true })
    .eq('event_id', eventId)
    .eq('status', 'valid')
    .not('checked_in_at', 'is', null);

  return NextResponse.json({
    found: true,
    alreadyCheckedIn: action === 'checkin' && wasCheckedIn,
    participant: asParticipant(current),
    checkedIn: count || 0,
  });
}
