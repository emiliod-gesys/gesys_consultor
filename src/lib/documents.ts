import {
  BorderStyle,
  Document,
  HeadingLevel,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from "docx";
import { createRequire } from "node:module";
import { PDFDocument, StandardFonts, rgb, type PDFFont } from "pdf-lib";
import { z } from "zod";

const { Workbook } = createRequire(import.meta.url)("exceljs") as typeof import("exceljs");

const cell = z.preprocess((value) => (value == null ? "" : String(value).trim()), z.string().max(180));
const line = z.preprocess((value) => String(value ?? "").trim(), z.string().max(500));

export const documentInput = z
  .object({
    formato: z.enum(["pdf", "xlsx", "docx"]),
    nombre: z.string().trim().min(1).max(80),
    titulo: z.string().trim().min(1).max(140),
    introduccion: z.string().trim().max(1500).optional(),
    secciones: z
      .array(
        z.object({
          titulo: z.string().trim().max(140).optional(),
          lineas: z.array(line).max(30),
        }),
      )
      .max(12)
      .optional(),
    tabla: z
      .object({
        titulo: z.string().trim().max(140).optional(),
        columnas: z.array(z.string().trim().min(1).max(40)).min(1).max(8),
        filas: z.array(z.array(cell).max(8)).min(1).max(120),
      })
      .optional(),
  })
  .refine(
    (value) =>
      Boolean(value.introduccion?.trim()) ||
      (value.secciones ?? []).some((section) => section.lineas.some((item) => item.trim())) ||
      (value.tabla?.filas.length ?? 0) > 0,
    "El archivo necesita texto o una tabla.",
  );

export type DocumentInput = z.infer<typeof documentInput>;

const MEDIA = {
  pdf: "application/pdf",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
} as const;

export function documentFilename(nombre: string, formato: DocumentInput["formato"]): string {
  const stripped = nombre.replace(/\.(pdf|xlsx|docx)$/i, "");
  const ascii = stripped
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return `${ascii || "informe"}.${formato}`;
}

export async function buildDocument(
  input: DocumentInput,
): Promise<{ bytes: Uint8Array; filename: string; mediaType: string }> {
  const filename = documentFilename(input.nombre, input.formato);
  const bytes =
    input.formato === "pdf"
      ? await buildPdf(input)
      : input.formato === "xlsx"
        ? await buildSheet(input)
        : await buildWord(input);
  return { bytes, filename, mediaType: MEDIA[input.formato] };
}

function sectionsOf(input: DocumentInput): { titulo?: string; lineas: string[] }[] {
  return (input.secciones ?? [])
    .map((section) => ({
      titulo: section.titulo?.trim() || undefined,
      lineas: section.lineas.map((item) => item.trim()).filter(Boolean),
    }))
    .filter((section) => section.titulo || section.lineas.length > 0);
}

async function buildSheet(input: DocumentInput): Promise<Uint8Array> {
  const book = new Workbook();
  book.creator = "Gesys Consultor";
  const sheet = book.addWorksheet("Informe");
  const title = sheet.addRow([input.titulo]);
  title.font = { bold: true, size: 16 };
  if (input.introduccion?.trim()) sheet.addRow([input.introduccion.trim()]);
  for (const section of sectionsOf(input)) {
    sheet.addRow([]);
    if (section.titulo) {
      const heading = sheet.addRow([section.titulo]);
      heading.font = { bold: true, size: 13 };
    }
    for (const item of section.lineas) sheet.addRow([item]);
  }
  if (input.tabla) {
    sheet.addRow([]);
    if (input.tabla.titulo?.trim()) {
      const heading = sheet.addRow([input.tabla.titulo.trim()]);
      heading.font = { bold: true, size: 13 };
    }
    const header = sheet.addRow(input.tabla.columnas);
    header.font = { bold: true };
    header.eachCell((cell) => {
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE7EEF2" } };
    });
    for (const fila of input.tabla.filas) {
      sheet.addRow(input.tabla.columnas.map((_, index) => fila[index] ?? ""));
    }
    sheet.columns.forEach((column, index) => {
      const headerText = input.tabla?.columnas[index] ?? "";
      column.width = Math.min(42, Math.max(14, headerText.length + 4));
    });
  }
  const buffer = await book.xlsx.writeBuffer();
  return new Uint8Array(buffer);
}

const thinBorder = { style: BorderStyle.SINGLE, size: 4, color: "B7C4CC" };
const borders = { top: thinBorder, bottom: thinBorder, left: thinBorder, right: thinBorder };

function wordCell(text: unknown, width: number, bold = false): TableCell {
  return new TableCell({
    width: { size: width, type: WidthType.DXA },
    borders,
    children: [new Paragraph({ children: [new TextRun({ text: String(text ?? ""), bold })] })],
  });
}

async function buildWord(input: DocumentInput): Promise<Uint8Array> {
  const children: (Paragraph | Table)[] = [
    new Paragraph({ text: input.titulo, heading: HeadingLevel.HEADING_1 }),
  ];
  if (input.introduccion?.trim()) children.push(new Paragraph({ text: input.introduccion.trim() }));
  for (const section of sectionsOf(input)) {
    if (section.titulo) children.push(new Paragraph({ text: section.titulo, heading: HeadingLevel.HEADING_2 }));
    for (const item of section.lineas) children.push(new Paragraph({ text: item }));
  }
  if (input.tabla) {
    if (input.tabla.titulo?.trim()) {
      children.push(new Paragraph({ text: input.tabla.titulo.trim(), heading: HeadingLevel.HEADING_2 }));
    }
    const width = Math.floor(9000 / input.tabla.columnas.length);
    const rows = [
      new TableRow({
        tableHeader: true,
        children: input.tabla.columnas.map((column) => wordCell(column, width, true)),
      }),
      ...input.tabla.filas.map(
        (fila) =>
          new TableRow({
            children: input.tabla!.columnas.map((_, index) => wordCell(fila[index] ?? "", width)),
          }),
      ),
    ];
    children.push(new Table({ width: { size: 9000, type: WidthType.DXA }, rows }));
  }
  const document = new Document({
    creator: "Gesys Consultor",
    title: input.titulo,
    sections: [{ children }],
  });
  return new Uint8Array(await Packer.toBuffer(document));
}

function pdfSafe(text: unknown): string {
  return String(text ?? "")
    .replaceAll("“", "\"")
    .replaceAll("”", "\"")
    .replaceAll("‘", "'")
    .replaceAll("’", "'")
    .replaceAll("—", "-")
    .replaceAll("–", "-")
    .replaceAll("•", "-")
    .replace(/[^\u0000-\u00ff]/g, "");
}

function wrapLine(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const words = pdfSafe(text).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [""];
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const pieces = font.widthOfTextAtSize(word, size) > maxWidth ? breakWord(word, font, size, maxWidth) : [word];
    for (const piece of pieces) {
      const next = current ? `${current} ${piece}` : piece;
      if (font.widthOfTextAtSize(next, size) <= maxWidth) current = next;
      else {
        if (current) lines.push(current);
        current = piece;
      }
    }
  }
  if (current) lines.push(current);
  return lines;
}

