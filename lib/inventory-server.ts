import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getAuthUser, hasPermission } from '@/lib/auth';

// Gemeinsame Helfer der Lager-API (app/api/admin/lager/*).

export const uuidSchema = z.string().uuid();

// Mengen: positiv, hoechstens zwei Nachkommastellen (wie NUMERIC(12,2) in der Datenbank)
export const quantitySchema = z
  .number()
  .positive()
  .max(9_999_999)
  .refine((value) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-6);

// Angemeldeter Benutzer mit der Berechtigung "lager" - sonst null
export async function getLagerUser() {
  const user = await getAuthUser();
  if (!user || !hasPermission(user, 'lager')) return null;
  return user;
}

export function forbidden() {
  return NextResponse.json({ error: 'Nicht autorisiert.' }, { status: 403 });
}

interface DbError {
  code?: string;
  message?: string;
}

// Tabelle oder Funktion fehlt: die Migration wurde noch nicht eingespielt
function isMissingSchema(error: DbError): boolean {
  return ['42P01', '42883', 'PGRST202', 'PGRST205'].includes(error.code || '');
}

// Einheitliche Fehlerantwort. `messages` ordnet Postgres-Fehlercodes
// (z. B. 23505 = doppelt, 23503 = wird noch verwendet) lesbare Texte zu.
export function dbErrorResponse(context: string, error: DbError, messages: Record<string, string> = {}) {
  if (isMissingSchema(error)) {
    return NextResponse.json(
      { error: 'Die Lager-Tabellen fehlen noch. Bitte supabase-migrations/inventory.sql im Supabase Dashboard ausführen.' },
      { status: 503 },
    );
  }
  const known = messages[error.code || ''];
  if (known) return NextResponse.json({ error: known }, { status: 409 });

  console.error(`Lager (${context}):`, error.code, error.message);
  return NextResponse.json({ error: 'Datenbankfehler.' }, { status: 500 });
}

export function toNumber(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}
