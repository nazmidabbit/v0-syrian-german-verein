import { NextResponse } from 'next/server';
import { getSupabase } from '@/lib/supabase';
import { getAuthUser, hasPermission } from '@/lib/auth';

export const dynamic = 'force-dynamic';

// Veranstaltungen fuer die Ticket-Verwaltung und die Einlasskontrolle,
// jeweils mit Zahl der gueltigen und eingelassenen Tickets
export async function GET() {
  const user = await getAuthUser();
  if (!user || !(hasPermission(user, 'tickets') || hasPermission(user, 'teilnehmer'))) {
    return NextResponse.json({ error: 'Nicht autorisiert.' }, { status: 403 });
  }

  const supabase = getSupabase();
  const { data: events, error } = await supabase
    .from('events')
    .select('id, title, title_ar, date, tickets_enabled')
    .order('date', { ascending: false });

  if (error) {
    // Ohne tickets.sql fehlt die Spalte — Hinweis statt leerer Seite
    return NextResponse.json({ error: 'Bitte zuerst supabase-migrations/tickets.sql einspielen.' }, { status: 500 });
  }

  const { data: tickets } = await supabase.from('tickets').select('event_id, checked_in_at').eq('status', 'valid');
  const counts = new Map<string, { sold: number; checkedIn: number }>();
  for (const t of tickets || []) {
    const c = counts.get(t.event_id) || { sold: 0, checkedIn: 0 };
    c.sold++;
    if (t.checked_in_at) c.checkedIn++;
    counts.set(t.event_id, c);
  }

  return NextResponse.json({
    events: (events || []).map((e) => ({ ...e, ...(counts.get(e.id) || { sold: 0, checkedIn: 0 }) })),
  });
}
