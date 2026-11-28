import { createRequire } from "node:module";
import { extensionOf, fileKind } from "./file-kinds";

const require = createRequire(import.meta.url);
const { Workbook } = require("exceljs") as typeof import("exceljs");
const mammoth = require("mammoth") as {
  extractRawText: (input: { buffer: Buffer }) => Promise<{ value: string }>;
};

const MAX_EXTRACT_CHARS = 24_000;

export function decodeDataUrl(url: string): { mediaType: string; bytes: Buffer } | null {
  const match = /^data:([^;,]+)(?:;charset=[^;,]+)?;base64,([a-z0-9+/=\r\n]+)$/i.exec(url.trim());
  if (!match?.[1] || !match[2]) return null;
  return { mediaType: match[1].toLowerCase(), bytes: Buffer.from(match[2], "base64") };
}

export async function textFromOfficeFile(filename: string, mediaType: string, bytes: Buffer): Promise<string> {
  const kind = fileKind(filename, mediaType);
  const ext = extensionOf(filename);
  if (kind === "text" || kind === "sheet" && (ext === "csv" || mediaType.split(";")[0] === "text/csv")) {
    return clip(bytes.toString("utf8"));
  }
  if (kind === "word") {
    const result = await mammoth.extractRawText({ buffer: bytes });
    return clip(result.value);
  }
  if (kind === "sheet") {
    const book = new Workbook();
    await book.xlsx.load(bytes as never);
    const chunks: string[] = [];
    for (const sheet of book.worksheets) {
      chunks.push(`Hoja: ${sheet.name}`);
      let rows = 0;
      sheet.eachRow({ includeEmpty: false }, (row) => {
        if (rows >= 200) return;
        const values = Array.isArray(row.values) ? row.values.slice(1) : [];
        chunks.push(values.map((value) => cellText(value)).join("\t"));
        rows += 1;
      });
      if (rows >= 200) chunks.push("[La hoja sigue. Se muestran las primeras 200 filas.]");
    }
    return clip(chunks.join("\n"));
  }
  throw new Error(`No pude leer ${filename}.`);
}

function cellText(value: unknown): string {
  if (value == null) return "";
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return String(value);
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === "object" && "text" in value && typeof value.text === "string") return value.text;
  if (typeof value === "object" && "richText" in value && Array.isArray(value.richText)) {
    return value.richText.map((item) => (item && typeof item === "object" && "text" in item ? String(item.text) : "")).join("");
  }
  if (typeof value === "object" && "result" in value) return cellText(value.result);
  return "";
}

function clip(value: string): string {
  const clean = value.replaceAll("\u0000", "").trim();
  if (!clean) return "";
  if (clean.length <= MAX_EXTRACT_CHARS) return clean;
  return `${clean.slice(0, MAX_EXTRACT_CHARS)}\n[El archivo continúa. Se muestra el inicio.]`;
}
