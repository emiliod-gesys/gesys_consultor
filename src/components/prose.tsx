import { parseInlines, parseProse, type Inline } from "@/lib/prose";

function Inlines({ items }: { items: Inline[] }) {
  return (
    <>
      {items.map((item, index) => {
        if (item.kind === "strong") {
          return (
            <strong key={index}>
              <Inlines items={item.items} />
            </strong>
          );
        }
        if (item.kind === "em") {
          return (
            <em key={index}>
              <Inlines items={item.items} />
            </em>
          );
        }
        if (item.kind === "code") {
          return (
            <code key={index} className="rounded bg-ink px-1 py-0.5 text-[0.92em]">
              {item.text}
            </code>
          );
        }
        return <span key={index}>{item.text}</span>;
      })}
    </>
  );
}

export function Prose({ text }: { text: string }) {
  const blocks = parseProse(text);
  return (
    <div className="space-y-2">
      {blocks.map((block, index) => {
        if (block.kind === "h") {
          return (
            <p key={index} className="font-medium text-paper">
              <Inlines items={block.inlines} />
            </p>
          );
        }
        if (block.kind === "table") {
          return (
            <div key={index} className="overflow-x-auto">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr>
                    {block.headers.map((header, headerIndex) => (
                      <th key={headerIndex} className="border border-line px-2 py-1 font-medium">
                        <Inlines items={parseInlines(header)} />
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {block.rows.map((row, rowIndex) => (
                    <tr key={rowIndex}>
                      {block.headers.map((_, cellIndex) => (
                        <td key={cellIndex} className="border border-line px-2 py-1 align-top">
                          <Inlines items={parseInlines(row[cellIndex] ?? "")} />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }
        if (block.kind === "ul" || block.kind === "ol") {
          const Tag = block.kind === "ul" ? "ul" : "ol";
          return (
            <Tag key={index} className={`space-y-1 pl-5 ${block.kind === "ul" ? "list-disc" : "list-decimal"}`}>
              {block.items.map((item, itemIndex) => (
                <li key={itemIndex}>
                  <Inlines items={item} />
                </li>
              ))}
            </Tag>
          );
        }
        return (
          <p key={index}>
            <Inlines items={block.inlines} />
          </p>
        );
      })}
    </div>
  );
}
