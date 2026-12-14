import { NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import { getSupabase } from '@/lib/supabase';
import { getAuthUser } from '@/lib/auth';
import { rateLimit } from '@/lib/rate-limit';
import { collectBackup } from '@/lib/backup';

// Vollsicherung fuer /admin/sicherung: alle Tabellen und die Liste aller
// Dateien. Die Dateien selbst laedt der Browser direkt aus dem Storage.
//
// Die Antwort enthaelt saemtliche personenbezogenen Daten und die Passwort-
// Hashes. Deshalb nur fuer Admins und nur mit erneut eingegebenem Passwort —
// eine gestohlene oder offen gelassene Sitzung reicht nicht.
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function POST(request: Request) {
  try {
    const authUser = await getAuthUser();
    if (!authUser || authUser.role !== 'admin') {
      return NextResponse.json({ error: 'Nicht autorisiert.' }, { status: 403 });
    }

    const { allowed, retryAfterMs } = rateLimit(`backup:${authUser.id}`, 5, 15 * 60_000);
    if (!allowed) {
      return NextResponse.json(
        { error: `Zu viele Versuche. Bitte warten Sie ${Math.ceil(retryAfterMs / 60000)} Minuten.` },
        { status: 429 },
      );
    }

    let body: { password?: unknown };
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: 'Ungültige Anfrage.' }, { status: 400 });
    }
    const password = typeof body?.password === 'string' ? body.password : '';
    if (!password) {
      return NextResponse.json({ error: 'Bitte geben Sie Ihr Passwort ein.' }, { status: 400 });
    }

    const supabase = getSupabase();
    const { data: user } = await supabase
      .from('users')
      .select('password')
      .eq('id', authUser.id)
      .single();

    if (!user || !(await bcrypt.compare(password, user.password))) {
      return NextResponse.json({ error: 'Das Passwort ist falsch.' }, { status: 403 });
    }

    const backup = await collectBackup(supabase);
    console.log(`Sicherung erstellt von Benutzer ${authUser.id}`);

    // Gestreamt, damit die Groessengrenze fuer Antworten nicht greift
    const bytes = new TextEncoder().encode(JSON.stringify(backup));
    const CHUNK = 256 * 1024;
    let offset = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (offset >= bytes.length) {
          controller.close();
          return;
        }
        controller.enqueue(bytes.subarray(offset, offset + CHUNK));
        offset += CHUNK;
      },
    });

    return new Response(stream, {
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    });
  } catch (error) {
    console.error('Sicherung fehlgeschlagen:', error instanceof Error ? error.message : error);
    return NextResponse.json({ error: 'Die Sicherung konnte nicht erstellt werden.' }, { status: 500 });
  }
}
