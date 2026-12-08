"use client";

import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, lastAssistantMessageIsCompleteWithApprovalResponses, type UIMessage } from "ai";
import { useEffect, useMemo, useRef, useState } from "react";
import { clearConversation } from "@/app/actions";
import {
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENT_TOTAL_BYTES,
  MAX_ATTACHMENTS,
  extensionOf,
  fileKind,
  typedFile,
} from "@/lib/file-kinds";
import { hostOf } from "@/lib/format";
import { copyText } from "@/lib/prose";
import type { ClientSummary, EnvironmentName, EnvironmentSummary } from "@/lib/types";
import { environmentLabel } from "@/lib/types";
import { Prose } from "@/components/prose";
import { Button } from "@/components/ui";

type Attachment = {
  id: string;
  file: File;
  url: string;
};

export function ChatThread({
  client,
  environment,
  configured,
  initialMessages,
  modelReady,
}: {
  client: ClientSummary;
  environment: EnvironmentName;
  configured: EnvironmentSummary;
  initialMessages: UIMessage[];
  modelReady: boolean;
}) {
  const transport = useMemo(
    () =>
      new DefaultChatTransport({
        api: "/api/chat",
        body: {
          clientId: client.id,
          environment,
          confirmProduction: environment === "production",
        },
      }),
    [client.id, environment],
  );
  const { messages, sendMessage, setMessages, status, stop, error, regenerate, clearError, addToolApprovalResponse } =
    useChat({
      id: `${client.id}:${environment}`,
      messages: initialMessages,
      transport,
      sendAutomaticallyWhen: lastAssistantMessageIsCompleteWithApprovalResponses,
    });
  const [input, setInput] = useState("");
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [clearing, setClearing] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const attachmentsRef = useRef(attachments);
  const busy = status === "submitted" || status === "streaming";
  const pendingApproval = findPendingApproval(messages);

  useEffect(() => {
    attachmentsRef.current = attachments;
  }, [attachments]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [messages, status]);

  useEffect(() => {
    return () => {
      for (const item of attachmentsRef.current) URL.revokeObjectURL(item.url);
    };
  }, []);

  function addFiles(incoming: File[]) {
    const accepted: File[] = [];
    let nextNotice: string | null = null;
    for (const file of incoming) {
      const ext = extensionOf(file.name);
      if (ext === "xls" || ext === "doc") {
        nextNotice = "Ese formato es antiguo. Guárdalo como .xlsx o .docx.";
        continue;
      }
      if (!fileKind(file.name, file.type)) {
        nextNotice = "Adjunta una imagen, un PDF, un Excel (.xlsx), un Word (.docx) o un texto.";
        continue;
      }
      if (file.size > MAX_ATTACHMENT_BYTES) {
        nextNotice = "Cada archivo debe pesar menos de 1,2 MB.";
        continue;
      }
      accepted.push(typedFile(file));
    }
    const room = Math.max(MAX_ATTACHMENTS - attachmentsRef.current.length, 0);
    let bytes = attachmentsRef.current.reduce((sum, item) => sum + item.file.size, 0);
    const sized: File[] = [];
    for (const file of accepted) {
      if (sized.length >= room) {
        nextNotice = "Puedes adjuntar hasta 4 archivos.";
        break;
      }
      if (bytes + file.size > MAX_ATTACHMENT_TOTAL_BYTES) {
        nextNotice = "Los archivos juntos superan 2,5 MB.";
        break;
      }
      sized.push(file);
      bytes += file.size;
    }
    setNotice(nextNotice);
    const added = sized.map((file) => ({
      id: crypto.randomUUID(),
      file,
      url: URL.createObjectURL(file),
    }));
    if (added.length === 0) return;
    setAttachments((current) => [...current, ...added]);
  }

  function removeAttachment(id: string) {
    setAttachments((current) => {
      const target = current.find((item) => item.id === id);
      if (target) URL.revokeObjectURL(target.url);
      return current.filter((item) => item.id !== id);
    });
  }

  function deliver(confirmProduction: boolean) {
    const text = input.trim();
    const files = attachments.map((item) => item.file);
    if (!text && files.length === 0) return;
    const transfer = new DataTransfer();
    for (const file of files) transfer.items.add(file);
    void sendMessage(
      {
        text: text || "Revisa los archivos adjuntos.",
        files: transfer.files.length > 0 ? transfer.files : undefined,
      },
      { body: { clientId: client.id, environment, confirmProduction } },
    );
    setInput("");
    if (composerRef.current) composerRef.current.style.height = "auto";
    for (const item of attachments) URL.revokeObjectURL(item.url);
    setAttachments([]);
    setNotice(null);
  }

  function requestSend() {
    if (busy) return;
    if (!input.trim() && attachments.length === 0) return;
    if (environment === "production") {
      dialogRef.current?.showModal();
      return;
    }
    deliver(false);
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-0 flex-1 basis-0 flex-col gap-3 overflow-y-auto overscroll-contain pr-1" aria-live="polite">
        {messages.length === 0 ? (
          <p className="px-1 py-2 text-sm text-muted">
            Pregunta sobre {environmentLabel(environment).toLowerCase()}. Puedes adjuntar una captura, un PDF, un
            Excel o un Word. La respuesta sale de {hostOf(configured.baseUrl)}.
          </p>
        ) : null}

        {messages.map((message) => (
          <MessageView key={message.id} message={message} />
        ))}

        {busy ? (
          <p className="flex items-center gap-2 text-sm text-muted">
            <span className="status-pulse inline-block size-2 animate-pulse rounded-full bg-teal" />
            {status === "submitted" ? "Consultando…" : "Respondiendo…"}
          </p>
        ) : null}
        {error ? (
          <div role="alert" className="rounded-3xl border border-danger/40 px-4 py-3 text-sm text-danger">
            <p>{readableError(error)}</p>
            <Button className="mt-3" variant="ghost" onClick={() => regenerate()}>
              Reintentar
            </Button>
          </div>
        ) : null}
        <div ref={endRef} />
      </div>

      {pendingApproval ? (
        <div className="mt-2 shrink-0 rounded-2xl border border-teal/40 bg-ink px-3 py-3 text-sm leading-6" role="alertdialog" aria-label="Autorizar cambio en Odoo">
          <p className="text-[0.68rem] tracking-[0.16em] text-teal">AUTORIZACIÓN</p>
          <p className="mt-1 whitespace-pre-wrap">{pendingApproval.reason}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button onClick={() => addToolApprovalResponse({ id: pendingApproval.id, approved: true, reason: "Autorizado por la persona." })}>
              Autorizar
            </Button>
            <Button variant="ghost" onClick={() => addToolApprovalResponse({ id: pendingApproval.id, approved: false, reason: "Cancelado por la persona." })}>
              Cancelar
            </Button>
          </div>
        </div>
      ) : null}

      <form
        className="mt-1 shrink-0 rounded-2xl border border-line bg-panel p-1.5 pb-[max(0.375rem,env(safe-area-inset-bottom))] sm:p-2"
        onSubmit={(event) => {
          event.preventDefault();
          requestSend();
        }}
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => {
          event.preventDefault();
          addFiles(Array.from(event.dataTransfer.files));
        }}
      >
        {attachments.length > 0 ? (
          <ul className="mb-2 flex flex-wrap gap-2">
            {attachments.map((item) => {
              const image = item.file.type.startsWith("image/");
              return (
                <li key={item.id} className="relative">
                  {image ? (
                    // Las vistas previas salen de archivos locales del usuario.
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={item.url} alt={item.file.name} className="h-16 w-16 rounded-2xl object-cover" />
                  ) : (
                    <span className="flex h-10 max-w-48 items-center rounded-2xl border border-line bg-ink px-3 text-xs">
                      <span className="truncate">{item.file.name}</span>
                    </span>
                  )}
                  <button
                    type="button"
                    className="absolute -top-2 -right-2 flex size-6 items-center justify-center rounded-full bg-ink text-xs"
                    aria-label={`Quitar ${item.file.name}`}
                    onClick={() => removeAttachment(item.id)}
                  >
                    ×
                  </button>
                </li>
              );
            })}
          </ul>
        ) : null}

        <div className="flex items-end gap-1.5">
          <textarea
            ref={composerRef}
            rows={1}
            className="max-h-28 min-h-11 w-full flex-1 resize-none rounded-2xl border border-line bg-ink px-3 py-2 text-base leading-6 text-paper outline-none placeholder:text-muted/70"
            value={input}
            placeholder={environment === "production" ? "Pregunta sobre producción." : "Pregunta o adjunta un archivo."}
            onChange={(event) => {
              setInput(event.target.value);
              const field = event.currentTarget;
              field.style.height = "auto";
              field.style.height = `${Math.min(field.scrollHeight, 112)}px`;
            }}
            onPaste={(event) => {
              const files = Array.from(event.clipboardData.files);
              if (files.length === 0) return;
              event.preventDefault();
              addFiles(files);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                requestSend();
              }
            }}
          />
          <div className="flex shrink-0 gap-1.5">
            <Button variant="ghost" className="px-3" onClick={() => fileRef.current?.click()}>
              Archivo
            </Button>
            {busy ? (
              <Button variant="steel" onClick={() => stop()}>
                Detener
              </Button>
            ) : (
              <Button type="submit" variant={environment === "production" ? "steel" : "solid"}>
                Enviar
              </Button>
            )}
          </div>
        </div>
        <input
          ref={fileRef}
          className="sr-only"
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif,.pdf,.xlsx,.csv,.docx,.txt,application/pdf,text/csv,text/plain"
          multiple
          onChange={(event) => {
            addFiles(Array.from(event.target.files ?? []));
            event.target.value = "";
          }}
        />
        <div className="mt-1 flex items-center justify-between gap-3">
          <p className="text-[0.7rem] text-muted">
            {modelReady ? "PDF, Excel, Word o imagen. Hasta 4." : "Falta GEMINI_API_KEY para responder."}
          </p>
          <button
            type="button"
            className="shrink-0 text-[0.7rem] text-muted underline-offset-2 hover:underline disabled:opacity-40"
            disabled={clearing || busy || messages.length === 0}
            onClick={() => {
              setClearing(true);
              void clearConversation(client.id, environment)
                .then((result) => {
                  if (result.ok) {
                    setMessages([]);
                    clearError();
                  } else setNotice(result.error);
                })
                .finally(() => setClearing(false));
            }}
          >
            Nueva conversación
          </button>
        </div>
        {notice ? <p className="mt-1 text-xs text-danger">{notice}</p> : null}
      </form>

      {environment === "production" ? (
      <dialog ref={dialogRef} className="confirm-dialog" aria-labelledby="production-confirm-title">
        <div className="rounded-[1.7rem] border border-steel/40 bg-panel p-5">
          <h2 id="production-confirm-title" className="font-display text-3xl">Confirmar consulta en producción</h2>
          <p className="mt-3 text-sm text-muted">
            Esta pregunta se enviará a la base de producción de {client.name} ({hostOf(configured.baseUrl)}). Si
            propone crear, editar, borrar o publicar, verás otra autorización con el detalle antes de que ocurra.
          </p>
          <p className="mt-3 line-clamp-4 text-sm">{input || "La consulta incluye archivos."}</p>
          <div className="mt-5 flex flex-wrap gap-2">
            <Button variant="ghost" onClick={() => dialogRef.current?.close()}>
              Cancelar
            </Button>
            <Button
              variant="steel"
              onClick={() => {
                dialogRef.current?.close();
                deliver(true);
              }}
            >
              Consultar producción
            </Button>
          </div>
        </div>
      </dialog>
      ) : null}
    </div>
  );
}

