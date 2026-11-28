import assert from "node:assert/strict";
import test from "node:test";
import { copyText, parseProse } from "./prose.ts";

const sample = `2. **Cuentas existentes marcadas como \`copia\` o faltantes que ya tienen movimientos:**

**Cuentas de gastos con choque directo de código:**

* \`6103039\` hoy es *Parqueos y peajes (copia)* (con movimientos).

3. **Cuentas técnicas de conciliación bancaria:**
* Conservar los códigos dedicados.`;

test("el texto con asteriscos se lee como lista y énfasis", () => {
  const blocks = parseProse(sample);
  assert.equal(blocks[0]?.kind, "ol");
  assert.equal(blocks[1]?.kind, "p");
  assert.equal(blocks[2]?.kind, "ul");
  const plain = copyText(sample);
  assert.equal(plain.includes("**"), false);
  assert.equal(plain.includes("`"), false);
  assert.match(plain, /1\. Cuentas existentes/);
  assert.match(plain, /- 6103039 hoy es Parqueos/);
});

test("una tabla se copia con columnas separadas por tabulador", () => {
  const plain = copyText("| Producto | Costo |\n| --- | --- |\n| Aro | 120 |");
  assert.equal(plain.includes("|"), false);
  assert.equal(plain, "Producto\tCosto\nAro\t120");
});

test("un párrafo llano se queda en una frase", () => {
  const plain = copyText("Hay 12 facturas vencidas. Conviene revisarlas esta semana.");
  assert.equal(plain, "Hay 12 facturas vencidas. Conviene revisarlas esta semana.");
});
