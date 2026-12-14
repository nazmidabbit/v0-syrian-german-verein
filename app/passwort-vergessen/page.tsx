"use client"

import React, { useEffect, useState } from "react"
import Link from "next/link"
import { Header } from "@/components/header"
import { Footer } from "@/components/footer"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Button } from "@/components/ui/button"
import { CheckCircle, Loader2 } from "lucide-react"
import { useLanguage } from "@/components/language-provider"

const MIN_LENGTH = 8

// Zwei Schritte auf einer Seite:
// - ohne Schluessel: E-Mail eingeben, Link anfordern
// - mit Schluessel aus der Mail (#token=…): neues Passwort festlegen
export default function ForgotPasswordPage() {
  const { t } = useLanguage()
  const f = t.forgot
  const a = t.account

  // null = noch nicht gelesen (der Teil hinter # ist erst im Browser bekannt)
  const [token, setToken] = useState<string | null>(null)

  const [email, setEmail] = useState("")
  const [newPassword, setNewPassword] = useState("")
  const [confirmPassword, setConfirmPassword] = useState("")
  const [loading, setLoading] = useState(false)
  const [done, setDone] = useState(false)
  const [error, setError] = useState("")
  const [linkInvalid, setLinkInvalid] = useState(false)

  useEffect(() => {
    const read = () => {
      const match = window.location.hash.match(/^#token=(.+)$/)
      setToken(match ? decodeURIComponent(match[1]) : "")
      setDone(false)
      setError("")
      setLinkInvalid(false)
    }
    read()
    window.addEventListener("hashchange", read)
    return () => window.removeEventListener("hashchange", read)
  }, [])

  const handleRequest = async (e: React.FormEvent) => {
    e.preventDefault()
    setError("")
    setLoading(true)
    try {
      const res = await fetch("/api/auth/forgot-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      })
      if (res.ok) setDone(true)
      else if (res.status === 429) setError(a.tooManyAttempts)
      else if (res.status === 400) setError(f.invalidEmail)
      else setError(a.genericError)
    } catch {
      setError(a.connectionError)
    } finally {
      setLoading(false)
    }
  }

  const handleReset = async (e: React.FormEvent) => {
    e.preventDefault()
    setError("")
    if (newPassword.length < MIN_LENGTH) {
      setError(a.tooShort)
      return
    }
    if (newPassword !== confirmPassword) {
      setError(a.mismatch)
      return
    }

    setLoading(true)
    try {
      const res = await fetch("/api/auth/forgot-password/confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, newPassword }),
      })
      if (res.ok) {
        setDone(true)
        // Schluessel aus der Adresszeile nehmen — er ist jetzt verbraucht
        window.history.replaceState(null, "", window.location.pathname)
        return
      }
      const data = await res.json().catch(() => ({}))
      if (data.code === "invalid_link") setLinkInvalid(true)
      else if (res.status === 429) setError(a.tooManyAttempts)
      else setError(data.error || a.genericError)
    } catch {
      setError(a.connectionError)
    } finally {
      setLoading(false)
    }
  }

  const requestNewLink = () => {
    window.history.replaceState(null, "", window.location.pathname)
    setToken("")
    setLinkInvalid(false)
    setDone(false)
    setError("")
  }

  let content: React.ReactNode
  if (token === null) {
    content = <Loader2 className="h-8 w-8 animate-spin text-primary mx-auto" />
  } else if (token && linkInvalid) {
    content = (
      <div className="text-center">
        <h1 className="text-3xl font-bold mb-4">{f.resetTitle}</h1>
        <p className="text-destructive mb-6">{f.invalidLink}</p>
        <Button onClick={requestNewLink}>{f.newLink}</Button>
      </div>
    )
  } else if (token && done) {
    content = (
      <div className="text-center">
        <CheckCircle className="h-14 w-14 text-green-600 mx-auto mb-4" />
        <p className="mb-6">{f.resetDone}</p>
        <Button asChild>
          <Link href="/login">{f.toLogin}</Link>
        </Button>
      </div>
    )
  } else if (token) {
    content = (
      <>
        <h1 className="text-3xl font-bold mb-6 text-center">{f.resetTitle}</h1>
        <form onSubmit={handleReset} className="space-y-4">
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
          <Button type="submit" className="w-full" disabled={loading}>
            {loading ? (<><Loader2 className="h-4 w-4 animate-spin mr-2" />{a.saving}</>) : a.submit}
          </Button>
          <div aria-live="polite">
            {error && <p className="text-destructive text-sm text-center">{error}</p>}
          </div>
        </form>
      </>
    )
  } else if (done) {
    content = (
      <div className="text-center">
        <CheckCircle className="h-14 w-14 text-green-600 mx-auto mb-4" />
        <p className="mb-6">{f.requestDone}</p>
        <Button asChild variant="outline">
          <Link href="/login">{f.toLogin}</Link>
        </Button>
      </div>
    )
  } else {
    content = (
      <>
        <h1 className="text-3xl font-bold mb-3 text-center">{f.requestTitle}</h1>
        <p className="text-center text-muted-foreground mb-6">{f.requestText}</p>
        <form onSubmit={handleRequest} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="email">{f.email}</Label>
            <Input
              id="email"
              type="email"
              autoComplete="email"
              dir="ltr"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </div>
          <Button type="submit" className="w-full" disabled={loading}>
            {loading ? (<><Loader2 className="h-4 w-4 animate-spin mr-2" />{f.requestSending}</>) : f.requestSubmit}
          </Button>
          <div aria-live="polite">
            {error && <p className="text-destructive text-sm text-center">{error}</p>}
          </div>
        </form>
        <div className="mt-6 text-center">
          <Link href="/login" className="text-sm text-primary underline">{f.toLogin}</Link>
        </div>
      </>
    )
  }

  return (
    <div className="min-h-screen flex flex-col">
      <Header />
      <main id="main" className="flex-1 flex items-center justify-center px-6 pt-28 pb-16">
        <div className="w-full max-w-md">{content}</div>
      </main>
      <Footer />
    </div>
  )
}
