import { NextResponse, after } from 'next/server';
import { getSupabase } from '@/lib/supabase';
import { rateLimit } from '@/lib/rate-limit';
import { hashIp, getClientIp } from '@/lib/form-token';
import { issueResetToken } from '@/lib/password-reset';
import { sendPasswordResetEmail } from '@/lib/mailer';

// "Passwort vergessen": schickt einen Link zum Zuruecksetzen an die Adresse,
// falls es dazu ein Konto gibt.
//
// Die Antwort ist immer dieselbe — so laesst sich nicht herausfinden, welche
// Adressen ein Konto haben. Die Mail geht erst nach der Antwort raus, damit
// auch die Antwortzeit nichts verraet.
export const dynamic = 'force-dynamic';

const SAME_ANSWER = {
  message: 'Falls es zu dieser Adresse ein Konto gibt, haben wir einen Link zum Zurücksetzen geschickt.',
};

export async function POST(request: Request) {
  try {
    let body: { email?: unknown };
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: 'Ungültige Anfrage.' }, { status: 400 });
    }
    const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
    if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return NextResponse.json({ error: 'Bitte geben Sie eine gültige E-Mail-Adresse ein.' }, { status: 400 });
    }

    // Die Route verschickt Mails — ohne Bremse liesse sich damit ein Postfach zumuellen
    const ip = hashIp(getClientIp(request));
    const perIp = rateLimit(`forgot:${ip}`, 5, 60 * 60_000);
    const global = rateLimit('forgot:global', 60, 60 * 60_000);
    if (!perIp.allowed || !global.allowed) {
      return NextResponse.json(
        { error: 'Zu viele Anfragen. Bitte versuchen Sie es später erneut.' },
        { status: 429 },
      );
    }
    // Je Adresse hoechstens 3 Mails pro Stunde; darueber still nichts senden
    const perEmail = rateLimit(`forgot:mail:${email}`, 3, 60 * 60_000);

    if (perEmail.allowed && process.env.SMTP_HOST) {
      after(async () => {
        try {
          const { data: user } = await getSupabase()
            .from('users')
            .select('id, password')
            .eq('email', email)
            .maybeSingle();
          if (!user) return;
          await sendPasswordResetEmail(email, issueResetToken(user.id, user.password));
        } catch (mailError) {
          console.error('Passwort-Link senden fehlgeschlagen:', mailError instanceof Error ? mailError.message : mailError);
        }
      });
    }

    return NextResponse.json(SAME_ANSWER);
  } catch {
    return NextResponse.json({ error: 'Serverfehler.' }, { status: 500 });
  }
}
