import type { UIMessage } from "ai";
import {
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENT_TOTAL_BYTES,
  MAX_ATTACHMENTS,
  fileKind,
  mediaTypeFor,
} from "./file-kinds";
import { decodeDataUrl, textFromOfficeFile } from "./office-text";

const FINISHED_TOOL = new Set([
  "output-available",
  "output-error",
  "output-denied",
  "approval-requested",
  "approval-responded",
]);

export function settleInterruptedTools(messages: UIMessage[]): UIMessage[] {
  return messages.map((message) => {
    const parts: UIMessage["parts"] = [];
    let interrupted = false;
    for (const part of message.parts) {
      const tool = part.type.startsWith("tool-") || part.type === "dynamic-tool";
      const state = tool && "state" in part ? String(part.state) : "";
      if (tool && !FINISHED_TOOL.has(state)) {
        interrupted = true;
        continue;
      }
      parts.push(part);
    }
    if (interrupted) {
      parts.push({ type: "text", text: "La consulta anterior se interrumpió antes de terminar." });
    }
    return { ...message, parts };
  });
}

export async function prepareMessagesForModel(messages: UIMessage[]): Promise<UIMessage[]> {
  if (!Array.isArray(messages) || messages.length === 0) {
    throw new Error("Escribe una consulta.");
  }
  if (messages.length > 40) {
    throw new Error("La conversación es demasiado larga. Empieza una nueva.");
  }

  const recent = settleInterruptedTools(messages).slice(-24);
  let lastUserIndex = -1;
  for (let index = recent.length - 1; index >= 0; index -= 1) {
    if (recent[index]?.role === "user") {
      lastUserIndex = index;
      break;
    }
  }
  if (lastUserIndex < 0) throw new Error("Escribe una consulta.");

  let files = 0;
  let totalBytes = 0;
  const prepared: UIMessage[] = [];
  for (let index = 0; index < recent.length; index += 1) {
    const message = recent[index];
    if (!message) continue;
    const parts: UIMessage["parts"] = [];
    for (const part of message.parts) {
      if (part.type !== "file") {
        parts.push(part);
        continue;
      }
      const name = part.filename?.trim() || "archivo";
      if (index !== lastUserIndex) {
        parts.push({ type: "text", text: `[Archivo adjunto en un mensaje anterior: ${name}]` });
        continue;
      }
      files += 1;
      if (files > MAX_ATTACHMENTS) throw new Error("Puedes adjuntar hasta 4 archivos.");
      const kind = fileKind(name, part.mediaType ?? "");
      if (!kind) {
        throw new Error("Adjunta una imagen, un PDF, un Excel (.xlsx), un Word (.docx) o un texto.");
      }
      const decoded = decodeDataUrl(part.url ?? "");
      if (!decoded) throw new Error("El archivo tiene que ir adjunto al mensaje.");
      if (decoded.bytes.length > MAX_ATTACHMENT_BYTES) throw new Error("Un archivo supera 1,2 MB.");
      totalBytes += decoded.bytes.length;
      if (totalBytes > MAX_ATTACHMENT_TOTAL_BYTES) throw new Error("Los archivos juntos superan 2,5 MB.");
      if (kind === "image" || kind === "pdf") {
        const mediaType = mediaTypeFor(name, part.mediaType || decoded.mediaType) ?? decoded.mediaType;
        parts.push({ ...part, mediaType, filename: name });
        continue;
      }
      const extracted = await textFromOfficeFile(name, part.mediaType || decoded.mediaType, decoded.bytes);
      if (!extracted) throw new Error(`No pude leer ${name}.`);
      parts.push({ type: "text", text: `Archivo adjunto ${name}:\n${extracted}` });
    }
    prepared.push({ ...message, parts });
  }
  return prepared;
}

export function messagesForStorage(messages: UIMessage[]): UIMessage[] {
  const stored = messages.slice(-40).map((message) => {
    const parts: UIMessage["parts"] = [];
    for (const part of message.parts) {
      if (part.type !== "file") {
        parts.push(part);
        continue;
      }
      const name = part.filename ? `: ${part.filename}` : "";
      parts.push({ type: "text", text: `[Archivo adjunto${name}]` });
    }
    return { ...message, parts };
  });

  while (JSON.stringify(stored).length > 1_200_000 && stored.length > 2) {
    stored.shift();
  }
  return stored;
}

export function parseTranscript(value: unknown): UIMessage[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is UIMessage => {
    if (!item || typeof item !== "object") return false;
    const message = item as Partial<UIMessage>;
    return (
      typeof message.id === "string" &&
      (message.role === "user" || message.role === "assistant") &&
      Array.isArray(message.parts)
    );
  });
}
