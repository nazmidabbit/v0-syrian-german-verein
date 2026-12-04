import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getSupabase } from '@/lib/supabase';
import { rateLimit } from '@/lib/rate-limit';
import { getClientIp, hashIp, verifyPassKey } from '@/lib/form-token';

export const dynamic = 'force-dynamic';

// Die eigene Anmeldung stornieren — mit dem Schluessel aus dem Link der
// Bestaetigungsmail. Wie bei der Absage durch den Verein wird nichts
// geloescht: die Anmeldung bleibt mit ihrer Nummer als "storniert" stehen
// und der Verein kann sie wieder aktivieren.

const bodySchema = z.object({ k: z.string().min(1).max(100) }).strict();
const idSchema = z.string().uuid();

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ip = hashIp(getClientIp(request));
    const limit = rateLimit(`storno:${ip}`, 10, 15 * 60_000);
    if (!limit.allowed) return NextResponse.json({ error: 'rateLimited' }, { status: 429 });

    const { id } = await params;
    const parsed = bodySchema.safeParse(await request.json().catch(() => null));
    if (!idSchema.safeParse(id).success || !parsed.success || !verifyPassKey(id, parsed.data.k)) {
      return NextResponse.json({ error: 'notFound' }, { status: 404 });
    }

    const supabase = getSupabase();
    const { data: submission } = await supabase
      .from('form_submissions')
      .select('id, form_id, data, status, email, checked_in_at')
      .eq('id', id)
      .maybeSingle();
    if (!submission) return NextResponse.json({ error: 'notFound' }, { status: 404 });

    if (submission.status === 'cancelled') return NextResponse.json({ ok: true, status: 'cancelled' });

    // Wer schon im Saal ist, storniert nicht mehr selbst
    if (submission.checked_in_at) return NextResponse.json({ error: 'checkedIn' }, { status: 409 });

    const { error } = await supabase.from('form_submissions').update({ status: 'cancelled' }).eq('id', id);
    if (error) {
      console.error('Selbst-Storno:', error.code);
      return NextResponse.json({ error: 'serverError' }, { status: 500 });
    }

    // Bestaetigung per Mail — ein Fehler dabei macht das Storno nicht rueckgaengig
    if (process.env.SMTP_HOST && submission.email) {
      try {
        const { data: form } = await supabase
          .from('forms')
          .select('title, title_ar')
          .eq('id', submission.form_id)
          .maybeSingle();
        const data = (submission.data || {}) as Record<string, unknown>;
        const firstName = typeof data.first_name === 'string' ? data.first_name : '';
        const { sendFormCancellation } = await import('@/lib/mailer');
        await sendFormCancellation(submission.email, firstName, form?.title || '', form?.title_ar || '');
      } catch (mailError) {
        console.error('Storno-Mail fehlgeschlagen:', mailError);
      }
    }

    return NextResponse.json({ ok: true, status: 'cancelled' });
  } catch {
    return NextResponse.json({ error: 'serverError' }, { status: 500 });
  }
}
