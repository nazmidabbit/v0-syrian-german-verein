// ZIP-Datei im Browser lesen, ohne sie ganz in den Speicher zu laden.
// Gedacht fuer die Sicherungen aus /admin/sicherung (unkomprimiert); neu
// gepackte Archive mit Deflate-Kompression gehen ebenfalls.
// Nicht unterstuetzt: ZIP64 (ueber 4 GB), verschluesselte Archive.

export interface ZipEntry {
  name: string
  size: number
  read: () => Promise<Blob>
}

async function view(file: Blob, start: number, end: number): Promise<DataView> {
  return new DataView(await file.slice(start, end).arrayBuffer())
}

export async function readZip(file: Blob): Promise<ZipEntry[]> {
  // Das Inhaltsverzeichnis steht am Ende; davor liegt hoechstens ein Kommentar von 64 KB
  const tailStart = Math.max(0, file.size - 65_557)
  const tail = await view(file, tailStart, file.size)
  let end = -1
  for (let i = tail.byteLength - 22; i >= 0; i--) {
    if (tail.getUint32(i, true) === 0x06054b50) {
      end = i
      break
    }
  }
  if (end < 0) throw new Error("ZIP_INVALID")

  const count = tail.getUint16(end + 10, true)
  const dirSize = tail.getUint32(end + 12, true)
  const dirOffset = tail.getUint32(end + 16, true)
  if (count === 0xffff || dirOffset === 0xffffffff) throw new Error("ZIP_TOO_LARGE")

  const dir = await view(file, dirOffset, dirOffset + dirSize)
  const decoder = new TextDecoder("utf-8")
  const entries: ZipEntry[] = []
  let pos = 0
  for (let i = 0; i < count; i++) {
    if (pos + 46 > dir.byteLength || dir.getUint32(pos, true) !== 0x02014b50) throw new Error("ZIP_INVALID")
    const flags = dir.getUint16(pos + 8, true)
    const method = dir.getUint16(pos + 10, true)
    const packedSize = dir.getUint32(pos + 20, true)
    const size = dir.getUint32(pos + 24, true)
    const nameLength = dir.getUint16(pos + 28, true)
    const extraLength = dir.getUint16(pos + 30, true)
    const commentLength = dir.getUint16(pos + 32, true)
    const headerOffset = dir.getUint32(pos + 42, true)
    // Windows packt Ordnernamen mit Rueckstrich — vereinheitlichen
    const name = decoder
      .decode(new Uint8Array(dir.buffer, dir.byteOffset + pos + 46, nameLength))
      .replace(/\\/g, "/")
    pos += 46 + nameLength + extraLength + commentLength

    if (name.endsWith("/")) continue // Ordner
    if (flags & 1) throw new Error("ZIP_ENCRYPTED")
    if (method !== 0 && method !== 8) throw new Error("ZIP_METHOD")

    entries.push({
      name,
      size,
      read: async () => {
        const local = await view(file, headerOffset, headerOffset + 30)
        if (local.getUint32(0, true) !== 0x04034b50) throw new Error("ZIP_INVALID")
        const start = headerOffset + 30 + local.getUint16(26, true) + local.getUint16(28, true)
        const packed = file.slice(start, start + packedSize)
        if (method === 0) return packed
        const stream = packed.stream().pipeThrough(new DecompressionStream("deflate-raw"))
        return new Response(stream).blob()
      },
    })
  }
  return entries
}
