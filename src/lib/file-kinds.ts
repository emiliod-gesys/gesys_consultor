export const MAX_ATTACHMENTS = 4;
export const MAX_ATTACHMENT_BYTES = 1_200_000;
export const MAX_ATTACHMENT_TOTAL_BYTES = 2_500_000;

export type FileKind = "image" | "pdf" | "sheet" | "word" | "text";

const IMAGES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);

export function extensionOf(name: string): string {
  const match = /\.([a-z0-9]+)$/i.exec(name.trim());
  return match?.[1]?.toLowerCase() ?? "";
}

export function fileKind(name: string, mediaType: string): FileKind | null {
  const type = mediaType.split(";")[0]?.trim().toLowerCase() ?? "";
  const ext = extensionOf(name);
  if (IMAGES.has(type) || ext === "png" || ext === "jpg" || ext === "jpeg" || ext === "webp" || ext === "gif") {
    return "image";
  }
  if (type === "application/pdf" || ext === "pdf") return "pdf";
  if (
    type === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" ||
    type === "text/csv" ||
    ext === "xlsx" ||
    ext === "csv"
  ) {
    return "sheet";
  }
  if (
    type === "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ||
    ext === "docx"
  ) {
    return "word";
  }
  if (type === "text/plain" || ext === "txt") return "text";
  return null;
}

export function mediaTypeFor(name: string, mediaType: string): string | null {
  const kind = fileKind(name, mediaType);
  if (!kind) return null;
  const type = mediaType.split(";")[0]?.trim().toLowerCase() ?? "";
  if (kind === "image") {
    if (type.startsWith("image/")) return type === "image/jpg" ? "image/jpeg" : type;
    const ext = extensionOf(name);
    if (ext === "png") return "image/png";
    if (ext === "webp") return "image/webp";
    if (ext === "gif") return "image/gif";
    return "image/jpeg";
  }
  if (kind === "pdf") return "application/pdf";
  if (kind === "word") {
    return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  }
  if (kind === "text") return "text/plain";
  if (extensionOf(name) === "csv" || type === "text/csv") return "text/csv";
  return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
}

export function typedFile(file: File): File {
  const media = mediaTypeFor(file.name, file.type);
  if (!media || media === file.type) return file;
  return new File([file], file.name, { type: media, lastModified: file.lastModified });
}
