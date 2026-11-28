import assert from "node:assert/strict";
import test from "node:test";
import type { UIMessage } from "ai";
import { messagesForStorage, prepareMessagesForModel } from "./messages.ts";

test("un csv adjunto llega al modelo como texto", async () => {
  const csv = Buffer.from("cuenta,saldo\nCaja,10\n").toString("base64");
  const messages: UIMessage[] = [
    {
      id: "m1",
      role: "user",
      parts: [
        { type: "text", text: "Revisa este archivo." },
        {
          type: "file",
          mediaType: "text/csv",
          filename: "cuentas.csv",
          url: `data:text/csv;base64,${csv}`,
        },
      ],
    },
  ];
  const prepared = await prepareMessagesForModel(messages);
  const text = prepared[0]?.parts.map((part) => (part.type === "text" ? part.text : "")).join("\n");
  assert.match(text, /Caja/);
  const stored = messagesForStorage(messages);
  const storedText = JSON.stringify(stored);
  assert.equal(storedText.includes("base64"), false);
  assert.match(storedText, /cuentas\.csv/);
});

test("un tipo desconocido se rechaza", async () => {
  const messages: UIMessage[] = [
    {
      id: "m1",
      role: "user",
      parts: [
        {
          type: "file",
          mediaType: "application/zip",
          filename: "datos.zip",
          url: "data:application/zip;base64,UEsDBA==",
        },
      ],
    },
  ];
  await assert.rejects(() => prepareMessagesForModel(messages), /Excel/);
});
