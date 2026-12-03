import type { Metadata } from "next"
import { notFound } from "next/navigation"
import QRCode from "qrcode"
import { Header } from "@/components/header"
import { Footer } from "@/components/footer"
import { getSupabase } from "@/lib/supabase"
import { verifyPassKey } from "@/lib/form-token"
import { SITE_URL } from "@/lib/site"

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
    .select("id, form_id, data, status")
    .eq("id", id)
    .maybeSingle()
  if (!submission) notFound()

  const { data: form } = await supabase
    .from("forms")
    .select("title, title_ar")
    .eq("id", submission.form_id)
    .maybeSingle()

  const data = (submission.data || {}) as Record<string, string | boolean>
  const text = (key: string) => (typeof data[key] === "string" ? (data[key] as string).trim() : "")
  const nr = text("teilnehmer_nr")
  const nrBis = text("teilnehmer_nr_bis")
  const persons = nrBis ? Number(nrBis) - Number(nr) + 1 : 1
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
        <div className="max-w-md mx-auto bg-background rounded-2xl border border-border shadow-sm p-8 text-center">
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
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={qr} alt="QR-Code" width={280} height={280} className="mx-auto my-6 rounded-lg" />

              <p className="text-xs tracking-widest text-muted-foreground">
                {nrBis ? "REFERENZNUMMERN" : "REFERENZNUMMER"} ·{" "}
                <span dir="rtl">{nrBis ? "الأرقام المرجعية" : "الرقم المرجعي"}</span>
              </p>
              <p className="font-mono text-3xl font-bold tracking-wider mt-1" dir="ltr">
                {nrBis ? `${nr} – ${nrBis}` : nr}
              </p>

              {persons > 1 && (
                <p className="mt-4 text-base text-foreground">
                  Angemeldete Personen: <strong>{persons}</strong>
                  <br />
                  <span dir="rtl">
                    عدد الأشخاص المسجّلين: <strong>{persons}</strong>
                  </span>
                </p>
              )}

              <p className="text-sm text-muted-foreground mt-6 leading-relaxed">
                Bitte zeigen Sie diesen Code am Eingang vor, auf dem Handy oder ausgedruckt.
              </p>
              <p className="text-sm text-muted-foreground mt-1 leading-relaxed" dir="rtl">
                يرجى إبراز هذا الرمز عند الدخول، من الهاتف أو مطبوعاً.
              </p>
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
