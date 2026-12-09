"use client"

import React, { useCallback, useEffect, useState, use } from "react"
import Link from "next/link"
import Image from "next/image"
import { Header } from "@/components/header"
import { Footer } from "@/components/footer"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Label } from "@/components/ui/label"
import { AlarmClock, CheckCircle2, FileQuestion, ImagePlus, Loader2, Send, Users, X } from "lucide-react"
import { useLanguage } from "@/components/language-provider"
import { MAX_PERSONS, MULTI_SEPARATOR, type FormFieldDef } from "@/lib/forms"

interface PublicForm {
  id: string
  title: string
  title_ar: string
  description: string
  description_ar: string
  slug: string
}

interface RegistrationInfo {
  closesAt: string | null
  maxParticipants: number | null
  waitlistEnabled: boolean
  closed: boolean
  isFull: boolean
  remaining: number | null
}

// Fotos werden vor dem Absenden im Browser verkleinert, damit die Data-URL
// klein bleibt und das Body-Limit der API nicht reisst (wie im Mitgliedsantrag).
const MAX_PHOTO_EDGE = 1024
const MAX_PHOTO_FILE_BYTES = 10 * 1024 * 1024

const readAndCompressImage = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    // window.Image, weil "Image" hier die Komponente aus next/image ist
    const img = new window.Image()
    img.onload = () => {
      URL.revokeObjectURL(url)
      const scale = Math.min(1, MAX_PHOTO_EDGE / Math.max(img.width, img.height))
      const canvas = document.createElement("canvas")
      canvas.width = Math.max(1, Math.round(img.width * scale))
      canvas.height = Math.max(1, Math.round(img.height * scale))
      const ctx = canvas.getContext("2d")
      if (!ctx) {
        reject(new Error("canvas"))
        return
      }
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
      resolve(canvas.toDataURL("image/jpeg", 0.85))
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error("image"))
    }
    img.src = url
  })

const SELECT_CLASSES =
  "border-input dark:bg-input/30 h-9 w-full rounded-md border bg-transparent px-3 py-1 text-base shadow-xs transition-[color,box-shadow] outline-none focus-visible:border-ring focus-visible:ring-ring/50 focus-visible:ring-[3px] md:text-sm"

