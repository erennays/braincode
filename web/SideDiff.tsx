type Half = { n: number; text: string; kind: "+" | "-" | " " };
export type Row = { full: string } | { left?: Half; right?: Half };

/** Places removed and added lines of a unified patch beside each other. */
export function diffRows(lines: string[]): Row[] {
  const rows: Row[] = [];
  let before = 0, after = 0, inside = false;
  let removed: Half[] = [], added: Half[] = [];
  function flush() {
    for (let i = 0; i < Math.max(removed.length, added.length); i++) rows.push({ left: removed[i], right: added[i] });
    removed = [];
    added = [];
  }
  for (const line of lines) {
    const hunk = /^@@+ -(\d+)(?:,\d+)? \+(\d+)/.exec(line);
    if (hunk || !inside || line.startsWith("diff --git ") || line.startsWith("\\")) {
      if (!line.startsWith("\\")) flush();
      if (hunk) [before, after, inside] = [Number(hunk[1]), Number(hunk[2]), true];
      else if (line.startsWith("diff --git ")) inside = false;
      if (line && !line.startsWith("\\")) rows.push({ full: line });
    } else if (line[0] === "-") {
      if (added.length) flush();
      removed.push({ n: before++, text: line.slice(1), kind: "-" });
    } else if (line[0] === "+") added.push({ n: after++, text: line.slice(1), kind: "+" });
    else if (line) {
      flush();
      const text = line.slice(1);
      rows.push({ left: { n: before++, text, kind: " " }, right: { n: after++, text, kind: " " } });
    }
  }
  flush();
  return rows;
}

export function SideDiff({ rows }: { rows: Row[] }) {
  const half = (item: Half | undefined, side: string) => <><small key={side + "n"}>{item?.n}</small>
    <code key={side} data-kind={item ? item.kind : "none"}>{item?.text}</code></>;
  return <div className="side-diff">
    {rows.map((row, i) => "full" in row ? <code key={i} className="side-full" data-kind={row.full.startsWith("@@") ? "@" : undefined}>{row.full}</code>
      : <div key={i}>{half(row.left, "l")}{half(row.right, "r")}</div>)}
  </div>;
}