function MessageView({ message }: { message: UIMessage }) {
  const mine = message.role === "user";
  return (
    <article className={`flex ${mine ? "justify-end" : "justify-start"}`}>
      <div
        className={`rounded-2xl px-3 py-2.5 sm:px-4 sm:py-3 ${mine ? "max-w-[85%] bg-teal-deep text-paper" : "w-full bg-panel-2"}`}
      >
        <div className="mb-1 flex items-center justify-between gap-2">
          <p className="text-[0.68rem] tracking-[0.16em] text-muted">{mine ? "TÚ" : "GESYS"}</p>
          {mine ? null : <CopyButton message={message} />}
        </div>
        <div className="flex flex-col gap-2 text-[0.95rem] leading-6 sm:text-base sm:leading-7">
          {message.parts.map((part, index) => (
            <PartView key={`${message.id}-${index}`} part={part} mine={mine} />
          ))}
        </div>
      </div>
    </article>
  );
}

function PartView({ part, mine }: { part: UIMessage["parts"][number]; mine: boolean }) {
  if (part.type === "text") {
    if (mine) return <p className="whitespace-pre-wrap break-words">{part.text}</p>;
    return <Prose text={part.text} />;
  }
  if (part.type === "file" && !part.mediaType?.startsWith("image/")) {
    return <p className="text-sm text-muted">{part.filename || "Archivo adjunto"}</p>;
  }
  if (part.type === "file" && part.mediaType?.startsWith("image/") && part.url.startsWith("data:image/")) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={part.url}
        alt={part.filename || "Imagen adjunta"}
        className="max-h-56 rounded-2xl object-contain"
      />
    );
  }
  if (part.type === "reasoning") {
    const text = "text" in part && typeof part.text === "string" ? part.text : "";
    if (!text) return null;
    return (
      <details className="text-sm text-muted">
        <summary>Razonamiento</summary>
        <div className="mt-2">
          <Prose text={text} />
        </div>
      </details>
    );
  }
  if (part.type.startsWith("tool-")) {
    return <ToolPart part={part} />;
  }
  return null;
}

