import nodemailer from 'nodemailer';
import QRCode from 'qrcode';

// Wie der Verein in jeder Mail auftritt — Absenderzeile wie Fusszeile.
// Einmal hier, damit der Name nicht wieder auseinanderlaeuft.
export const ABSENDER = 'Syrische Gemeinschaft im Saarland';

const transporter = nodemailer.createTransport({
  host: process.env.SMTP_HOST,
  port: Number(process.env.SMTP_PORT),
  auth: {
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS,
  },
});

export function getTransporter() {
  const port = Number(process.env.SMTP_PORT);
  return nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port,
    secure: port === 465,
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS,
    },
  });
}

// Nutzereingaben duerfen nie unescaped in HTML-Mails landen
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export async function sendVerificationEmail(email: string, token: string) {
  const verificationUrl = `${process.env.NEXT_PUBLIC_BASE_URL}/verify?token=${token}`;
  await transporter.sendMail({
    from: `"${ABSENDER}" <${process.env.SMTP_USER}>`,
    to: email,
    subject: 'Bitte bestätigen Sie Ihre E-Mail - SYGS',
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
        <h2 style="color: #333;">Willkommen beim Syrisch-Deutschen Verein!</h2>
        <p>Vielen Dank für Ihre Registrierung. Bitte bestätigen Sie Ihre E-Mail-Adresse, indem Sie auf den folgenden Link klicken:</p>
        <p style="margin: 30px 0;">
          <a href="${verificationUrl}" style="background-color: #2563eb; color: white; padding: 12px 24px; text-decoration: none; border-radius: 8px; font-weight: bold;">
            E-Mail bestätigen
          </a>
        </p>
        <p style="color: #666; font-size: 14px;">Nach der Bestätigung muss Ihr Konto noch vom Administrator freigegeben werden.</p>
        <hr style="border: none; border-top: 1px solid #eee; margin: 20px 0;" />
        <p style="color: #999; font-size: 12px;">Syrische Gemeinschaft im Saarland - sygs.de</p>
      </div>
    `,
  });
}

// Link zum Zuruecksetzen des Passworts ("Passwort vergessen"). Zweisprachig,
// weil an dieser Stelle nicht bekannt ist, welche Sprache die Person nutzt.
export async function sendPasswordResetEmail(email: string, token: string) {
  // Der Schluessel steht hinter dem #: so landet er nicht in Server-Protokollen
  const resetUrl = `${process.env.NEXT_PUBLIC_BASE_URL}/passwort-vergessen#token=${token}`;
  const button = (label: string) => `
        <p style="margin: 24px 0;">
          <a href="${resetUrl}" style="background-color: #166534; color: white; padding: 12px 24px; text-decoration: none; border-radius: 8px; font-weight: bold;">${label}</a>
        </p>`;
  await getTransporter().sendMail({
    from: `"${ABSENDER}" <${process.env.MAIL_FROM || process.env.SMTP_USER}>`,
    to: email,
    subject: 'Passwort zurücksetzen / إعادة تعيين كلمة المرور - SYGS',
    text:
      `Sie haben angefordert, Ihr Passwort bei sygs.de zurückzusetzen. Öffnen Sie diesen Link (30 Minuten gültig):\n${resetUrl}\n\n` +
      `Wenn Sie das nicht waren, können Sie diese E-Mail ignorieren — Ihr Passwort bleibt unverändert.\n\n` +
      `لقد طلبت إعادة تعيين كلمة المرور الخاصة بك في sygs.de. افتح الرابط أعلاه (صالح لمدة 30 دقيقة). إذا لم تطلب ذلك، يمكنك تجاهل هذه الرسالة.`,
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
        <div dir="ltr">
          <h2 style="color: #333;">Passwort zurücksetzen</h2>
          <p>Sie haben angefordert, Ihr Passwort bei sygs.de zurückzusetzen. Der Link ist 30 Minuten gültig und funktioniert nur einmal.</p>
          ${button('Neues Passwort festlegen')}
          <p style="color: #666; font-size: 14px;">Wenn Sie das nicht waren, können Sie diese E-Mail ignorieren — Ihr Passwort bleibt unverändert.</p>
        </div>
        <hr style="border: none; border-top: 1px solid #eee; margin: 20px 0;" />
        <div dir="rtl">
          <h2 style="color: #333;">إعادة تعيين كلمة المرور</h2>
          <p>لقد طلبت إعادة تعيين كلمة المرور الخاصة بك في sygs.de. الرابط صالح لمدة 30 دقيقة ويعمل مرة واحدة فقط.</p>
          ${button('تعيين كلمة مرور جديدة')}
          <p style="color: #666; font-size: 14px;">إذا لم تطلب ذلك، يمكنك تجاهل هذه الرسالة — ستبقى كلمة المرور كما هي.</p>
        </div>
        <hr style="border: none; border-top: 1px solid #eee; margin: 20px 0;" />
        <p style="color: #666; font-size: 13px;">Link: <a href="${resetUrl}" style="color: #166534; word-break: break-all;" dir="ltr">${resetUrl}</a></p>
        <p style="color: #999; font-size: 12px;">${ABSENDER} - sygs.de</p>
      </div>
    `,
  });
}

export interface MembershipMailData {
  firstName: string;
  lastName: string;
  birthDate: string;
  birthPlace: string;
  email: string;
  phone: string;
  profession: string;
  certificate: string;
  street: string;
  postalCode: string;
  city: string;
  office: string;
  photoUrl: string;
  message: string;
}

// Benachrichtigung an den Vorstand — bewusst reine Text-Mail,
// damit Nutzereingaben kein HTML/JS einschleusen koennen.
export async function sendMembershipAdminNotification(data: MembershipMailData) {
  const to = process.env.MAIL_TO || 'info@sygs.de';
  const from = process.env.MAIL_FROM || process.env.SMTP_USER;

  const lines = [
    `Neuer Mitgliedsantrag über das Online-Formular:`,
    ``,
    `Name: ${data.firstName} ${data.lastName}`,
    `Geburtsdatum: ${data.birthDate}`,
    `Geburtsort: ${data.birthPlace || '-'}`,
    `E-Mail: ${data.email}`,
    `Telefon: ${data.phone || '-'}`,
    `Beruf: ${data.profession || '-'}`,
    `Abschluss/Qualifikation: ${data.certificate || '-'}`,
    `Adresse: ${data.street}, ${data.postalCode} ${data.city}`,
    `Wunsch-Büro: ${data.office || '-'}`,
    `Foto: ${data.photoUrl || '-'}`,
    ``,
    `Nachricht:`,
    data.message || '-',
    ``,
    `Antrag im Admin-Bereich prüfen: ${process.env.NEXT_PUBLIC_BASE_URL || 'https://sygs.de'}/admin/mitgliedsantraege`,
  ];

  await getTransporter().sendMail({
    from: `"Mitgliedsantrag" <${from}>`,
    to,
    replyTo: data.email,
    subject: `Neuer Mitgliedsantrag: ${data.firstName} ${data.lastName}`,
    text: lines.join('\n'),
  });
}

// Mitgliedsnummer-Anzeigeformat, z.B. SYGS-0007
export function formatMemberNumber(num: number): string {
  return `SYGS-${String(num).padStart(4, '0')}`;
}

// Annahme-Bestaetigung an die Antragstellerin / den Antragsteller.
// Zweisprachig (DE + AR), da die Sprache des Antragstellers nicht gespeichert wird.
export async function sendMembershipApprovedEmail(email: string, firstName: string, memberNumber?: number | null) {
  const from = process.env.MAIL_FROM || process.env.SMTP_USER;
  const name = escapeHtml(firstName);
  const numberFormatted = memberNumber ? formatMemberNumber(memberNumber) : '';

  const numberBlockDe = numberFormatted
    ? `<p style="background: #f0f7ff; border: 1px solid #cde3ff; border-radius: 8px; padding: 12px 16px; font-size: 16px;">
         Ihre Mitgliedsnummer: <strong>${numberFormatted}</strong><br/>
         <span style="color: #666; font-size: 13px;">Bitte geben Sie diese Nummer bei Überweisungen und Anfragen an.</span>
       </p>`
    : '';
  const numberBlockAr = numberFormatted
    ? `<p style="background: #f0f7ff; border: 1px solid #cde3ff; border-radius: 8px; padding: 12px 16px; font-size: 16px;">
         رقم عضويتك: <strong dir="ltr">${numberFormatted}</strong><br/>
         <span style="color: #666; font-size: 13px;">يرجى ذكر هذا الرقم عند التحويلات البنكية وفي جميع المراسلات.</span>
       </p>`
    : '';

  await getTransporter().sendMail({
    from: `"${ABSENDER}" <${from}>`,
    to: email,
    subject: numberFormatted
      ? `Ihr Mitgliedsantrag wurde angenommen (${numberFormatted}) - SYGS`
      : 'Ihr Mitgliedsantrag wurde angenommen - SYGS',
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
        <div dir="ltr">
          <h2 style="color: #333;">Hallo ${name},</h2>
          <p style="line-height: 1.6;">gute Nachrichten: Der Vorstand hat Ihren Mitgliedsantrag angenommen — herzlich willkommen in der Syrischen Gemeinschaft im Saarland!</p>
          ${numberBlockDe}
          <p style="line-height: 1.6;">Wir melden uns in Kürze mit allen weiteren Informationen zu Mitgliedsbeitrag und kommenden Veranstaltungen.</p>
        </div>
        <hr style="border: none; border-top: 1px solid #eee; margin: 20px 0;" />
        <div dir="rtl">
          <h2 style="color: #333;">مرحباً ${name}،</h2>
          <p style="line-height: 1.6;">خبر سار: وافق مجلس الإدارة على طلب انتسابك — أهلاً وسهلاً بك في تجمع السوريين في زارلاند!</p>
          ${numberBlockAr}
          <p style="line-height: 1.6;">سنتواصل معك قريباً بكل المعلومات حول رسوم العضوية والفعاليات القادمة.</p>
        </div>
        <hr style="border: none; border-top: 1px solid #eee; margin: 20px 0;" />
        <p style="color: #999; font-size: 12px;">Syrische Gemeinschaft im Saarland - sygs.de</p>
      </div>
    `,
  });
}

// Eingangsbestaetigung fuer dynamische Formulare (Formular-Baukasten).
// Wird nur versendet, wenn das Formular ein E-Mail-Feld enthaelt.
export async function sendFormConfirmation(
  email: string,
  firstName: string,
  formTitle: string,
  locale: 'de' | 'ar',
  waitlisted = false,
  // Einlass-Ausweis: QR-Code als Bild und Referenznummer (= Teilnehmernummer)
  // nrBis: letzte Nummer, wenn mehrere Personen angemeldet sind.
  // pageUrl: Seite, die denselben Code im Browser zeigt.
  // invitation: Sondereinladung des Vereins — eigene Farbe, Einladungsnummer ueber dem Code
  pass?: { qrUrl: string; nr: string; nrBis?: string; persons?: number; pageUrl?: string; invitation?: boolean; when?: string; venue?: string },
) {
  const from = process.env.MAIL_FROM || process.env.SMTP_USER;
  const name = escapeHtml(firstName);
  const title = escapeHtml(formTitle);

  const isAr = locale === 'ar';
  if (pass && !waitlisted) {
    const nr = escapeHtml(pass.nrBis ? `${pass.nr} – ${pass.nrBis}` : pass.nr);
    const persons = pass.persons;
    const personsLine = persons
      ? isAr
        ? `عدد الأشخاص المسجّلين: <strong dir="ltr">${persons}</strong>`
        : `Angemeldete Personen: <strong>${persons}</strong>`
      : '';
    const groupHint =
      persons && persons > 1
        ? isAr
          ? 'هذا الرمز صالح لجميع الأشخاص المسجّلين معاً — يرجى الحضور معاً إلى المدخل.'
          : 'Dieser Code gilt für alle angemeldeten Personen gemeinsam — bitte kommen Sie zusammen zum Eingang.'
        : '';
    const pageUrl = pass.pageUrl ? escapeHtml(pass.pageUrl) : '';
    const pageButton = pageUrl
      ? `<p style="text-align: center; margin: 24px 0;">
            <a href="${pageUrl}" style="background: #166534; color: #fff; text-decoration: none; padding: 12px 24px; border-radius: 8px; font-weight: bold; display: inline-block;">${isAr ? 'عرض رمز الدخول' : 'Einlass-Code anzeigen'}</a>
          </p>
          <p style="color: #666; font-size: 13px; line-height: 1.6;">${isAr ? 'لا تستطيع الحضور؟ يمكنك إلغاء تسجيلك عبر الرابط نفسه.' : 'Sie können doch nicht kommen? Über denselben Link können Sie Ihre Anmeldung stornieren.'}</p>
          <p style="color: #666; font-size: 13px; line-height: 1.6;">${isAr ? 'إذا لم تظهر الصورة أعلاه، افتح الرابط التالي:' : 'Wird das Bild oben nicht angezeigt, öffnen Sie diesen Link:'}<br /><a href="${pageUrl}" style="color: #166534; word-break: break-all;" dir="ltr">${pageUrl}</a></p>`
      : '';
    const qr =await QRCode.toBuffer(pass.qrUrl, { width: 480, margin: 2, errorCorrectionLevel: 'M' });
    const hello = isAr ? (name ? `مرحباً ${name}،` : 'مرحباً،') : name ? `Hallo ${name},` : 'Guten Tag,';
    const text = isAr
      ? `شكراً لك — تم تأكيد تسجيلك في «${title}». يرجى إبراز رمز QR التالي عند الدخول، من الهاتف أو مطبوعاً.`
      : `vielen Dank — Ihre Anmeldung zu „${title}" ist bestätigt. Bitte zeigen Sie diesen QR-Code am Eingang vor, auf dem Handy oder ausgedruckt.`;
    // Wann und wo — unter dem QR-Code
    const whenText = pass.when ? escapeHtml(pass.when) : '';
    const venueText = pass.venue ? escapeHtml(pass.venue) : '';
    const whereBlock =
      whenText || venueText
        ? `<div style="margin: 16px 0 0; padding: 12px 8px 0; border-top: 1px solid #e5e5e5; color: #111; line-height: 1.6;">
              ${whenText ? `<p style="margin: 0; font-size: 17px; font-weight: bold;" dir="ltr">${whenText}</p>` : ''}
              ${venueText ? `<p style="margin: 2px 0 0; font-size: 15px;" dir="ltr">${venueText}</p>` : ''}
            </div>`
        : '';
    const inv = pass.invitation === true;
    // Sondereinladungen in Violett, damit sie sich von Anmeldungen abheben
    const accent = inv ? '#6d28d9' : '#166534';
    const numberBlock = (label: string) => `
            <p style="margin: 0 0 4px; color: #666; font-size: 12px; letter-spacing: 1px;">${label}</p>
            <p style="margin: 0; font-family: 'Courier New', monospace; font-size: 28px; font-weight: bold; letter-spacing: 2px; color: ${inv ? accent : '#111'};" dir="ltr">${nr}</p>`;
    const refLabel = inv
      ? isAr
        ? 'رقم الدعوة'
        : 'Einladungsnummer'
      : pass.nrBis
      ? isAr
        ? 'الأرقام المرجعية'
        : 'Referenznummern'
      : isAr
        ? 'الرقم المرجعي'
        : 'Referenznummer';
    const hint = isAr
      ? 'إذا تعذّر مسح الرمز، اذكر الرقم المرجعي عند الدخول.'
      : 'Falls der Code nicht gelesen werden kann, nennen Sie am Eingang Ihre Referenznummer.';

    await getTransporter().sendMail({
      from: `"${ABSENDER}" <${from}>`,
      to: email,
      subject: isAr ? `تأكيد التسجيل: ${formTitle} - SYGS` : `Ihre Anmeldung: ${formTitle} - SYGS`,
      attachments: [
        { filename: `anmeldung-${pass.nr}.png`, content: qr, contentType: 'image/png', cid: 'einlass-qr@sygs' },
      ],
      html: `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;" dir="${isAr ? 'rtl' : 'ltr'}">
          <h2 style="color: #333;">${hello}</h2>
          <p style="line-height: 1.6;">${text}</p>
          <div style="border: ${inv ? `3px solid ${accent}` : '1px solid #e5e5e5'}; border-radius: 16px; padding: 24px; margin: 24px 0; text-align: center;${inv ? ' background: #f5f3ff;' : ''}">
            ${inv ? `<p style="margin: 0 0 8px; display: inline-block; background: ${accent}; color: #fff; font-weight: bold; font-size: 13px; padding: 4px 14px; border-radius: 999px;">${isAr ? 'دعوة خاصة' : 'Sondereinladung'}</p>` : ''}
            <p style="margin: 0 0 16px; font-weight: bold; color: ${accent};">${title}</p>
            ${inv ? `<div style="margin: 0 0 16px;">${numberBlock(refLabel)}</div>` : ''}
            <img src="cid:einlass-qr@sygs" width="240" height="240" alt="QR" style="display: block; margin: 0 auto;" />
            ${inv ? '' : `<div style="margin: 16px 0 0;">${numberBlock(refLabel)}</div>`}
            ${personsLine ? `<p style="margin: 16px 0 0; font-size: 16px; color: #333;">${personsLine}</p>` : ''}
            ${whereBlock}
          </div>
          ${groupHint ? `<p style="line-height: 1.6;">${groupHint}</p>` : ''}
          <p style="color: #666; font-size: 14px; line-height: 1.6;">${hint}</p>
          ${pageButton}
          <hr style="border: none; border-top: 1px solid #eee; margin: 20px 0;" />
          <p style="color: #999; font-size: 12px;">Syrische Gemeinschaft im Saarland - sygs.de</p>
        </div>
      `,
    });
    return;
  }

  const subject = waitlisted
    ? isAr
      ? `قائمة الانتظار: ${formTitle} - SYGS`
      : `Warteliste: ${formTitle} - SYGS`
    : isAr
      ? `استلمنا بياناتك: ${formTitle} - SYGS`
      : `Wir haben Ihre Angaben erhalten: ${formTitle} - SYGS`;
  const heading = isAr ? (name ? `مرحباً ${name}،` : 'مرحباً،') : name ? `Hallo ${name},` : 'Guten Tag,';
  // Bei ausgebuchter Veranstaltung landet die Anmeldung auf der Warteliste —
  // das muss in der Bestaetigung unmissverstaendlich stehen.
  const body = waitlisted
    ? isAr
      ? `شكراً لك — لقد استلمنا تسجيلك في «${title}». العدد مكتمل حالياً، لذلك تم وضعك على قائمة الانتظار. سنتواصل معك فور توفر مكان.`
      : `vielen Dank — wir haben Ihre Anmeldung zu „${title}" erhalten. Die Veranstaltung ist derzeit ausgebucht, deshalb stehen Sie auf der Warteliste. Sobald ein Platz frei wird, melden wir uns bei Ihnen.`
    : isAr
      ? `شكراً لك — لقد استلمنا بياناتك عبر استمارة «${title}» بنجاح. سنتواصل معك إذا لزم الأمر.`
      : `vielen Dank — wir haben Ihre Angaben über das Formular „${title}" erhalten. Falls nötig, melden wir uns bei Ihnen.`;

  await getTransporter().sendMail({
    from: `"${ABSENDER}" <${from}>`,
    to: email,
    subject,
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;" dir="${isAr ? 'rtl' : 'ltr'}">
        <h2 style="color: #333;">${heading}</h2>
        <p style="line-height: 1.6;">${body}</p>
        <hr style="border: none; border-top: 1px solid #eee; margin: 20px 0;" />
        <p style="color: #999; font-size: 12px;">Syrische Gemeinschaft im Saarland - sygs.de</p>
      </div>
    `,
  });
}

// Bestaetigung, dass jemand die eigene Anmeldung storniert hat — zweisprachig,
// weil an dieser Stelle nicht mehr bekannt ist, in welcher Sprache angemeldet wurde
export async function sendFormCancellation(email: string, firstName: string, title: string, titleAr: string) {
  const from = process.env.MAIL_FROM || process.env.SMTP_USER;
  const name = escapeHtml(firstName);
  const de = escapeHtml(title);
  const ar = escapeHtml(titleAr || title);

  await getTransporter().sendMail({
    from: `"${ABSENDER}" <${from}>`,
    to: email,
    subject: `Anmeldung storniert: ${title} - SYGS`,
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
        <h2 style="color: #333;">${name ? `Hallo ${name},` : 'Guten Tag,'}</h2>
        <p style="line-height: 1.6;">Ihre Anmeldung zu „${de}" wurde storniert. Der Einlass-Code ist damit ungültig. Wenn das ein Versehen war, melden Sie sich bitte erneut an oder antworten Sie auf diese E-Mail.</p>
        <div dir="rtl">
          <h2 style="color: #333;">${name ? `مرحباً ${name}،` : 'مرحباً،'}</h2>
          <p style="line-height: 1.6;">تم إلغاء تسجيلك في «${ar}». رمز الدخول لم يعد صالحاً. إذا حدث ذلك عن طريق الخطأ، يرجى التسجيل من جديد أو الرد على هذه الرسالة.</p>
        </div>
        <hr style="border: none; border-top: 1px solid #eee; margin: 20px 0;" />
        <p style="color: #999; font-size: 12px;">Syrische Gemeinschaft im Saarland - sygs.de</p>
      </div>
    `,
  });
}

// Eingangsbestaetigung an die Antragstellerin / den Antragsteller
export async function sendMembershipConfirmation(email: string, firstName: string, locale: 'de' | 'ar') {
  const from = process.env.MAIL_FROM || process.env.SMTP_USER;
  const name = escapeHtml(firstName);

  const isAr = locale === 'ar';
  const subject = isAr
    ? 'استلمنا طلب انتسابك - SYGS'
    : 'Wir haben Ihren Mitgliedsantrag erhalten - SYGS';
  const heading = isAr ? `مرحباً ${name}،` : `Hallo ${name},`;
  const body = isAr
    ? 'شكراً لاهتمامك بالانضمام إلى تجمع السوريين في زارلاند. لقد استلمنا طلب انتسابك وسيقوم مجلس الإدارة بمراجعته. سنتواصل معك قريباً عبر البريد الإلكتروني.'
    : 'vielen Dank für Ihr Interesse an einer Mitgliedschaft in der Syrischen Gemeinschaft im Saarland. Wir haben Ihren Antrag erhalten — der Vorstand wird ihn prüfen und sich in Kürze per E-Mail bei Ihnen melden.';
  const note = isAr
    ? 'ملاحظة: الجمعية في طور التأسيس، وسيتم تفعيل العضوية الرسمية بعد التسجيل في سجل الجمعيات.'
    : 'Hinweis: Unser Verein befindet sich in der Gründungsphase. Die offizielle Mitgliedschaft wird nach Eintragung ins Vereinsregister wirksam.';

  await getTransporter().sendMail({
    from: `"${ABSENDER}" <${from}>`,
    to: email,
    subject,
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;" dir="${isAr ? 'rtl' : 'ltr'}">
        <h2 style="color: #333;">${heading}</h2>
        <p style="line-height: 1.6;">${body}</p>
        <p style="color: #666; font-size: 14px; line-height: 1.6;">${note}</p>
        <hr style="border: none; border-top: 1px solid #eee; margin: 20px 0;" />
        <p style="color: #999; font-size: 12px;">Syrische Gemeinschaft im Saarland - sygs.de</p>
      </div>
    `,
  });
}

export interface TaskMailData {
  title: string;
  description: string;
  dueAt: string;
  assigneeName: string;
}

// Frist in beiden Sprachen einheitlich als deutsche Schreibweise (Europe/Berlin),
// damit Datum und Uhrzeit in der Mail nicht auseinanderlaufen.
function formatTaskDue(dueAt: string): string {
  return new Date(dueAt).toLocaleString('de-DE', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Europe/Berlin',
  });
}

// Aufgaben-Mails sind zweisprachig (DE + AR), da die Sprache der
// Empfaengerin / des Empfaengers nicht gespeichert wird.
function taskMailHtml(data: TaskMailData, headingDe: string, headingAr: string, introDe: string, introAr: string) {
  const title = escapeHtml(data.title);
  const name = escapeHtml(data.assigneeName);
  const due = escapeHtml(formatTaskDue(data.dueAt));
  const description = data.description ? escapeHtml(data.description).replace(/\n/g, '<br/>') : '';
  const tasksUrl = `${process.env.NEXT_PUBLIC_BASE_URL || 'https://sygs.de'}/aufgaben`;

  const descriptionBlock = description
    ? `<p style="line-height: 1.6; color: #555;">${description}</p>`
    : '';

  return `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
        <div dir="ltr">
          <h2 style="color: #333;">${headingDe} ${name},</h2>
          <p style="line-height: 1.6;">${introDe}</p>
          <p style="background: #f0f7ff; border: 1px solid #cde3ff; border-radius: 8px; padding: 12px 16px; font-size: 16px;">
            <strong>${title}</strong><br/>
            <span style="color: #666; font-size: 14px;">Frist: ${due} Uhr</span>
          </p>
          ${descriptionBlock}
          <p style="margin: 24px 0;">
            <a href="${tasksUrl}" style="background-color: #2563eb; color: white; padding: 12px 24px; text-decoration: none; border-radius: 8px; font-weight: bold;">
              Aufgabe öffnen
            </a>
          </p>
        </div>
        <hr style="border: none; border-top: 1px solid #eee; margin: 20px 0;" />
        <div dir="rtl">
          <h2 style="color: #333;">${headingAr} ${name}،</h2>
          <p style="line-height: 1.6;">${introAr}</p>
          <p style="background: #f0f7ff; border: 1px solid #cde3ff; border-radius: 8px; padding: 12px 16px; font-size: 16px;">
            <strong>${title}</strong><br/>
            <span style="color: #666; font-size: 14px;">الموعد النهائي: <span dir="ltr">${due}</span></span>
          </p>
          <p style="margin: 24px 0;" dir="ltr">
            <a href="${tasksUrl}" style="background-color: #2563eb; color: white; padding: 12px 24px; text-decoration: none; border-radius: 8px; font-weight: bold;">
              فتح المهمة
            </a>
          </p>
        </div>
        <hr style="border: none; border-top: 1px solid #eee; margin: 20px 0;" />
        <p style="color: #999; font-size: 12px;">Syrische Gemeinschaft im Saarland - sygs.de</p>
      </div>
  `;
}

// Benachrichtigung, wenn jemand anderes eine Aufgabe zuweist
export async function sendTaskAssignedEmail(email: string, data: TaskMailData) {
  const from = process.env.MAIL_FROM || process.env.SMTP_USER;

  await getTransporter().sendMail({
    from: `"${ABSENDER}" <${from}>`,
    to: email,
    subject: `Neue Aufgabe: ${data.title} - SYGS`,
    html: taskMailHtml(
      data,
      'Hallo',
      'مرحباً',
      'Ihnen wurde eine neue Aufgabe zugewiesen:',
      'تم إسناد مهمة جديدة إليك:',
    ),
  });
}

// Vorab-Erinnerung vor Ablauf der Frist
export async function sendTaskDueSoonEmail(email: string, data: TaskMailData) {
  const from = process.env.MAIL_FROM || process.env.SMTP_USER;

  await getTransporter().sendMail({
    from: `"${ABSENDER}" <${from}>`,
    to: email,
    subject: `Erinnerung: ${data.title} - Frist läuft ab`,
    html: taskMailHtml(
      data,
      'Hallo',
      'مرحباً',
      'eine kleine Erinnerung: Die Frist für diese Aufgabe läuft bald ab.',
      'تذكير: الموعد النهائي لهذه المهمة يقترب.',
    ),
  });
}

// Erinnerung an eine bereits ueberfaellige Aufgabe.
// cc geht optional an die erstellende Person (Eskalation).
export async function sendTaskOverdueEmail(email: string, data: TaskMailData, cc?: string) {
  const from = process.env.MAIL_FROM || process.env.SMTP_USER;

  await getTransporter().sendMail({
    from: `"${ABSENDER}" <${from}>`,
    to: email,
    cc: cc || undefined,
    subject: `Überfällig: ${data.title} - SYGS`,
    html: taskMailHtml(
      data,
      'Hallo',
      'مرحباً',
      'diese Aufgabe ist noch offen und die Frist ist bereits verstrichen. Bitte erledigen Sie sie oder passen Sie die Frist an.',
      'هذه المهمة ما زالت مفتوحة وقد تجاوزت الموعد النهائي. يرجى إنجازها أو تعديل الموعد.',
    ),
  });
}

export interface ContactMailData {
  firstName: string;
  lastName: string;
  email: string;
  subject: string;
  message: string;
}

// Kontaktanfrage an den Verein — reine Text-Mail, damit Nutzereingaben
// kein HTML einschleusen koennen. Antworten geht direkt an die absendende
// Person (replyTo).
export async function sendContactAdminNotification(data: ContactMailData) {
  const to = process.env.MAIL_TO || 'info@sygs.de';
  const from = process.env.MAIL_FROM || process.env.SMTP_USER;

  const lines = [
    `Neue Nachricht über das Kontaktformular:`,
    ``,
    `Name: ${data.firstName} ${data.lastName}`,
    `E-Mail: ${data.email}`,
    `Betreff: ${data.subject}`,
    ``,
    `Nachricht:`,
    data.message,
    ``,
    `— Eine Antwort auf diese Mail geht direkt an die absendende Person.`,
  ];

  await getTransporter().sendMail({
    from: `"Kontaktformular" <${from}>`,
    to,
    replyTo: { name: `${data.firstName} ${data.lastName}`, address: data.email },
    subject: `Kontaktanfrage: ${data.subject}`,
    text: lines.join('\n'),
  });
}

// Eingangsbestaetigung an die absendende Person. Enthaelt bewusst nur den
// Betreff, nicht die Nachricht — sonst liesse sich das Formular als
// Spam-Weiterleiter missbrauchen.
export async function sendContactConfirmation(
  email: string,
  firstName: string,
  subject: string,
  locale: 'de' | 'ar',
) {
  const from = process.env.MAIL_FROM || process.env.SMTP_USER;
  const name = escapeHtml(firstName);
  const topic = escapeHtml(subject);
  const isAr = locale === 'ar';

  const mailSubject = isAr ? 'استلمنا رسالتك - SYGS' : 'Wir haben Ihre Nachricht erhalten - SYGS';
  const heading = isAr ? `مرحباً ${name}،` : `Hallo ${name},`;
  const body = isAr
    ? `شكراً لتواصلك معنا. لقد استلمنا رسالتك بعنوان «${topic}» وسنرد عليك في أقرب وقت ممكن.`
    : `vielen Dank für Ihre Nachricht zum Betreff „${topic}". Wir haben sie erhalten und melden uns so bald wie möglich bei Ihnen.`;
  const note = isAr
    ? 'هذه رسالة تلقائية، لا داعي للرد عليها.'
    : 'Dies ist eine automatische Eingangsbestätigung — Sie müssen darauf nicht antworten.';

  await getTransporter().sendMail({
    from: `"${ABSENDER}" <${from}>`,
    to: email,
    subject: mailSubject,
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;" dir="${isAr ? 'rtl' : 'ltr'}">
        <h2 style="color: #333;">${heading}</h2>
        <p style="line-height: 1.6;">${body}</p>
        <p style="color: #666; font-size: 14px; line-height: 1.6;">${note}</p>
        <hr style="border: none; border-top: 1px solid #eee; margin: 20px 0;" />
        <p style="color: #999; font-size: 12px;">Syrische Gemeinschaft im Saarland - sygs.de</p>
      </div>
    `,
  });
}