function breakWord(word: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const pieces: string[] = [];
  let current = "";
  for (const char of word) {
    const next = current + char;
    if (font.widthOfTextAtSize(next, size) <= maxWidth) current = next;
    else {
      if (current) pieces.push(current);
      current = char;
    }
  }
  if (current) pieces.push(current);
  return pieces;
}

async function buildPdf(input: DocumentInput): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(pdfSafe(input.titulo));
  pdf.setAuthor("Gesys Consultor");
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const margin = 48;
  let page = pdf.addPage([595.28, 841.89]);
  let cursor = page.getHeight() - margin;

  function freshPage() {
    page = pdf.addPage([595.28, 841.89]);
    cursor = page.getHeight() - margin;
  }

  function room(height: number) {
    if (cursor - height < margin) freshPage();
  }

  function write(text: string, size: number, face: PDFFont, gap = 4) {
    const contentWidth = page.getWidth() - margin * 2;
    for (const lineText of wrapLine(text, face, size, contentWidth)) {
      room(size + gap);
      page.drawText(lineText, {
        x: margin,
        y: cursor - size,
        size,
        font: face,
        color: rgb(0.08, 0.1, 0.12),
      });
      cursor -= size + gap;
    }
  }

  write(input.titulo, 16, bold, 10);
  if (input.introduccion?.trim()) write(input.introduccion.trim(), 11, font, 6);
  for (const section of sectionsOf(input)) {
    cursor -= 6;
    if (section.titulo) write(section.titulo, 13, bold, 5);
    for (const item of section.lineas) write(item, 11, font, 3);
  }
  if (input.tabla) {
    cursor -= 8;
    if (input.tabla.titulo?.trim()) write(input.tabla.titulo.trim(), 13, bold, 6);
    drawTable(input.tabla.columnas, input.tabla.filas);
  }

  function drawTable(columns: string[], rows: string[][]) {
    const contentWidth = page.getWidth() - margin * 2;
    const colWidth = contentWidth / columns.length;
    const size = columns.length > 5 ? 8 : 9;
    paintRow(columns, true);
    for (const row of rows) paintRow(columns.map((_, index) => row[index] ?? ""), false);

    function paintRow(cells: string[], header: boolean) {
      const face = header ? bold : font;
      const wrapped = cells.map((value) => wrapLine(value || " ", face, size, colWidth - 8));
      const rowHeight = Math.max(...wrapped.map((lines) => lines.length), 1) * (size + 2) + 8;
      room(rowHeight);
      const top = cursor;
      if (header) {
        page.drawRectangle({
          x: margin,
          y: top - rowHeight,
          width: contentWidth,
          height: rowHeight,
          color: rgb(0.91, 0.94, 0.95),
        });
      }
      page.drawRectangle({
        x: margin,
        y: top - rowHeight,
        width: contentWidth,
        height: rowHeight,
        borderColor: rgb(0.72, 0.78, 0.82),
        borderWidth: 0.4,
      });
      wrapped.forEach((lines, index) => {
        let lineY = top - 4 - size;
        for (const lineText of lines) {
          page.drawText(lineText, {
            x: margin + index * colWidth + 4,
            y: lineY,
            size,
            font: face,
            color: rgb(0.08, 0.1, 0.12),
          });
          lineY -= size + 2;
        }
      });
      cursor = top - rowHeight;
    }
  }

  return pdf.save();
}
