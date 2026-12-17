// Kleiner Helfer fuer die Aufrufe der Lager-API aus den Client-Komponenten.

export const selectClass = "w-full h-9 rounded-md border border-input bg-background px-3 text-sm"

export interface ApiResult<T> {
  ok: boolean
  status: number
  data: T | null
  error: string
}

export async function lagerApi<T = unknown>(
  path: string,
  method: "GET" | "POST" | "PATCH" | "DELETE" = "GET",
  body?: unknown,
): Promise<ApiResult<T>> {
  try {
    const res = await fetch(`/api/admin/lager${path}`, {
      method,
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const data = await res.json().catch(() => null)
    return {
      ok: res.ok,
      status: res.status,
      data: res.ok ? (data as T) : null,
      error: res.ok ? "" : data?.error || `Fehler ${res.status}`,
    }
  } catch {
    return { ok: false, status: 0, data: null, error: "Verbindungsfehler." }
  }
}

// "2,5" und "2.5" beide annehmen; NaN bei unbrauchbarer Eingabe
export function parseQuantity(value: string): number {
  return Number(value.trim().replace(",", "."))
}
