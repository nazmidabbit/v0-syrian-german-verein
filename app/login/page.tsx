"use client"
import React, { useState } from "react"
import { useRouter } from "next/navigation"
import { Header } from "@/components/header"
import { Footer } from "@/components/footer"
import { Input } from "@/components/ui/input"
import { Button } from "@/components/ui/button"
import { Loader2 } from "lucide-react"
import { useLanguage } from "@/components/language-provider"

export default function LoginPage() {
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [error, setError] = useState("")
  const [loading, setLoading] = useState(false)
  const router = useRouter()
  const { t } = useLanguage()

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault()
    setError("")
    setLoading(true)

    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      })

      if (res.ok) {
        // Zurueck dorthin, wo die Anmeldung angefordert wurde (z. B. aus der
        // Aufgaben-App). Nur interne Pfade — sonst liesse sich der Login als
        // Weiterleitung auf fremde Seiten missbrauchen.
        const next = new URLSearchParams(window.location.search).get("next") || ""
        const safeNext = next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/\\") ? next : ""
        router.push(safeNext || "/admin/veranstaltungen")
      } else {
        const data = await res.json()
        setError(data.error || "Login fehlgeschlagen.")
      }
    } catch {
      setError("Verbindungsfehler.")
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="min-h-screen flex flex-col">
      <Header />
      <main id="main" className="flex-1 flex items-center justify-center px-6 pt-20">
        <div className="w-full max-w-md">
          <h1 className="text-3xl font-bold mb-6 text-center">Login</h1>
          <form onSubmit={handleLogin} className="flex flex-col gap-4">
            <Input
              type="email"
              placeholder="E-Mail"
              value={email}
              onChange={e => setEmail(e.target.value)}
              required
            />
            <Input
              type="password"
              placeholder="Passwort"
              value={password}
              onChange={e => setPassword(e.target.value)}
              required
            />
            <Button type="submit" className="w-full" disabled={loading}>
              {loading ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin mr-2" />
                  Wird angemeldet...
                </>
              ) : (
                "Login"
              )}
            </Button>
            {error && <div className="text-red-500 mt-2 text-center">{error}</div>}
          </form>
          <div className="mt-4 text-center">
            <a href="/passwort-vergessen" className="text-sm text-primary underline">{t.forgot.link}</a>
          </div>
          <div className="mt-6 text-center">
            Noch kein Konto? <a href="/register" className="text-primary underline">Registrieren</a>
          </div>
        </div>
      </main>
      <Footer />
    </div>
  )
}
