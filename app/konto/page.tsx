"use client"

import React, { useEffect, useState } from "react"
import Link from "next/link"
import { Header } from "@/components/header"
import { Footer } from "@/components/footer"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Button } from "@/components/ui/button"
import { KeyRound, Loader2, LogIn } from "lucide-react"
import { useLanguage } from "@/components/language-provider"

const MIN_LENGTH = 8

// Eigenes Konto: steht jeder angemeldeten Person offen, unabhaengig von Rolle
// und Berechtigungen.
export default function KontoPage() {
  const { t } = useLanguage()
  const a = t.account

  const [checking, setChecking] = useState(true)
  const [user, setUser] = useState<{ name: string; email: string } | null>(null)

  const [currentPassword, setCurrentPassword] = useState("")
  const [newPassword, setNewPassword] = useState("")
  const [confirmPassword, setConfirmPassword] = useState("")
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState("")
  const [error, setError] = useState("")

  useEffect(() => {
    let active = true
    fetch("/api/auth/check")
      .then(async (res) => {
        if (!active || !res.ok) return
        const data = await res.json()
        if (active) setUser({ name: data.user?.name || "", email: data.user?.email || "" })
      })
      .catch(() => {})
      .finally(() => {
        if (active) setChecking(false)
      })
    return () => {
      active = false
    }
  }, [])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setMessage("")
    setError("")

    if (newPassword.length < MIN_LENGTH) {
      setError(a.tooShort)
      return
    }
    if (newPassword !== confirmPassword) {
      setError(a.mismatch)
      return
    }
    if (newPassword === currentPassword) {
      setError(a.sameAsOld)
      return
    }

    setSaving(true)
    try {
      const res = await fetch("/api/auth/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword, newPassword }),
      })
      if (res.ok) {
        setMessage(a.success)
        setCurrentPassword("")
        setNewPassword("")
        setConfirmPassword("")
        return
      }

      // Bekannte Faelle uebersetzt anzeigen, sonst die Meldung des Servers
      const data = await res.json().catch(() => ({}))
      if (res.status === 401) setError(a.loginRequired)
      else if (res.status === 429) setError(a.tooManyAttempts)
      else if (data.code === "wrong_password") setError(a.wrongPassword)
      else setError(data.error || a.genericError)
    } catch {
      setError(a.connectionError)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="min-h-screen flex flex-col">
      <Header />
      <main id="main" className="flex-1 flex items-center justify-center px-6 pt-28 pb-16">
        {checking ? (
          <Loader2 className="h-8 w-8 animate-spin text-primary" />
        ) : !user ? (
          <div className="text-center">
            <LogIn className="h-12 w-12 text-muted-foreground mx-auto mb-4" />
            <p className="text-muted-foreground mb-4">{a.loginRequired}</p>
            <Button asChild>
              <Link href="/login?next=/konto">{a.login}</Link>
            </Button>
          </div>
        ) : (
          <div className="w-full max-w-md">
            <h1 className="text-3xl font-bold mb-2 text-center">{a.pageTitle}</h1>
            <p className="text-center text-muted-foreground mb-8">
              {a.signedInAs}{" "}
              <span className="font-medium text-foreground" dir="ltr">
                {user.name && user.name !== user.email ? `${user.name} · ${user.email}` : user.email}
              </span>
            </p>

            <div className="bg-background p-6 rounded-xl border">
              <h2 className="text-lg font-bold mb-4 flex items-center gap-2">
                <KeyRound className="h-5 w-5" />
                {a.changePassword}
              </h2>
              <form onSubmit={handleSubmit} className="space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="currentPw">{a.currentPassword}</Label>
                  <Input
                    id="currentPw"
                    type="password"
                    autoComplete="current-password"
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    required
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="newPw">{a.newPassword}</Label>
                  <Input
                    id="newPw"
                    type="password"
                    autoComplete="new-password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    required
                    minLength={MIN_LENGTH}
                    aria-describedby="newPwHint"
                  />
                  <p id="newPwHint" className="text-xs text-muted-foreground">{a.hint}</p>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="confirmPw">{a.confirmPassword}</Label>
                  <Input
                    id="confirmPw"
                    type="password"
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    required
                    minLength={MIN_LENGTH}
                  />
                </div>
                <Button type="submit" disabled={saving} className="w-full">
                  {saving ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin mr-2" />
                      {a.saving}
                    </>
                  ) : (
                    a.submit
                  )}
                </Button>
                <div aria-live="polite">
                  {error && <p className="text-destructive text-sm text-center">{error}</p>}
                  {message && <p className="text-green-600 text-sm text-center">{message}</p>}
                </div>
              </form>
            </div>
          </div>
        )}
      </main>
      <Footer />
    </div>
  )
}
