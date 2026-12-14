import type { Metadata } from "next"
import { pageMetadata } from "@/lib/site"

export const metadata: Metadata = pageMetadata({
  title: "Mein Konto",
  description:
    "Eigenes Konto und Passwort bei der Syrischen Gemeinschaft im Saarland verwalten.",
  path: "/konto",
  noindex: true,
})

export default function Layout({ children }: { children: React.ReactNode }) {
  return children
}