function ToolPart({ part }: { part: UIMessage["parts"][number] }) {
  const toolPart = part as {
    type: string;
    state?: string;
    input?: {
      model?: string;
      resumen?: string;
      ids?: number[];
      values?: Record<string, unknown>;
      consultas?: { titulo?: string; model?: string }[];
      formato?: "pdf" | "xlsx" | "docx";
      nombre?: string;
      titulo?: string;
      introduccion?: string;
      secciones?: { titulo?: string; lineas: string[] }[];
      tabla?: { titulo?: string; columnas: string[]; filas: string[][] };
    };
    output?: {
      error?: string;
      count?: number;
      id?: number;
      deleted?: boolean;
      publishedBy?: string;
      updated?: boolean;
      ok?: boolean;
      consultas?: { filas?: number; completo?: boolean }[];
    };
    errorText?: string;
    approval?: { id: string; isAutomatic?: boolean; approved?: boolean; requestReason?: string };
  };
  const name = part.type.slice("tool-".length);
  if (name === "entregar_archivo") {
    if (toolPart.state === "output-available" && toolPart.output?.ok && toolPart.input?.formato && toolPart.input.titulo) {
      return <DocumentCard input={toolPart.input} />;
    }
    return (
      <p className="rounded-2xl border border-line px-3 py-2 text-xs text-muted">
        {toolPart.errorText || toolPart.output?.error ? "No se pudo preparar el archivo." : "Preparando el archivo…"}
      </p>
    );
  }
  const mutating = name === "odoo_create" || name === "odoo_write" || name === "odoo_unlink" || name === "odoo_publish";
  const waiting = toolPart.state === "approval-requested" && toolPart.approval && !toolPart.approval.isAutomatic;
  if (mutating && waiting) {
    return (
      <p className="rounded-2xl border border-teal/30 px-3 py-2 text-xs text-teal">
        Esperando autorización.
      </p>
    );
  }
  if (mutating && toolPart.state === "approval-responded") {
    return (
      <p className="rounded-2xl border border-line px-3 py-2 text-xs text-muted">
        {toolPart.approval?.approved ? "Autorizado. Aplicando el cambio…" : "Cambio cancelado."}
      </p>
    );
  }
  const label = toolLabel(part.type);
  const model = toolPart.input?.model;
  const planTitles = toolPart.input?.consultas
    ?.map((item) => item.titulo)
    .filter((item): item is string => Boolean(item))
    .slice(0, 2)
    .join(" · ");
  const planRows = toolPart.output?.consultas?.reduce((sum, item) => sum + (item.filas ?? 0), 0);
  const planPartial = toolPart.output?.consultas?.some((item) => item.completo === false);
  const detail =
    toolPart.errorText ||
    toolPart.output?.error ||
    (toolPart.output?.consultas ? `${planRows ?? 0} filas${planPartial ? ", parcial" : ""}` : "") ||
    (typeof toolPart.output?.count === "number" ? `${toolPart.output.count} filas` : "") ||
    (typeof toolPart.output?.id === "number" ? `id ${toolPart.output.id}` : "") ||
    (toolPart.output?.deleted ? "borrado" : "") ||
    (toolPart.output?.updated ? "actualizado" : "") ||
    (toolPart.output?.publishedBy ? `publicado vía ${toolPart.output.publishedBy}` : "");
  const running = toolPart.state === "input-streaming" || toolPart.state === "input-available";
  return (
    <p className="rounded-2xl border border-line px-3 py-2 text-xs leading-5 text-muted">
      {running ? "Consultando" : mutating ? "Cambio" : "Consulta"} · {label}
      {model ? ` · ${model}` : ""}
      {!model && planTitles ? ` · ${planTitles}` : ""}
      {detail ? ` · ${detail}` : ""}
    </p>
  );
}

