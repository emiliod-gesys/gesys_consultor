import { requireApiUser } from "@/lib/auth";
import { buildDocument, documentFilename, documentInput } from "@/lib/documents";

export const maxDuration = 60;

function text(message: string, status: number): Response {
  return new Response(message, {
    status,
    headers: { "content-type": "text/plain; charset=utf-8" },
  });
}

function contentDisposition(filename: string): string {
  const ascii = filename.replace(/[^\x20-\x7e]/g, "");
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
}

export async function POST(request: Request) {
  const denied = await requireApiUser();
  if (denied) return denied;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return text("No se pudo leer el archivo pedido.", 400);
  }

  const parsed = documentInput.safeParse(body);
  if (!parsed.success) return text("Ese archivo no tiene un contenido válido.", 400);

  try {
    const file = await buildDocument(parsed.data);
    return new Response(Buffer.from(file.bytes), {
      headers: {
        "content-type": file.mediaType,
        "content-disposition": contentDisposition(file.filename || documentFilename(parsed.data.nombre, parsed.data.formato)),
        "cache-control": "no-store",
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "No se pudo crear el archivo.";
    console.error("documento", message.slice(0, 300));
    return text("No se pudo crear el archivo.", 500);
  }
}
