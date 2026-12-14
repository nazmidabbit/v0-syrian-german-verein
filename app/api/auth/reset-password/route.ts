import { NextRequest, NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import { getSupabase } from '@/lib/supabase';
import { getAuthUser } from '@/lib/auth';
import { rateLimit } from '@/lib/rate-limit';

// Eigenes Passwort aendern — fuer jede angemeldete Person, unabhaengig von
// Rolle und Berechtigungen. Das aktuelle Passwort wird immer verlangt, damit
// ein offen gelassener Browser nicht reicht, um das Konto zu uebernehmen.
export const dynamic = 'force-dynamic';

const MIN_LENGTH = 8;
// bcrypt beruecksichtigt nur die ersten 72 Bytes
const MAX_BYTES = 72;

export async function POST(req: NextRequest) {
  try {
    const authUser = await getAuthUser();
    if (!authUser) {
      return NextResponse.json({ error: 'Nicht authentifiziert.' }, { status: 401 });
    }

    // Bremst das Durchprobieren des aktuellen Passworts
    const { allowed, retryAfterMs } = rateLimit(`pwchange:${authUser.id}`, 5, 15 * 60_000);
    if (!allowed) {
      return NextResponse.json(
        { error: `Zu viele Versuche. Bitte warten Sie ${Math.ceil(retryAfterMs / 60000)} Minuten.` },
        { status: 429 },
      );
    }

    let body: { currentPassword?: unknown; newPassword?: unknown };
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: 'Ungültige Anfrage.' }, { status: 400 });
    }

    const currentPassword = typeof body?.currentPassword === 'string' ? body.currentPassword : '';
    const newPassword = typeof body?.newPassword === 'string' ? body.newPassword : '';

    if (!currentPassword || !newPassword) {
      return NextResponse.json({ error: 'Bitte alle Felder ausfüllen.' }, { status: 400 });
    }

    if (newPassword.length < MIN_LENGTH) {
      return NextResponse.json(
        { error: `Das neue Passwort muss mindestens ${MIN_LENGTH} Zeichen lang sein.` },
        { status: 400 },
      );
    }

    if (Buffer.byteLength(newPassword, 'utf8') > MAX_BYTES) {
      return NextResponse.json({ error: 'Das neue Passwort ist zu lang.' }, { status: 400 });
    }

    if (newPassword === currentPassword) {
      return NextResponse.json(
        { error: 'Das neue Passwort muss sich vom aktuellen unterscheiden.' },
        { status: 400 },
      );
    }

    const supabase = getSupabase();

    const { data: user } = await supabase
      .from('users')
      .select('id, password')
      .eq('id', authUser.id)
      .single();

    if (!user) {
      return NextResponse.json({ error: 'Nicht authentifiziert.' }, { status: 401 });
    }

    const isMatch = await bcrypt.compare(currentPassword, user.password);
    if (!isMatch) {
      // code: damit die Seite die Meldung in der gewaehlten Sprache zeigen kann
      return NextResponse.json(
        { error: 'Das aktuelle Passwort ist falsch.', code: 'wrong_password' },
        { status: 400 },
      );
    }

    const hashedPassword = await bcrypt.hash(newPassword, 10);

    const { error } = await supabase
      .from('users')
      .update({ password: hashedPassword })
      .eq('id', user.id);

    if (error) {
      return NextResponse.json({ error: 'Fehler beim Speichern.' }, { status: 500 });
    }

    return NextResponse.json({ message: 'Passwort erfolgreich geändert.' });
  } catch {
    return NextResponse.json({ error: 'Serverfehler.' }, { status: 500 });
  }
}
