import { NextResponse } from 'next/server';
import bcrypt from 'bcryptjs';
import { getSupabase } from '@/lib/supabase';
import { getAuthUser } from '@/lib/auth';
import { rateLimit } from '@/lib/rate-limit';
import { listTables, listFiles } from '@/lib/backup';
import { issueRestoreToken, verifyRestoreToken } from '@/lib/restore-token';

// Sicherung zurueckspielen (/admin/sicherung). Die ZIP-Datei wird im Browser
// gelesen und in kleinen Schritten hierher geschickt — eine Anfrage darf
// hoechstens wenige MB gross sein.
//
//   start    Passwort pruefen, Freigabe fuer 20 Minuten ausstellen
//   existing welche Zeilen einer Tabelle gibt es schon? (Probelauf)
//   write    Zeilen einer Tabelle schreiben
//   files    Liste der Dateien im Storage (Probelauf)
//   fileUrl  Adresse, an die der Browser eine Datei direkt hochlaedt
//
// Diese Route kann jede Tabelle ueberschreiben. Deshalb: nur Admins, Passwort
// erneut eingeben, und Tabellen- wie Bucket-Namen werden gegen das geprueft,
// was es in Supabase wirklich gibt.
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const MAX_ROWS = 500;

type Row = Record<string, unknown>;

function isRow(value: unknown): value is Row {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function safePath(path: unknown): path is string {
  return (
    typeof path === 'string' &&
    path.length > 0 &&
    path.length < 1000 &&
    !path.startsWith('/') &&
    !path.includes('\\') &&
    !path.split('/').some((part) => part === '' || part === '.' || part === '..')
  );
}

export async function POST(request: Request) {
  try {
    const authUser = await getAuthUser();
    if (!authUser || authUser.role !== 'admin') {
      return NextResponse.json({ error: 'Nicht autorisiert.' }, { status: 403 });
    }

    let body: Row;
    try {
      const parsed = await request.json();
      if (!isRow(parsed)) throw new Error('body');
      body = parsed;
    } catch {
      return NextResponse.json({ error: 'Ungültige Anfrage.' }, { status: 400 });
    }

    const supabase = getSupabase();

    // --- Passwort pruefen, Freigabe ausstellen ---
    if (body.action === 'start') {
      const { allowed, retryAfterMs } = rateLimit(`restore:${authUser.id}`, 5, 15 * 60_000);
      if (!allowed) {
        return NextResponse.json(
          { error: `Zu viele Versuche. Bitte warten Sie ${Math.ceil(retryAfterMs / 60000)} Minuten.` },
          { status: 429 },
        );
      }
      const password = typeof body.password === 'string' ? body.password : '';
      const { data: user } = await supabase.from('users').select('password').eq('id', authUser.id).single();
      if (!password || !user || !(await bcrypt.compare(password, user.password))) {
        return NextResponse.json({ error: 'Das Passwort ist falsch.' }, { status: 403 });
      }
      console.log(`Zurueckspielen freigegeben fuer Benutzer ${authUser.id}`);
      return NextResponse.json({ token: issueRestoreToken(authUser.id) });
    }

    if (typeof body.token !== 'string' || !verifyRestoreToken(body.token, authUser.id)) {
      return NextResponse.json(
        { error: 'Die Freigabe ist abgelaufen. Bitte Passwort erneut eingeben.', code: 'token' },
        { status: 403 },
      );
    }

    // --- Dateien ---
    if (body.action === 'files' || body.action === 'fileUrl') {
      const { data: buckets, error } = await supabase.storage.listBuckets();
      if (error) throw new Error(error.message);

      if (body.action === 'files') {
        const files: { bucket: string; path: string; size: number | null }[] = [];
        for (const bucket of buckets || []) {
          for (const f of await listFiles(supabase, bucket.id)) files.push({ bucket: f.bucket, path: f.path, size: f.size });
        }
        return NextResponse.json({ buckets: (buckets || []).map((b) => b.id), files });
      }

      const bucket = (buckets || []).find((b) => b.id === body.bucket);
      if (!bucket || !safePath(body.path)) {
        return NextResponse.json({ error: 'Unbekannter Speicherort.' }, { status: 400 });
      }
      const signed = await supabase.storage
        .from(bucket.id)
        .createSignedUploadUrl(body.path, { upsert: body.overwrite === true });
      if (signed.error || !signed.data) {
        return NextResponse.json({ error: signed.error?.message || 'Upload-Adresse fehlt.' }, { status: 400 });
      }
      return NextResponse.json({ signedUrl: signed.data.signedUrl });
    }

    // --- Tabellen ---
    const table = (await listTables()).find((t) => t.name === body.table);
    if (!table) {
      return NextResponse.json({ error: `Tabelle „${String(body.table)}“ gibt es nicht.` }, { status: 400 });
    }
    // Der Primaerschluessel kommt aus Supabase, nicht aus der hochgeladenen Datei
    const pk = table.primaryKey;

    if (body.action === 'existing') {
      const keys = Array.isArray(body.keys) ? body.keys.filter((k) => typeof k === 'string' || typeof k === 'number') : [];
      if (pk.length !== 1 || keys.length === 0 || keys.length > MAX_ROWS) {
        return NextResponse.json({ existing: null });
      }
      const { data, error } = await supabase.from(table.name).select(pk[0]).in(pk[0], keys);
      if (error) return NextResponse.json({ error: error.message }, { status: 400 });
      return NextResponse.json({ existing: ((data || []) as unknown as Row[]).map((row) => row[pk[0]]) });
    }

    if (body.action === 'write') {
      const rows = Array.isArray(body.rows) ? body.rows.filter(isRow) : [];
      if (rows.length === 0 || rows.length > MAX_ROWS) {
        return NextResponse.json({ error: 'Ungültige Zeilenzahl.' }, { status: 400 });
      }
      const options: { ignoreDuplicates: boolean; onConflict?: string } = { ignoreDuplicates: body.overwrite !== true };
      if (pk.length) options.onConflict = pk.join(',');

      // Scheitert der Block (etwa weil eine Zeile auf eine noch fehlende
      // verweist), einzeln versuchen und melden, was nicht ging — der Browser
      // schickt den Rest nach den anderen Tabellen noch einmal.
      const rejected: number[] = [];
      let lastError = '';
      const { error } = await supabase.from(table.name).upsert(rows, options);
      if (error) {
        for (let i = 0; i < rows.length; i++) {
          const single = await supabase.from(table.name).upsert([rows[i]], options);
          if (single.error) {
            rejected.push(i);
            lastError = single.error.message;
          }
        }
      }
      return NextResponse.json({ rejected, lastError });
    }

    return NextResponse.json({ error: 'Unbekannte Aktion.' }, { status: 400 });
  } catch (error) {
    console.error('Zurueckspielen fehlgeschlagen:', error instanceof Error ? error.message : error);
    return NextResponse.json({ error: 'Serverfehler beim Zurückspielen.' }, { status: 500 });
  }
}
