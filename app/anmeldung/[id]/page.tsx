import type { Metadata } from "next"
import { notFound } from "next/navigation"
import QRCode from "qrcode"
import { Header } from "@/components/header"
import { Footer } from "@/components/footer"
import { getSupabase } from "@/lib/supabase"
import { verifyPassKey } from "@/lib/form-token"
import { SITE_URL } from "@/lib/site"
import { personsField, personsOf } from "@/lib/forms"
import { RegistrationCancel } from "@/components/registration-cancel"
import { getEventWhere, whenLine } from "@/lib/form-venue"

// Einlass-Code einer Anmeldung im Browser — das Ziel des Links aus der
// Bestaetigungsmail. Ohne gueltigen Schluessel (?k=) gibt es die Seite nicht.
export const dynamic = "force-dynamic"

export const metadata: Metadata = {
  title: "Einlass-Code",
  robots: { index: false, follow: false },
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export default async function RegistrationPassPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ k?: string }>
}) {
  const { id } = await params
  const { k } = await searchParams
  if (!UUID.test(id) || typeof k !== "string" || !verifyPassKey(id, k)) notFound()

  const supabase = getSupabase()
  const { data: submission } = await supabase
    .from("form_submissions")
    .select("id, form_id, data, status, checked_in_at")
    .eq("id", id)
    .maybeSingle()
  if (!submission) notFound()

  const { data: form } = await supabase
    .from("forms")
    .select("title, title_ar")
    .eq("id", submission.form_id)
    .maybeSingle()

  const { data: fieldRows } = await supabase
    .from("form_fields")
    .select("field_key, field_type")
    .eq("form_id", submission.form_id)
  const fields = (fieldRows || []) as { field_key: string; field_type: string }[]

  // Wann und wo — steht unter dem QR-Code
  const where = await getEventWhere(submission.form_id)
  const when = whenLine(where)

  const data = (submission.data || {}) as Record<string, string | boolean>
  const text = (key: string) => (typeof data[key] === "string" ? (data[key] as string).trim() : "")
  // Sondereinladung des Vereins: eigene Nummer, eigene Farbe
  const invitation = text("einladung_nr")
  const invitationBis = invitation ? text("einladung_nr_bis") : ""
  // Sondereinladung fuer mehrere Personen: der ganze Block, "E-42–45"
  const nr = invitation ? `E-${invitation}${invitationBis ? `–${invitationBis}` : ""}` : text("teilnehmer_nr")
  const nrBis = invitation ? "" : text("teilnehmer_nr_bis")
  // Personenzahl: der reservierte Nummernblock, sonst die Angabe im Formular.
  // Gezeigt wird sie immer, wenn das Formular danach fragt — auch die "1".
  const persons = nrBis
    ? Number(nrBis) - Number(nr) + 1
    : invitationBis
      ? Number(invitationBis) - Number(invitation) + 1
      : personsOf(fields, data)
  const showPersons = persons > 1 || Boolean(personsField(fields))
  const name = [text("first_name"), text("last_name")].filter(Boolean).join(" ")
  const confirmed = submission.status === "confirmed" && Boolean(nr)

  const siteBase = (process.env.NEXT_PUBLIC_BASE_URL || SITE_URL).replace(/\/+$/, "")
  const qr = confirmed
    ? await QRCode.toDataURL(`${siteBase}/admin/einlass?c=${submission.id}`, {
        width: 560,
        margin: 2,
        errorCorrectionLevel: "M",
      })
    : ""

  return (
    <div className="min-h-screen flex flex-col">
      <Header />
      <main id="main" className="flex-1 pt-28 pb-16 px-6 bg-secondary">
        <div
          className={`max-w-md mx-auto rounded-2xl shadow-sm p-8 text-center ${
            invitation ? "bg-violet-50 border-4 border-violet-600" : "bg-background border border-border"
          }`}
        >
          {invitation && (
            <p className="inline-block bg-violet-600 text-white text-sm font-bold rounded-full px-4 py-1 mb-3">
              Sondereinladung · <span dir="rtl">دعوة خاصة</span>
            </p>
          )}
          <p className="text-sm font-medium text-primary">Einlass-Code</p>
          <p className="text-sm font-medium text-primary mb-4" dir="rtl">
            رمز الدخول
          </p>
          <h1 className="text-2xl font-bold text-foreground">{form?.title}</h1>
          {form?.title_ar && (
            <p className="text-xl font-bold text-foreground mt-1" dir="rtl">
              {form.title_ar}
            </p>
          )}
          {name && <p className="text-lg text-muted-foreground mt-3">{name}</p>}

          {confirmed ? (
            <>
              {/* Bei einer Sondereinladung steht die Nummer ueber dem Code */}
              {invitation && (
                <div className="mt-5">
                  <p className="text-xs tracking-widest text-violet-700">
                    EINLADUNGSNUMMER · <span dir="rtl">رقم الدعوة</span>
                  </p>
                  <p className="font-mono text-4xl font-bold tracking-wider mt-1 text-violet-700" dir="ltr">
                    {nr}
                  </p>
                </div>
              )}

              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={qr} alt="QR-Code" width={280} height={280} className="mx-auto my-6 rounded-lg" />

              {!invitation && (
                <>
                  <p className="text-xs tracking-widest text-muted-foreground">
                    {nrBis ? "REFERENZNUMMERN" : "REFERENZNUMMER"} ·{" "}
                    <span dir="rtl">{nrBis ? "الأرقام المرجعية" : "الرقم المرجعي"}</span>
                  </p>
                  <p className="font-mono text-3xl font-bold tracking-wider mt-1" dir="ltr">
                    {nrBis ? `${nr} – ${nrBis}` : nr}
                  </p>
                </>
              )}

              {showPersons && (
                <p className="mt-4 text-base text-foreground">
                  Angemeldete Personen: <strong>{persons}</strong>
                  <br />
                  <span dir="rtl">
                    عدد الأشخاص المسجّلين: <strong>{persons}</strong>
                  </span>
                </p>
              )}

              {(when || where.venue) && (
                <div className="mt-5 border-t border-border pt-4 text-foreground" dir="ltr">
                  {when && <p className="text-lg font-bold">{when}</p>}
                  {where.venue && <p className="text-base mt-0.5">{where.venue}</p>}
                </div>
              )}

              <p className="text-sm text-muted-foreground mt-6 leading-relaxed">
                Bitte zeigen Sie diesen Code am Eingang vor, auf dem Handy oder ausgedruckt.
              </p>
              <p className="text-sm text-muted-foreground mt-1 leading-relaxed" dir="rtl">
                يرجى إبراز هذا الرمز عند الدخول، من الهاتف أو مطبوعاً.
              </p>

              {submission.checked_in_at ? null : <RegistrationCancel id={submission.id} accessKey={k} persons={persons} />}
            </>
          ) : (
            <div className="mt-6 rounded-xl bg-orange-100 text-orange-800 px-4 py-3 text-sm leading-relaxed">
              <p>
                {submission.status === "cancelled"
                  ? "Diese Anmeldung wurde storniert."
                  : "Für diese Anmeldung gibt es noch keinen Einlass-Code (Warteliste)."}
              </p>
              <p dir="rtl" className="mt-1">
                {submission.status === "cancelled"
                  ? "تم إلغاء هذا التسجيل."
                  : "لا يوجد رمز دخول لهذا التسجيل بعد (قائمة الانتظار)."}
              </p>
            </div>
          )}
        </div>
      </main>
      <Footer />
    </div>
  )
}
