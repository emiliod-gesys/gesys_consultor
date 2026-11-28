export type Inline =
  | { kind: "text"; text: string }
  | { kind: "strong"; items: Inline[] }
  | { kind: "em"; items: Inline[] }
  | { kind: "code"; text: string };

export type Block =
  | { kind: "p"; inlines: Inline[] }
  | { kind: "h"; inlines: Inline[] }
  | { kind: "ul"; items: Inline[][] }
  | { kind: "ol"; items: Inline[][] }
  | { kind: "table"; headers: string[]; rows: string[][] };

const INLINE = /(\*\*[^*\n]+\*\*|`[^`\n]+`|\*[^*\n]+\*)/;

export function parseInlines(source: string): Inline[] {
  return tokenize(source, true);
}

function tokenize(source: string, allowBold: boolean): Inline[] {
  const pattern = allowBold ? INLINE : /(`[^`\n]+`|\*[^*\n]+\*)/;
  const out: Inline[] = [];
  let rest = source;
  while (rest.length > 0) {
    const match = pattern.exec(rest);
    if (!match || match.index === undefined) {
      out.push({ kind: "text", text: rest });
      break;
    }
    if (match.index > 0) out.push({ kind: "text", text: rest.slice(0, match.index) });
    const token = match[0];
    if (token.startsWith("**")) out.push({ kind: "strong", items: tokenize(token.slice(2, -2), false) });
    else if (token.startsWith("`")) out.push({ kind: "code", text: token.slice(1, -1) });
    else out.push({ kind: "em", items: tokenize(token.slice(1, -1), false) });
    rest = rest.slice(match.index + token.length);
  }
  return out.filter((item) => item.kind === "code" || item.kind === "text" ? item.text.length > 0 : item.items.length > 0);
}

function isStructural(line: string): boolean {
  const trimmed = line.trim();
  return /^(#{1,6})\s+\S/.test(trimmed) || /^[-*•]\s+\S/.test(trimmed) || /^\d+[.)]\s+\S/.test(trimmed) || isTableRow(trimmed);
}

function isTableRow(line: string): boolean {
  return line.startsWith("|") && line.endsWith("|") && line.split("|").length > 2;
}

function isTableRule(line: string): boolean {
  return /^\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?$/.test(line);
}

function tableCells(line: string): string[] {
  return line
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cell.trim());
}

export function parseProse(source: string): Block[] {
  const lines = source.replaceAll("\r\n", "\n").split("\n");
  const blocks: Block[] = [];
  let index = 0;
  while (index < lines.length) {
    const raw = lines[index] ?? "";
    const trimmed = raw.trim();
    if (!trimmed || /^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      index += 1;
      continue;
    }
    if (isTableRow(trimmed)) {
      const grid: string[][] = [];
      while (index < lines.length && isTableRow((lines[index] ?? "").trim())) {
        const row = (lines[index] ?? "").trim();
        index += 1;
        if (!isTableRule(row)) grid.push(tableCells(row));
      }
      const [headers, ...rows] = grid;
      if (headers && headers.length > 0) blocks.push({ kind: "table", headers, rows });
      continue;
    }
    const heading = /^(#{1,6})\s+(.+)$/.exec(trimmed);
    if (heading?.[2]) {
      blocks.push({ kind: "h", inlines: parseInlines(heading[2]) });
      index += 1;
      continue;
    }
    const bullet = /^[-*•]\s+(.+)$/.exec(trimmed);
    const ordered = /^\d+[.)]\s+(.+)$/.exec(trimmed);
    if (bullet || ordered) {
      const kind = bullet ? "ul" : "ol";
      const items: Inline[][] = [];
      while (index < lines.length) {
        const current = (lines[index] ?? "").trim();
        const nextBullet = /^[-*•]\s+(.+)$/.exec(current);
        const nextOrdered = /^\d+[.)]\s+(.+)$/.exec(current);
        if (kind === "ul" && nextBullet?.[1]) {
          items.push(parseInlines(nextBullet[1]));
          index += 1;
          continue;
        }
        if (kind === "ol" && nextOrdered?.[1]) {
          items.push(parseInlines(nextOrdered[1]));
          index += 1;
          continue;
        }
        break;
      }
      blocks.push(kind === "ul" ? { kind: "ul", items } : { kind: "ol", items });
      continue;
    }
    const paragraph = [trimmed];
    index += 1;
    while (index < lines.length && (lines[index] ?? "").trim() && !isStructural(lines[index] ?? "")) {
      paragraph.push((lines[index] ?? "").trim());
      index += 1;
    }
    blocks.push({ kind: "p", inlines: parseInlines(paragraph.join(" ")) });
  }
  return blocks;
}

function inlinePlain(inlines: Inline[]): string {
  return inlines.map((item) => (item.kind === "text" || item.kind === "code" ? item.text : inlinePlain(item.items))).join("");
}

export function copyText(source: string): string {
  return parseProse(source)
    .map((block) => {
      if (block.kind === "ul") return block.items.map((item) => `- ${inlinePlain(item)}`).join("\n");
      if (block.kind === "ol") return block.items.map((item, index) => `${index + 1}. ${inlinePlain(item)}`).join("\n");
      if (block.kind === "table") {
        return [block.headers, ...block.rows].map((row) => row.join("\t")).join("\n");
      }
      return inlinePlain(block.inlines);
    })
    .filter((block) => block.trim().length > 0)
    .join("\n\n");
}
