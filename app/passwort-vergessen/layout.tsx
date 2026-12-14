import type { Metadata } from "next"
import { pageMetadata } from "@/lib/site"

export const metadata: Metadata = pageMetadata({
  title: "Passwort vergessen",
  description:
    "Passwort für das Konto bei der Syrischen Gemeinschaft im Saarland zurücksetzen.",
  path: "/passwort-vergessen",
  noindex: true,
})

export default function Layout({ children }: { children: React.ReactNode }) {
  return children
}
