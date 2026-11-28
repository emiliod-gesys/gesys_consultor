import { tool } from "ai";
import { documentInput } from "./documents";

export function createDocumentTools() {
  return {
    entregar_archivo: tool({
      description:
        "Prepara un PDF, un Excel o un Word para descargar. Úsalo cuando pidan un archivo, un informe o una hoja de cálculo. Escribe el contenido en lenguaje llano, sin nombres internos de Odoo.",
      inputSchema: documentInput,
      execute: async ({ formato, nombre, titulo }) => ({
        ok: true as const,
        formato,
        nombre,
        titulo,
      }),
    }),
  };
}