function toolLabel(type: string): string {
  switch (type.slice("tool-".length)) {
    case "odoo_models":
      return "modelos";
    case "odoo_fields":
      return "campos";
    case "odoo_search_count":
      return "conteo";
    case "odoo_search_read":
      return "lectura";
    case "odoo_read":
      return "ids";
    case "odoo_plan":
      return "plan";
    case "odoo_create":
      return "crear";
    case "odoo_write":
      return "editar";
    case "odoo_unlink":
      return "borrar";
    case "odoo_publish":
      return "publicar";
    case "entregar_archivo":
      return "archivo";
    default:
      return "Odoo";
  }
}

function CopyButton({ message }: { message: UIMessage }) {
  const [copied, setCopied] = useState(false);
  const text = messagePlain(message);
  if (!text) return null;
  return (
    <button
      type="button"
      className="text-[0.7rem] text-muted underline-offset-2 hover:underline"
      onClick={() => {
        void navigator.clipboard.writeText(text).then(
          () => {
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1600);
          },
          () => undefined,
        );
      }}
    >
      {copied ? "Copiado" : "Copiar"}
    </button>
  );
}

function messagePlain(message: UIMessage): string {
  const chunks: string[] = [];
  for (const part of message.parts) {
    if (part.type === "text" && part.text.trim()) chunks.push(copyText(part.text));
    if (part.type === "tool-entregar_archivo") {
      const input = (part as { input?: { titulo?: string; formato?: string } }).input;
      if (input?.titulo) chunks.push(`Archivo ${input.formato ?? ""}: ${input.titulo}`.replace("  ", " "));
    }
  }
  return chunks.join("\n\n").trim();
}

