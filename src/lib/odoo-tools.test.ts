import { validateUIMessages, type UIMessage } from "ai";
import assert from "node:assert/strict";
import test from "node:test";
import { createOdooTools, describeMutation, mutationApproval } from "./odoo-tools.ts";

test("un mensaje de texto pasa la validación de herramientas", async () => {
  const tools = createOdooTools({
    version: "test",
    uid: 1,
    execute: async () => [],
  });
  const messages: UIMessage[] = [
    { id: "m1", role: "user", parts: [{ type: "text", text: "¿Cuántos pedidos hay?" }] },
  ];
  const validated = await validateUIMessages({ messages, tools });
  assert.equal(validated.length, 1);
  assert.equal(validated[0]?.role, "user");
});

test("crear, borrar y publicar describen el cambio y piden autorización", () => {
  const create = {
    model: "res.partner",
    values: { name: "Panavisión" },
    resumen: "Crear el contacto Panavisión.",
  };
  const description = describeMutation("odoo_create", create);
  assert.match(description, /res\.partner/);
  assert.match(description, /name="Panavisión"/);
  assert.equal(mutationApproval("odoo_search_read", create), undefined);
  assert.equal(mutationApproval("odoo_unlink", { model: "sale.order", ids: [4], resumen: "Borrar el pedido 4." })?.type, "user-approval");
  const write = {
    model: "res.users",
    ids: [6],
    values: { groups_id: [[4, 15]] },
    resumen: "Agregar Permisos de acceso al usuario conta6.",
  };
  assert.match(describeMutation("odoo_write", write), /groups_id/);
  assert.equal(mutationApproval("odoo_write", write)?.type, "user-approval");
});

test("crear llama a Odoo con el método create", async () => {
  const calls: string[] = [];
  const tools = createOdooTools({
    version: "test",
    uid: 1,
    execute: async (_model, method) => {
      calls.push(method);
      return 17;
    },
  });
  const result = await tools.odoo_create.execute!(
    { model: "res.partner", values: { name: "Panavisión" }, resumen: "Crear el contacto Panavisión." },
    { toolCallId: "call-1", messages: [], abortSignal: new AbortController().signal },
  );
  assert.deepEqual(calls, ["create"]);
  assert.equal(result.ok, true);
  if (result.ok) assert.equal(result.id, 17);
});

test("editar llama a Odoo con el método write", async () => {
  const calls: { method: string; args: unknown[] }[] = [];
  const tools = createOdooTools({
    version: "test",
    uid: 1,
    execute: async (_model, method, args) => {
      calls.push({ method, args });
      return true;
    },
  });
  const result = await tools.odoo_write.execute!(
    {
      model: "res.users",
      ids: [6],
      values: { groups_id: [[4, 15]] },
      resumen: "Agregar Permisos de acceso al usuario conta6.",
    },
    { toolCallId: "call-write", messages: [], abortSignal: new AbortController().signal },
  );
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.method, "write");
  assert.deepEqual(calls[0]?.args, [[6], { groups_id: [[4, 15]] }]);
  assert.equal(result.ok, true);
  if (result.ok) assert.equal(result.updated, true);
});

test("leer más de 40 productos no se rechaza y parte la consulta", async () => {
  const batches: number[][] = [];
  const tools = createOdooTools({
    version: "test",
    uid: 1,
    execute: async (_model, method, args) => {
      const requested = Array.isArray(args[0]) ? (args[0] as number[]) : [];
      if (method === "read") batches.push(requested.slice());
      return requested.map((id) => ({ id }));
    },
  });
  const ids = Array.from({ length: 90 }, (_, index) => index + 1);
  const result = await tools.odoo_read.execute!(
    { model: "product.product", ids, fields: ["name", "standard_price"] },
    { toolCallId: "call-2", messages: [], abortSignal: new AbortController().signal },
  );
  assert.equal(result.ok, true);
  assert.deepEqual(
    batches.map((batch) => batch.length),
    [80, 10],
  );
  if (result.ok) assert.equal(result.count, 90);
});

