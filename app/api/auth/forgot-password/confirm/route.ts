import { NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import { getSupabase } from '@/lib/supabase';
import { rateLimit } from '@/lib/rate-limit';
import { hashIp, getClientIp } from '@/lib/form-token';
import { parseResetToken, verifyResetToken } from '@/lib/password-reset';

// Neues Passwort ueber den Link aus der Mail setzen.
export const dynamic = 'force-dynamic';

const MIN_LENGTH = 8;
// bcrypt beruecksichtigt nur die ersten 72 Bytes
const MAX_BYTES = 72;

const INVALID_LINK = {
  error: 'Der Link ist ungültig oder abgelaufen. Bitte fordern Sie einen neuen an.',
  code: 'invalid_link',
};

export async function POST(request: Request) {
  try {
    const ip = hashIp(getClientIp(request));
    const { allowed } = rateLimit(`forgot-confirm:${ip}`, 10, 15 * 60_000);
    if (!allowed) {
      return NextResponse.json(
        { error: 'Zu viele Versuche. Bitte versuchen Sie es später erneut.' },
        { status: 429 },
      );
    }

    let body: { token?: unknown; newPassword?: unknown };
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: 'Ungültige Anfrage.' }, { status: 400 });
    }
    const token = typeof body?.token === 'string' ? body.token : '';
    const newPassword = typeof body?.newPassword === 'string' ? body.newPassword : '';

    if (newPassword.length < MIN_LENGTH) {
      return NextResponse.json(
        { error: `Das neue Passwort muss mindestens ${MIN_LENGTH} Zeichen lang sein.` },
        { status: 400 },
      );
    }
    if (Buffer.byteLength(newPassword, 'utf8') > MAX_BYTES) {
      return NextResponse.json({ error: 'Das neue Passwort ist zu lang.' }, { status: 400 });
    }

    const parsed = parseResetToken(token);
    if (!parsed) return NextResponse.json(INVALID_LINK, { status: 400 });

    const supabase = getSupabase();
    const { data: user } = await supabase
      .from('users')
      .select('id, password')
      .eq('id', parsed.userId)
      .maybeSingle();

    if (!user || !verifyResetToken(parsed, user.password)) {
      return NextResponse.json(INVALID_LINK, { status: 400 });
    }

    const hashedPassword = await bcrypt.hash(newPassword, 10);
    // Nur schreiben, wenn der Hash noch derselbe ist — zwei gleichzeitige
    // Aufrufe desselben Links setzen das Passwort so nicht zweimal.
    const { data: updated, error } = await supabase
      .from('users')
      .update({ password: hashedPassword })
      .eq('id', user.id)
      .eq('password', user.password)
      .select('id');

    if (error) return NextResponse.json({ error: 'Fehler beim Speichern.' }, { status: 500 });
    if (!updated || updated.length === 0) return NextResponse.json(INVALID_LINK, { status: 400 });

    return NextResponse.json({ message: 'Passwort erfolgreich geändert.' });
  } catch {
    return NextResponse.json({ error: 'Serverfehler.' }, { status: 500 });
  }
}
