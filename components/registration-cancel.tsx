"use client"

import { useState } from "react"
import { Loader2, XCircle } from "lucide-react"
import { Button } from "@/components/ui/button"

// Stornieren der eigenen Anmeldung auf der Seite mit dem Einlass-Code.
// Zwei Schritte, damit ein versehentlicher Tipp niemanden austraegt.
export function RegistrationCancel({ id, accessKey, persons }: { id: string; accessKey: string; persons: number }) {
  const [step, setStep] = useState<"idle" | "confirm" | "sending" | "done">("idle")
  const [error, setError] = useState("")

  const cancel = async () => {
    setStep("sending")
    setError("")
    try {
      const res = await fetch(`/api/anmeldung/${id}/storno`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ k: accessKey }),
      })
      if (res.ok) {
        setStep("done")
        // Seite neu laden: der Code verschwindet, der Storno-Hinweis erscheint
        window.location.reload()
        return
      }
      const data = await res.json().catch(() => ({}))
      setError(
        data.error === "checkedIn"
          ? "Diese Anmeldung wurde bereits am Eingang eingecheckt. · تم تسجيل الدخول بهذا التسجيل مسبقاً."
          : "Stornieren hat nicht geklappt. Bitte später erneut versuchen. · تعذّر الإلغاء. يرجى المحاولة لاحقاً.",
      )
      setStep("confirm")
    } catch {
      setError("Stornieren hat nicht geklappt. Bitte später erneut versuchen. · تعذّر الإلغاء. يرجى المحاولة لاحقاً.")
      setStep("confirm")
    }
  }

  if (step === "idle") {
    return (
      <div className="mt-8 pt-6 border-t border-border">
        <p className="text-sm text-muted-foreground">Sie können doch nicht kommen?</p>
        <p className="text-sm text-muted-foreground mb-3" dir="rtl">
          لا تستطيع الحضور؟
        </p>
        <Button variant="outline" size="sm" onClick={() => setStep("confirm")} className="gap-2 text-destructive">
          <XCircle className="h-4 w-4" />
          Anmeldung stornieren · إلغاء التسجيل
        </Button>
      </div>
    )
  }

  return (
    <div className="mt-8 rounded-xl border border-destructive/40 bg-destructive/5 p-4">
      <p className="text-sm font-medium text-foreground">
        Anmeldung wirklich stornieren?
        {persons > 1 ? ` Das gilt für alle ${persons} Personen.` : ""} Der Einlass-Code wird ungültig.
      </p>
      <p className="text-sm font-medium text-foreground mt-1" dir="rtl">
        هل تريد فعلاً إلغاء التسجيل؟{persons > 1 ? ` يشمل ذلك جميع الأشخاص (${persons}).` : ""} سيصبح رمز الدخول غير صالح.
      </p>
      <div className="flex flex-wrap justify-center gap-2 mt-4">
        <Button variant="destructive" size="sm" onClick={cancel} disabled={step !== "confirm"} className="gap-2">
          {step === "confirm" ? <XCircle className="h-4 w-4" /> : <Loader2 className="h-4 w-4 animate-spin" />}
          Ja, stornieren · نعم، إلغاء
        </Button>
        <Button variant="outline" size="sm" onClick={() => setStep("idle")} disabled={step !== "confirm"}>
          Nein, behalten · لا
        </Button>
      </div>
      {error && <p className="text-destructive text-sm mt-3">{error}</p>}
    </div>
  )
}
