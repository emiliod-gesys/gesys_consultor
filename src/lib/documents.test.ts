import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { buildDocument, documentInput } from "./documents.ts";

const { Workbook } = createRequire(import.meta.url)("exceljs") as typeof import("exceljs");

const sample = {
  formato: "pdf" as const,
  nombre: "Cuentas copia",
  titulo: "Cuentas que conviene revisar",
  introduccion: "Estas cuentas ya tienen movimientos y el archivo nuevo les cambia el nombre.",
  secciones: [
    {
      titulo: "Qué revisar",
      lineas: ["Parqueos y peajes ya tiene movimientos.", "Gastos no deducibles cambió de código."],
    },
  ],
  tabla: {
    titulo: "Cuentas",
    columnas: ["Código", "Nombre actual"],
    filas: [
      ["6103039", "Parqueos y peajes"],
      [1101003, "Caja"],
    ],
  },
};

test("un informe válido acepta números en la tabla", () => {
  const parsed = documentInput.parse(sample);
  assert.equal(parsed.tabla?.filas[1]?.[0], "1101003");
});

test("pdf, excel y word salen con contenido", async () => {
  for (const formato of ["pdf", "xlsx", "docx"] as const) {
    const file = await buildDocument({ ...sample, formato });
    assert.ok(file.bytes.byteLength > 400);
    assert.equal(file.filename.endsWith(`.${formato}`), true);
  }
  const pdf = await buildDocument({ ...sample, formato: "pdf" });
  assert.equal(Buffer.from(pdf.bytes.subarray(0, 4)).toString(), "%PDF");
  const sheet = await buildDocument({ ...sample, formato: "xlsx" });
  assert.equal(sheet.bytes[0], 0x50);
  const book = new Workbook();
  await book.xlsx.load(Buffer.from(sheet.bytes));
  const first = book.worksheets[0]?.getRow(1).getCell(1).value;
  assert.equal(first, "Cuentas que conviene revisar");
  const word = await buildDocument({ ...sample, formato: "docx" });
  assert.equal(word.bytes[0], 0x50);
});
