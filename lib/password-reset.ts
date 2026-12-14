import crypto from 'crypto';

// Link zum Zuruecksetzen des Passworts ("Passwort vergessen").
//
// Der Link traegt kein in der Datenbank gespeichertes Geheimnis, sondern eine
// Signatur ueber Benutzer, Ablaufzeit und den aktuellen Passwort-Hash:
// - Sobald das Passwort geaendert ist, passt die Signatur nicht mehr — jeder
//   Link funktioniert also genau einmal.
// - Eigener Schluessel (":pwreset"), damit ein solcher Link nie als
//   Anmelde-Token durchgeht und umgekehrt.
// Nur serverseitig verwenden (node:crypto).

const SECRET = process.env.JWT_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY || '';

export const RESET_LINK_MINUTES = 30;

function sign(userId: string, expires: string, passwordHash: string): string {
  return crypto
    .createHmac('sha256', `${SECRET}:pwreset`)
    .update(`${userId}.${expires}.${passwordHash}`)
    .digest('hex');
}

export function issueResetToken(userId: string, passwordHash: string): string {
  const expires = (Date.now() + RESET_LINK_MINUTES * 60_000).toString();
  return `${userId}.${expires}.${sign(userId, expires, passwordHash)}`;
}

// Zerlegt den Link-Teil, ohne ihn schon zu pruefen — die Pruefung braucht den
// Passwort-Hash des Benutzers und folgt in verifyResetToken.
export function parseResetToken(token: string): { userId: string; expires: string; signature: string } | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [userId, expires, signature] = parts;
  if (!/^[0-9a-f-]{36}$/i.test(userId) || !/^\d{10,16}$/.test(expires) || !/^[0-9a-f]{64}$/.test(signature)) {
    return null;
  }
  return { userId, expires, signature };
}

export function verifyResetToken(
  parsed: { userId: string; expires: string; signature: string },
  passwordHash: string,
): boolean {
  if (!SECRET || Number(parsed.expires) < Date.now()) return false;
  const expected = Buffer.from(sign(parsed.userId, parsed.expires, passwordHash), 'hex');
  const given = Buffer.from(parsed.signature, 'hex');
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}