export default function PublicFormPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = use(params)
  const { t, locale } = useLanguage()
  const td = t.dynamicForm

  const [form, setForm] = useState<PublicForm | null>(null)
  const [fields, setFields] = useState<FormFieldDef[]>([])
  const [formToken, setFormToken] = useState("")
  const [loading, setLoading] = useState(true)
  const [notFound, setNotFound] = useState(false)
  // Anmeldung vom Verein geschlossen: alle Plaetze sind reserviert
  const [bookedOut, setBookedOut] = useState(false)
  const [values, setValues] = useState<Record<string, string | boolean>>({})
  const [fieldErrors, setFieldErrors] = useState<Record<string, boolean>>({})
  // Honeypot ausserhalb der eigentlichen Formulardaten
  const [honeypot, setHoneypot] = useState("")
  // DSGVO: Einwilligung ist bei jedem Formular fest eingebaut
  const [privacyConsent, setPrivacyConsent] = useState(false)
  const [consentError, setConsentError] = useState(false)
  const [status, setStatus] = useState<"idle" | "sending" | "sent">("idle")
  const [serverError, setServerError] = useState("")
  const [registration, setRegistration] = useState<RegistrationInfo | null>(null)
  // Ergebnis der Anmeldung: bestaetigt oder Warteliste
  const [resultStatus, setResultStatus] = useState<"confirmed" | "waitlist">("confirmed")
  const [photoError, setPhotoError] = useState<Record<string, boolean>>({})
  // Was die Erfolgsseite zeigt: Nummer(n), Personenzahl, ob eine Mail rausging
  const [receipt, setReceipt] = useState<{ nr?: string; nrBis?: string; persons?: number; mailed?: boolean }>({})

  const loadForm = useCallback(async () => {
    try {
      const res = await fetch(`/api/forms/${slug}`)
      if (res.ok) {
        const data = await res.json()
        setForm(data.form)
        setFields(data.fields || [])
        setFormToken(data.token || "")
        setRegistration(data.registration || null)
        const initial: Record<string, string | boolean> = {}
        for (const field of data.fields || []) {
          initial[field.field_key] =
            field.field_type === "checkbox" ? false : field.field_type === "persons" ? "1" : ""
        }
        setValues(initial)
      } else {
        const data = await res.json().catch(() => ({}))
        if (data.error === "bookedOut") setBookedOut(true)
        setNotFound(true)
      }
    } catch {
      setNotFound(true)
    } finally {
      setLoading(false)
    }
  }, [slug])

  useEffect(() => {
    loadForm()
  }, [loadForm])

  const label = (field: FormFieldDef) => (locale === "ar" && field.label_ar ? field.label_ar : field.label)

  const setValue = (key: string, value: string | boolean) => {
    setValues((prev) => ({ ...prev, [key]: value }))
    setFieldErrors((prev) => ({ ...prev, [key]: false }))
  }

  const onPhotoChange = async (key: string, input: HTMLInputElement) => {
    const file = input.files?.[0]
    input.value = ""
    setPhotoError((prev) => ({ ...prev, [key]: false }))
    if (!file) return
    if (!file.type.startsWith("image/") || file.size > MAX_PHOTO_FILE_BYTES) {
      setPhotoError((prev) => ({ ...prev, [key]: true }))
      return
    }
    try {
      setValue(key, await readAndCompressImage(file))
    } catch {
      setPhotoError((prev) => ({ ...prev, [key]: true }))
    }
  }

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setServerError("")

    // Client-Validierung: Pflichtfelder
    const errors: Record<string, boolean> = {}
    for (const field of fields) {
      const value = values[field.field_key]
      if (field.required && (field.field_type === "checkbox" ? value !== true : !String(value ?? "").trim())) {
        errors[field.field_key] = true
      }
    }
    const missingConsent = !privacyConsent
    setConsentError(missingConsent)
    if (Object.keys(errors).length > 0 || missingConsent) {
      setFieldErrors(errors)
      return
    }

    setStatus("sending")
    try {
      const res = await fetch(`/api/forms/${slug}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ formToken, company: honeypot, locale, privacyConsent, data: values }),
      })

      if (res.ok) {
        const okData = await res.json().catch(() => ({}))
        setResultStatus(okData.status === "waitlist" ? "waitlist" : "confirmed")
        setReceipt({ nr: okData.nr, nrBis: okData.nrBis, persons: okData.persons, mailed: okData.mailed === true })
        setStatus("sent")
        return
      }

      const data = await res.json().catch(() => ({}))
      if (res.status === 429) {
        setServerError(td.errorRateLimited)
      } else if (data.error === "closed") {
        setServerError(td.errorClosed)
        await loadForm()
      } else if (data.error === "full") {
        setServerError(td.errorFull)
        await loadForm()
      } else if (data.error === "tooMany") {
        setServerError(td.errorTooMany.replace("{n}", String(data.left ?? 0)))
        await loadForm()
      } else if (data.error === "duplicate") {
        setServerError(td.errorDuplicate)
      } else if (data.error === "invalidToken") {
        await loadForm()
        setServerError(td.errorToken)
      } else if (data.error === "validation") {
        setServerError(td.errorValidation)
      } else {
        setServerError(td.errorGeneric)
      }
      setStatus("idle")
    } catch {
      setServerError(td.errorGeneric)
      setStatus("idle")
    }
  }

  const renderField = (field: FormFieldDef) => {
    const key = field.field_key
    const value = values[key]

    if (field.field_type === "checkbox") {
      return (
        <label className="flex items-start gap-3 cursor-pointer">
          <input
            type="checkbox"
            className="mt-1 h-4 w-4 accent-primary"
            checked={value === true}
            onChange={(e) => setValue(key, e.target.checked)}
          />
          <span className="text-sm text-foreground leading-relaxed">
            {label(field)}
            {field.required ? " *" : ""}
          </span>
        </label>
      )
    }

    if (field.field_type === "multiselect") {
      const chosen = String(value ?? "").split(MULTI_SEPARATOR).filter(Boolean)
      const toggle = (option: string, on: boolean) => {
        const next = field.options.filter((o) => (o === option ? on : chosen.includes(o)))
        setValue(key, next.join(MULTI_SEPARATOR))
      }
      return (
        <fieldset>
          <legend className="text-sm font-medium leading-none mb-1">
            {label(field)}
            {field.required ? " *" : ""}
          </legend>
          <p className="text-xs text-muted-foreground mb-2">{td.multiHint}</p>
          <div className="flex flex-col gap-2">
            {field.options.map((option, index) => (
              <label key={option} className="flex items-start gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  className="mt-1 h-4 w-4 accent-primary"
                  checked={chosen.includes(option)}
                  onChange={(e) => toggle(option, e.target.checked)}
                />
                <span className="text-sm text-foreground leading-relaxed">
                  {locale === "ar" && field.options_ar[index] ? field.options_ar[index] : option}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      )
    }

    if (field.field_type === "persons") {
      // Nie mehr anbieten, als noch Plaetze frei sind — ausser es gibt eine Warteliste
      const left = registration?.remaining
      const max =
        typeof left === "number" && left > 0 && !registration?.waitlistEnabled
          ? Math.min(MAX_PERSONS, left)
          : MAX_PERSONS
      return (
        <div>
          <Label htmlFor={`field-${key}`}>
            {label(field)}
            {field.required ? " *" : ""}
          </Label>
          <select
            id={`field-${key}`}
            className={SELECT_CLASSES}
            value={String(value || "1")}
            onChange={(e) => setValue(key, e.target.value)}
          >
            {Array.from({ length: max }, (_, i) => String(i + 1)).map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
          <p className="text-xs text-muted-foreground mt-1">{td.personsHint}</p>
        </div>
      )
    }

    if (field.field_type === "photo") {
      const dataUrl = String(value ?? "")
      return (
        <div>
          <Label htmlFor={`field-${key}`}>
            {label(field)}
            {field.required ? " *" : ""}
          </Label>
          {dataUrl ? (
            <div className="flex items-center gap-3 mt-1">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={dataUrl} alt="" className="h-20 w-20 rounded-lg object-cover border border-border" />
              <Button type="button" variant="outline" size="sm" onClick={() => setValue(key, "")} className="gap-1">
                <X className="h-4 w-4" />
                {td.photoRemove}
              </Button>
            </div>
          ) : (
            <>
              <Input
                id={`field-${key}`}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={(e) => onPhotoChange(key, e.target)}
              />
              <p className="text-xs text-muted-foreground mt-1 flex items-center gap-1">
                <ImagePlus className="h-3.5 w-3.5" />
                {td.photoHint}
              </p>
            </>
          )}
          {photoError[key] && <p className="text-destructive text-sm mt-1">{td.errorPhoto}</p>}
        </div>
      )
    }

    return (
      <div>
        <Label htmlFor={`field-${key}`}>
          {label(field)}
          {field.required ? " *" : ""}
        </Label>
        {field.field_type === "textarea" ? (
          <Textarea
            id={`field-${key}`}
            rows={4}
            maxLength={2000}
            value={String(value ?? "")}
            onChange={(e) => setValue(key, e.target.value)}
          />
        ) : field.field_type === "select" ? (
          <select
            id={`field-${key}`}
            className={SELECT_CLASSES}
            value={String(value ?? "")}
            onChange={(e) => setValue(key, e.target.value)}
          >
            <option value="">{td.selectPlaceholder}</option>
            {field.options.map((option, index) => (
              <option key={option} value={option}>
                {locale === "ar" && field.options_ar[index] ? field.options_ar[index] : option}
              </option>
            ))}
          </select>
        ) : (
          <Input
            id={`field-${key}`}
            type={field.field_type === "number" ? "text" : field.field_type}
            inputMode={field.field_type === "number" ? "decimal" : undefined}
            maxLength={300}
            value={String(value ?? "")}
            onChange={(e) => setValue(key, e.target.value)}
          />
        )}
      </div>
    )
  }

  if (loading) {
    return (
      <div className="min-h-screen flex flex-col">
        <Header />
        <main id="main" className="flex-1 flex items-center justify-center pt-20">
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
        </main>
        <Footer />
      </div>
    )
  }

  if (bookedOut) {
    return (
      <div className="min-h-screen flex flex-col">
        <Header />
        <main id="main" className="flex-1 flex items-center justify-center px-6 pt-20">
          <div className="text-center max-w-md">
            <Users className="h-16 w-16 text-primary mx-auto mb-4" />
            {/* Bewusst immer in beiden Sprachen */}
            <p className="text-2xl font-bold text-foreground" dir="ltr">
              Alle Plätze sind reserviert.
            </p>
            <p className="text-2xl font-bold text-foreground mt-2" dir="rtl" lang="ar">
              جميع الأماكن محجوزة.
            </p>
            <p className="text-base text-muted-foreground mt-4" dir="ltr">
              Eine Anmeldung ist leider nicht mehr möglich.
            </p>
            <p className="text-base text-muted-foreground mt-1 mb-6" dir="rtl" lang="ar">
              نعتذر، لم يعد التسجيل ممكناً.
            </p>
            <Button asChild>
              <Link href="/veranstaltungen">{td.backHome}</Link>
            </Button>
          </div>
        </main>
        <Footer />
      </div>
    )
  }

  if (notFound || !form) {
    return (
      <div className="min-h-screen flex flex-col">
        <Header />
        <main id="main" className="flex-1 flex items-center justify-center px-6 pt-20">
          <div className="text-center">
            <FileQuestion className="h-16 w-16 text-muted-foreground mx-auto mb-4" />
            <p className="text-lg text-muted-foreground mb-6">{td.notFound}</p>
            <Button asChild>
              <Link href="/">{td.backHome}</Link>
            </Button>
          </div>
        </main>
        <Footer />
      </div>
    )
  }

  if (status === "sent") {
    return (
      <div className="min-h-screen flex flex-col">
        <Header />
        <main id="main" className="flex-1 flex items-center justify-center px-6 pt-20">
          <div className="max-w-lg text-center py-20">
            <div className="w-16 h-16 bg-primary/10 rounded-full flex items-center justify-center mx-auto mb-6">
              <CheckCircle2 className="h-9 w-9 text-primary" />
            </div>
            <h1 className="text-3xl font-bold text-foreground mb-4">
              {resultStatus === "waitlist" ? td.successWaitlistTitle : td.successTitle}
            </h1>
            <p className="text-lg text-muted-foreground leading-relaxed mb-8">
              {resultStatus === "waitlist"
                ? td.successWaitlistText
                : receipt.nr
                  ? receipt.mailed
                    ? td.successMailText
                    : td.successNoMailText
                  : td.successText}
            </p>
            {resultStatus !== "waitlist" && receipt.nr && (
              <div className="rounded-2xl border border-border bg-secondary px-6 py-5 mb-6">
                <p className="text-xs tracking-widest text-muted-foreground uppercase">
                  {receipt.nrBis ? td.successNumbers : td.successNumber}
                </p>
                <p className="font-mono text-3xl font-bold tracking-wider mt-1" dir="ltr">
                  {receipt.nrBis ? `${receipt.nr} – ${receipt.nrBis}` : receipt.nr}
                </p>
                {receipt.persons ? (
                  <p className="text-base text-foreground mt-3">
                    {td.successPersons.replace("{n}", String(receipt.persons))}
                  </p>
                ) : null}
              </div>
            )}
            {resultStatus !== "waitlist" && receipt.nr && receipt.mailed && (
              <p className="text-sm text-orange-800 bg-orange-100 rounded-xl px-4 py-3 mb-8 leading-relaxed">
                {td.successSpamHint}
              </p>
            )}
            <Button asChild size="lg">
              <Link href="/">{td.backHome}</Link>
            </Button>
          </div>
        </main>
        <Footer />
      </div>
    )
  }

  const title = locale === "ar" && form.title_ar ? form.title_ar : form.title
  const description = locale === "ar" && form.description_ar ? form.description_ar : form.description

  // Anmeldeschluss vorbei oder ausgebucht ohne Warteliste: kein Formular anzeigen
  const registrationBlocked =
    registration?.closed === true || (registration?.isFull === true && !registration.waitlistEnabled)
  const closesAtText = registration?.closesAt
    ? td.closesAt.replace(
        "{date}",
        new Date(registration.closesAt).toLocaleString(locale === "ar" ? "ar-SY-u-nu-latn" : "de-DE", {
          day: "2-digit",
          month: "2-digit",
          year: "numeric",
          hour: "2-digit",
          minute: "2-digit",
        }),
      )
    : ""

  return (
    <div className="min-h-screen flex flex-col">
      <Header />

      <main id="main" className="flex-1 pt-20">
        {/* Kopfbereich: jedes Formular traegt das Vereinslogo */}
        <section className="py-16 px-6 bg-secondary">
          <div className="max-w-4xl mx-auto text-center">
            <Image
              src="/images/logo.png"
              alt="Logo der Syrischen Gemeinschaft"
              width={80}
              height={80}
              className="rounded-xl mx-auto mb-6"
            />
            <h1 className="text-4xl md:text-5xl font-bold text-foreground mb-4">{title}</h1>
            {description && <p className="text-xl text-muted-foreground whitespace-pre-wrap">{description}</p>}
          </div>
        </section>

        <section className="py-16 px-6 bg-background">
          <div className="max-w-2xl mx-auto">
            {/* Anmeldestand: Restplaetze, Anmeldeschluss, Warteliste */}
            {registration && (registration.remaining !== null || closesAtText || registration.isFull) && (
              <div
                className={`rounded-xl px-4 py-3 mb-6 text-sm flex flex-col gap-1 ${
                  registrationBlocked
                    ? "bg-destructive/10 text-destructive"
                    : registration.isFull
                      ? "bg-orange-100 text-orange-800"
                      : "bg-primary/10 text-foreground"
                }`}
              >
                {registration.closed ? (
                  <span className="flex items-center gap-2 font-medium">
                    <AlarmClock className="h-4 w-4" />
                    {td.registrationClosed}
                  </span>
                ) : registration.isFull ? (
                  <span className="flex items-center gap-2 font-medium">
                    <Users className="h-4 w-4" />
                    {registration.waitlistEnabled ? td.fullWaitlist : td.fullClosed}
                  </span>
                ) : registration.remaining !== null ? (
                  <span className="flex items-center gap-2 font-medium">
                    <Users className="h-4 w-4" />
                    {registration.remaining === 1
                      ? td.lastSpot
                      : td.spotsLeft.replace("{n}", String(registration.remaining))}
                  </span>
                ) : null}
                {closesAtText && !registration.closed && (
                  <span className="flex items-center gap-2 text-muted-foreground">
                    <AlarmClock className="h-4 w-4" />
                    {closesAtText}
                  </span>
                )}
              </div>
            )}

            {registrationBlocked ? (
              <div className="text-center py-12">
                <Button asChild variant="outline">
                  <Link href="/veranstaltungen">{td.backHome}</Link>
                </Button>
              </div>
            ) : (
            <form onSubmit={onSubmit} noValidate className="flex flex-col gap-6">
              {/* Honeypot: fuer Menschen unsichtbar, Bots fuellen es aus */}
              <div className="sr-only" aria-hidden="true">
                <label htmlFor="form_check_field">Bitte nicht ausfüllen</label>
                <input
                  id="form_check_field"
                  name="form_check_field"
                  type="text"
                  tabIndex={-1}
                  autoComplete="off"
                  value={honeypot}
                  onChange={(e) => setHoneypot(e.target.value)}
                />
              </div>

              {fields.map((field) => (
                <div key={field.field_key}>
                  {renderField(field)}
                  {fieldErrors[field.field_key] && (
                    <p className="text-destructive text-sm mt-1">{td.errorRequired}</p>
                  )}
                </div>
              ))}

              {/* Datenschutz-Einwilligung: fest eingebaut, bei jedem Formular Pflicht */}
              <div>
                <label className="flex items-start gap-3 cursor-pointer">
                  <input
                    type="checkbox"
                    className="mt-1 h-4 w-4 accent-primary"
                    checked={privacyConsent}
                    onChange={(e) => {
                      setPrivacyConsent(e.target.checked)
                      setConsentError(false)
                    }}
                  />
                  <span className="text-sm text-foreground leading-relaxed">
                    {td.privacyConsentPre}{" "}
                    <Link href="/datenschutz" target="_blank" className="text-primary underline">
                      {td.privacyLink}
                    </Link>{" "}
                    {td.privacyConsentPost} *
                  </span>
                </label>
                {consentError && <p className="text-destructive text-sm mt-1">{td.errorConsent}</p>}
              </div>

              <div className="flex flex-col gap-3">
                <p className="text-sm text-muted-foreground">{td.requiredHint}</p>
                <Button type="submit" size="lg" disabled={status === "sending"} className="gap-2">
                  {status === "sending" ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      {td.submitting}
                    </>
                  ) : (
                    <>
                      <Send className="h-4 w-4" />
                      {td.submit}
                    </>
                  )}
                </Button>
                {serverError && <p className="text-destructive text-sm text-center">{serverError}</p>}
              </div>
            </form>
            )}
          </div>
        </section>
      </main>

      <Footer />
    </div>
  )
}