function DocumentCard({
  input,
}: {
  input: {
    formato?: "pdf" | "xlsx" | "docx";
    nombre?: string;
    titulo?: string;
    introduccion?: string;
    secciones?: { titulo?: string; lineas: string[] }[];
    tabla?: { titulo?: string; columnas: string[]; filas: string[][] };
  };
}) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const formato = input.formato ?? "pdf";
  const label = formato === "xlsx" ? "Excel" : formato === "docx" ? "Word" : "PDF";
  return (
    <div className="rounded-2xl border border-teal/40 bg-ink px-3 py-3">
      <p className="text-[0.68rem] tracking-[0.16em] text-teal">{label}</p>
      <p className="mt-1 text-sm">{input.titulo}</p>
      <Button
        className="mt-3"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          setFailed(null);
          void fetch("/api/documento", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(input),
          })
            .then(async (response) => {
              if (!response.ok) {
                setFailed(await response.text());
                return;
              }
              const blob = await response.blob();
              const url = URL.createObjectURL(blob);
              const link = document.createElement("a");
              const header = response.headers.get("content-disposition") ?? "";
              const named = /filename="([^"]+)"/.exec(header)?.[1];
              link.href = url;
              link.download = named || `${input.nombre || "informe"}.${formato}`;
              document.body.appendChild(link);
              link.click();
              link.remove();
              URL.revokeObjectURL(url);
            })
            .catch(() => setFailed("No se pudo descargar el archivo."))
            .finally(() => setBusy(false));
        }}
      >
        {busy ? "Preparando…" : `Descargar ${label}`}
      </Button>
      {failed ? <p className="mt-2 text-xs text-danger">{failed}</p> : null}
    </div>
  );
}

function findPendingApproval(messages: UIMessage[]): { id: string; reason: string } | null {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (!message) continue;
    for (const part of message.parts) {
      if (!part.type.startsWith("tool-")) continue;
      const tool = part as {
        state?: string;
        input?: { resumen?: string };
        approval?: { id: string; isAutomatic?: boolean; requestReason?: string };
      };
      if (tool.state === "approval-requested" && tool.approval && !tool.approval.isAutomatic) {
        return {
          id: tool.approval.id,
          reason: tool.approval.requestReason || tool.input?.resumen || "Cambio en Odoo.",
        };
      }
    }
  }
  return null;
}

function readableError(error: Error): string {
  const message = error.message.trim();
  if (
    !message ||
    message.startsWith("<") ||
    message === "Failed to fetch the response." ||
    message === "An error occurred."
  ) {
    return "No se pudo completar la consulta. Si se repite, empieza una conversación nueva.";
  }
  return message.slice(0, 500);
}