test("un plan suma mil productos y combina el saldo de la cuenta", async () => {
  const calls: { model: string; offset: number }[] = [];
  const products = Array.from({ length: 1000 }, (_, index) => ({
    id: index + 1,
    qty_available: 2,
    standard_price: index === 999 ? 9 : 3.5,
    display_name: `Producto ${index + 1}`,
  }));
  const lines = [
    { id: 1, balance: 100 },
    { id: 2, balance: 40.5 },
    { id: 3, balance: 10 },
  ];
  const tools = createOdooTools({
    version: "test",
    uid: 1,
    execute: async (model, method, _args, kwargs) => {
      assert.equal(method, "search_read");
      const offset = Number(kwargs.offset ?? 0);
      const limit = Number(kwargs.limit ?? 0);
      calls.push({ model, offset });
      const source = model === "product.product" ? products : lines;
      return source.slice(offset, offset + limit);
    },
  });
  const result = await tools.odoo_plan.execute!(
    {
      consultas: [
        {
          titulo: "Existencias a costo",
          model: "product.product",
          domain: [["qty_available", ">", 0]],
          sumar: ["qty_available", "standard_price"],
          multiplicar: ["qty_available", "standard_price"],
          etiqueta: "display_name",
        },
        {
          titulo: "Cuenta de inventario",
          model: "account.move.line",
          domain: [["account_id", "=", 12]],
          sumar: ["balance"],
        },
      ],
    },
    { toolCallId: "call-plan", messages: [], abortSignal: new AbortController().signal },
  );
  assert.equal(result.ok, true);
  if (!result.ok || !result.consultas[0] || !result.consultas[1]) return;
  assert.equal(result.completo, true);
  assert.equal(result.consultas[0].filas, 1000);
  assert.equal(result.consultas[0].sumas.qty_available, 2000);
  assert.equal(result.consultas[0].sumas.standard_price, 3505.5);
  assert.equal(result.consultas[0].multiplicacion?.total, 7011);
  assert.equal(result.consultas[0].mayores[0]?.nombre, "Producto 1000");
  assert.equal(result.consultas[0].mayores[0]?.valor, 18);
  assert.equal(result.consultas[0].mayores.length <= 8, true);
  assert.equal(result.consultas[1].filas, 3);
  assert.equal(result.consultas[1].sumas.balance, 150.5);
  assert.deepEqual(
    calls.filter((call) => call.model === "product.product").map((call) => call.offset),
    [0, 400, 800],
  );
  assert.equal(mutationApproval("odoo_plan", {}), undefined);
});

test("un plan de más de 20000 filas deja el total parcial", async () => {
  const tools = createOdooTools({
    version: "test",
    uid: 1,
    execute: async (_model, _method, _args, kwargs) => {
      const offset = Number(kwargs.offset ?? 0);
      const limit = Number(kwargs.limit ?? 0);
      return Array.from({ length: Math.max(0, Math.min(limit, 20_001 - offset)) }, (_, index) => ({
        id: offset + index + 1,
        qty_available: 1,
        standard_price: 1,
      }));
    },
  });
  const result = await tools.odoo_plan.execute!(
    {
      consultas: [
        {
          titulo: "Inventario grande",
          model: "product.product",
          sumar: ["qty_available", "standard_price"],
          multiplicar: ["qty_available", "standard_price"],
        },
      ],
    },
    { toolCallId: "call-plan-cap", messages: [], abortSignal: new AbortController().signal },
  );
  assert.equal(result.ok, true);
  if (!result.ok || !result.consultas[0]) return;
  assert.equal(result.completo, false);
  assert.equal(result.consultas[0].filas, 20_000);
  assert.equal(result.consultas[0].multiplicacion?.total, 20_000);
});

test("un plan no lee un campo sensible", async () => {
  let calls = 0;
  const tools = createOdooTools({
    version: "test",
    uid: 1,
    execute: async () => {
      calls += 1;
      return [];
    },
  });
  const result = await tools.odoo_plan.execute!(
    { consultas: [{ titulo: "Claves", model: "res.users", sumar: ["password"] }] },
    { toolCallId: "call-plan-secret", messages: [], abortSignal: new AbortController().signal },
  );
  assert.equal(result.ok, false);
  assert.equal(calls, 0);
});
