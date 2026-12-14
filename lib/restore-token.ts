import crypto from 'crypto';

// Kurzlebige Freigabe fuer das Zurueckspielen einer Sicherung im Admin-Bereich.
// Das Passwort wird einmal geprueft; die vielen Einzelschritte danach (Tabelle
// fuer Tabelle, Datei fuer Datei) weisen sich mit dieser Freigabe aus.
// Eigener Schluessel (":restore"), an die Person gebunden, 20 Minuten gueltig.
// Nur serverseitig verwenden (node:crypto).

const SECRET = process.env.JWT_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const MINUTES = 20;

function sign(userId: string, expires: string): string {
  return crypto.createHmac('sha256', `${SECRET}:restore`).update(`${userId}.${expires}`).digest('hex');
}

export function issueRestoreToken(userId: string): string {
  const expires = (Date.now() + MINUTES * 60_000).toString();
  return `${expires}.${sign(userId, expires)}`;
}

export function verifyRestoreToken(token: string, userId: string): boolean {
  const [expires, signature, ...rest] = token.split('.');
  if (!SECRET || rest.length || !/^\d{10,16}$/.test(expires || '') || !/^[0-9a-f]{64}$/.test(signature || '')) {
    return false;
  }
  if (Number(expires) < Date.now()) return false;
  const expected = Buffer.from(sign(userId, expires), 'hex');
  const given = Buffer.from(signature, 'hex');
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}
