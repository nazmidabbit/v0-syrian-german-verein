// Kleines ZIP-Archiv im Browser zusammenbauen — ohne Kompression (Fotos und
// Videos sind schon komprimiert) und ohne zusaetzliches Paket.
//
// Grenzen des klassischen ZIP-Formats: 4 GB je Archiv und 65 535 Eintraege.
// Wird das ueberschritten, wirft add() einen Fehler.

const MAX_BYTES = 0xffffffff;
const MAX_ENTRIES = 0xffff;

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) crc = CRC_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

interface Entry {
  name: Uint8Array;
  crc: number;
  size: number;
  offset: number;
}

export class ZipStore {
  private parts: BlobPart[] = [];
  private entries: Entry[] = [];
  private offset = 0;
  private readonly time: number;
  private readonly date: number;

  constructor(now = new Date()) {
    this.time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
    this.date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  }

  get size() {
    return this.offset;
  }

  add(path: string, data: Uint8Array) {
    const name = new TextEncoder().encode(path);
    if (this.entries.length >= MAX_ENTRIES || this.offset + 30 + name.length + data.length > MAX_BYTES - 1_000_000) {
      throw new Error('ZIP_TOO_LARGE');
    }
    const crc = crc32(data);

    const header = new DataView(new ArrayBuffer(30));
    header.setUint32(0, 0x04034b50, true);
    header.setUint16(4, 20, true); // benoetigte Version
    header.setUint16(6, 0x0800, true); // Dateinamen in UTF-8
    header.setUint16(8, 0, true); // unkomprimiert
    header.setUint16(10, this.time, true);
    header.setUint16(12, this.date, true);
    header.setUint32(14, crc, true);
    header.setUint32(18, data.length, true);
    header.setUint32(22, data.length, true);
    header.setUint16(26, name.length, true);
    header.setUint16(28, 0, true);

    // Als Blob ablegen: der Browser darf grosse Teile auf die Platte auslagern
    this.parts.push(new Blob([header.buffer as ArrayBuffer, name as BlobPart, data as BlobPart]));
    this.entries.push({ name, crc, size: data.length, offset: this.offset });
    this.offset += 30 + name.length + data.length;
  }

  finish(): Blob {
    const central: BlobPart[] = [];
    let centralSize = 0;
    for (const entry of this.entries) {
      const record = new DataView(new ArrayBuffer(46));
      record.setUint32(0, 0x02014b50, true);
      record.setUint16(4, 20, true);
      record.setUint16(6, 20, true);
      record.setUint16(8, 0x0800, true);
      record.setUint16(10, 0, true);
      record.setUint16(12, this.time, true);
      record.setUint16(14, this.date, true);
      record.setUint32(16, entry.crc, true);
      record.setUint32(20, entry.size, true);
      record.setUint32(24, entry.size, true);
      record.setUint16(28, entry.name.length, true);
      record.setUint32(42, entry.offset, true);
      central.push(record.buffer as ArrayBuffer, entry.name as BlobPart);
      centralSize += 46 + entry.name.length;
    }

    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, this.entries.length, true);
    end.setUint16(10, this.entries.length, true);
    end.setUint32(12, centralSize, true);
    end.setUint32(16, this.offset, true);

    return new Blob([...this.parts, ...central, end.buffer as ArrayBuffer], { type: 'application/zip' });
  }
}
