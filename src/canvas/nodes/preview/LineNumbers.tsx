import { type ReactNode, useMemo, useState } from "react";
import { countLines } from "./text";
import { useWrappedRows } from "./wrap";

export function LineNumbers({
  lines,
  rows,
  children,
}: {
  lines: number;
  rows: readonly number[] | null;
  children?: ReactNode;
}) {
  // A single text node keeps even a large file's margin cheap. Soft wraps leave blank rows.
  const numbers = useMemo(() => {
    const labels = Array.from(
      { length: lines },
      (_, index) => String(index + 1) + "\n".repeat((rows?.[index] ?? 1) - 1),
    );
    return labels.join("\n");
  }, [lines, rows]);
  return (
    <div className="file-preview__margin" aria-hidden="true">
      <pre className="file-preview__gutter">{numbers}</pre>
      {children}
    </div>
  );
}

export function PlainTextReading({ text }: { text: string }) {
  const [paper, setPaper] = useState<HTMLPreElement | null>(null);
  const lines = useMemo(() => countLines(text), [text]);
  const rows = useWrappedRows(paper, true, lines);
  return (
    <div className="file-preview__plain-scroll">
      <div className="file-preview__code is-wrapped">
        <LineNumbers lines={lines} rows={rows} />
        <pre className="file-preview__text file-preview__plain" ref={setPaper}>
          {text}
        </pre>
      </div>
    </div>
  );
}
