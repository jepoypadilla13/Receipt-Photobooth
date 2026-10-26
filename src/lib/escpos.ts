const ESC = 0x1b;
const GS = 0x1d;

// Map common Unicode punctuation and accented letters to ASCII before the
// printer's single-byte codepage drops them to '?'.
const TRANSLIT: Record<string, string> = {
  '–': '-', '—': '-', '−': '-',
  '‘': "'", '’': "'", '‚': ',', '′': "'",
  '“': '"', '”': '"', '„': '"', '″': '"',
  '…': '...', ' ': ' ', '·': '.',
  'á': 'a', 'à': 'a', 'ä': 'a', 'â': 'a', 'ã': 'a', 'å': 'a',
  'é': 'e', 'è': 'e', 'ë': 'e', 'ê': 'e',
  'í': 'i', 'ì': 'i', 'ï': 'i', 'î': 'i',
  'ó': 'o', 'ò': 'o', 'ö': 'o', 'ô': 'o', 'õ': 'o',
  'ú': 'u', 'ù': 'u', 'ü': 'u', 'û': 'u',
  'ñ': 'n', 'ç': 'c', 'ß': 'ss',
  'Á': 'A', 'À': 'A', 'Ä': 'A', 'Â': 'A', 'Ã': 'A', 'Å': 'A',
  'É': 'E', 'È': 'E', 'Ë': 'E', 'Ê': 'E',
  'Í': 'I', 'Ì': 'I', 'Ï': 'I', 'Î': 'I',
  'Ó': 'O', 'Ò': 'O', 'Ö': 'O', 'Ô': 'O', 'Õ': 'O',
  'Ú': 'U', 'Ù': 'U', 'Ü': 'U', 'Û': 'U',
  'Ñ': 'N', 'Ç': 'C',
};

function transliterate(str: string): string {
  let out = '';
  for (const ch of str) out += TRANSLIT[ch] ?? ch;
  return out;
}

function textBytes(str: string): number[] {
  const normalized = transliterate(str);
  const bytes: number[] = [];
  for (let i = 0; i < normalized.length; i++) {
    const code = normalized.charCodeAt(i);
    bytes.push(code < 256 ? code : 63);
  }
  return bytes;
}

function concat(...parts: (number[] | Uint8Array)[]): Uint8Array {
  const total = parts.reduce((sum, p) => sum + p.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

function buildBitmapCommand(rows: Uint8Array[]): number[] {
  if (rows.length === 0) return [];
  const xL = 72;
  const xH = 0;
  const height = rows.length;
  const yL = height & 0xff;
  const yH = (height >> 8) & 0xff;
  const header = [GS, 0x76, 0x30, 0x00, xL, xH, yL, yH];
  const data: number[] = [];
  for (const row of rows) {
    for (let i = 0; i < row.length; i++) {
      data.push(row[i]);
    }
  }
  return [...header, ...data];
}

function buildQrCommands(url: string): number[] {
  const data = textBytes(url);
  const storeLen = data.length + 3;
  const pL = storeLen & 0xff;
  const pH = (storeLen >> 8) & 0xff;
  return [
    GS, 0x28, 0x6b, 0x04, 0x00, 0x31, 0x41, 0x32, 0x00,
    GS, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x43, 0x06,
    GS, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x45, 0x31,
    GS, 0x28, 0x6b, pL, pH, 0x31, 0x50, 0x30, ...data,
    GS, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x51, 0x30,
  ];
}

export function buildReceiptBytes(opts: {
  eventName: string;
  subtitle: string;
  footer: string;
  ditherRows: Uint8Array[];
  qrUrl?: string;
  isReprint?: boolean;
  dateLine?: string;
}): Uint8Array {
  const { eventName, subtitle, footer, ditherRows, qrUrl, dateLine } = opts;

  const separator = '-'.repeat(32);
  const newline = [0x0a];

  const init = [ESC, 0x40];
  const centerAlign = [ESC, 0x61, 0x01];
  const boldOn = [ESC, 0x45, 0x01];
  const boldOff = [ESC, 0x45, 0x00];

  const parts: (number[] | Uint8Array)[] = [];

  parts.push(init);
  parts.push(centerAlign);
  parts.push(boldOn);
  parts.push(textBytes(eventName));
  parts.push(boldOff);
  parts.push(newline);

  if (subtitle) {
    parts.push(textBytes(subtitle));
    parts.push(newline);
  }

  if (dateLine) {
    parts.push(textBytes(dateLine));
    parts.push(newline);
  }

  parts.push(textBytes(separator));
  parts.push(newline);

  if (ditherRows.length > 0) {
    parts.push(buildBitmapCommand(ditherRows));
  }

  parts.push(textBytes(separator));
  parts.push(newline);

  parts.push(textBytes(footer));
  parts.push(newline);

  if (qrUrl) {
    parts.push(newline);
    parts.push(textBytes('Scan to download:'));
    parts.push(newline);
    parts.push(buildQrCommands(qrUrl));
    parts.push(newline);
  }

  parts.push(newline);
  parts.push(newline);
  parts.push(newline);

  parts.push([GS, 0x56, 0x42, 0x00]);

  return concat(...parts);
}
