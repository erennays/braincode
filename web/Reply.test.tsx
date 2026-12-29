import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { marked, type Tokens } from "marked";
import { Markdown, Reply, tableText } from "./Reply";
import { duration } from "./Steps";
import type { Step } from "./workspaceApi";
import Syntax from "./Syntax";

const format = (body: string) => renderToStaticMarkup(<Markdown language="en" body={body} />);

test("formats headings, lists, quotations, inline code, tables and safe web links", () => {
  const html = format([
    "## Result", "", "> **Done** with `cargo`", "", "3. *Build*", "4. Test", "",
    "- [x] Passed", "", "| Item | Count |", "| --- | ---: |", "| [Logs](https://example.org/log) [Repo](https://github.com/org/repo) | 2 |",
  ].join("\n"));
  expect(html).toContain("<h2>Result</h2>");
  expect(html).toContain("<blockquote><p><strong>Done</strong> with <code>cargo</code>");
  expect(html).toContain('<ol start="3"><li><em>Build</em>');
  expect(html).toMatch(/type="checkbox".*disabled="".*checked=""/);
  expect(html).toContain("<table>");
  expect(html).not.toContain('href="https://example.org/log"');
  expect(html).toContain('title="https://example.org/log"');
  expect(html).toContain('href="https://github.com/org/repo"');
  expect(html).toContain('rel="noopener noreferrer"');
});

test("agent input never creates raw markup, active content or remote images", () => {
  const html = format([
    '<script>alert(1)</script>', '', '<img src=x onerror=alert(1)>', '',
    '[skip](javascript:alert(1)) [file](file:///tmp/example) [login](https://user:pass@example.org)',
    '![image](https://example.org/test.png) [ignore](data:text/html,hello)',
  ].join("\n"));
  expect(html).toContain("&lt;script&gt;");
  expect(html).not.toMatch(/<script|<img|onerror="|href="(?!https:\/\/example.org\/test.png)/);
});

test("fences preserve indentation and render incomplete streaming code without executing markup", () => {
  const html = format("~~~unknown\n  <script>\n    example()");
  expect(html).toContain("  &lt;script&gt;\n    example()");
  expect(html).toContain("Copy code");
  expect(format("    indented\n        next")).toContain("indented\n    next");
});

test("syntax output uses text and styled spans and falls back for unknown languages", () => {
  const text = 'const label = "<img src=x>";';
  for (const name of ["ts", "js", "rust", "py", "unknown"]) {
    const html = renderToStaticMarkup(<Syntax name={name} text={text} />);
    expect(html).not.toContain("<img");
    expect(html.includes("hljs-")).toBe(name !== "unknown");
  }
});

test("tool events remain between formatted parts without stripping code indentation", () => {
  const before = "**Ready**";
  const html = renderToStaticMarkup(<Reply language="tr" body={before + "\n\n    echo ok"}
    steps={[{ at: before.length, kind: "command", title: "run", status: "done" }]} />);
  expect(html).toMatch(/<strong>Ready<\/strong>.*class="steps".*<code>echo ok<\/code>/s);
  expect(html).toContain("Kodu kopyala");
  expect(html).toContain("Kaynağı göster");
});

test("a finished turn folds its steps into one line and keeps trouble visible", () => {
  const steps: Step[] = [
    { at: 0, kind: "edit", title: "a.ts, b.ts", status: "done" },
    { at: 0, kind: "edit", title: "a.ts", status: "done" },
    { at: 0, kind: "command", title: "make test", status: "failed" },
    { at: 0, kind: "edit", title: "c.ts", status: "declined" },
  ];
  const html = renderToStaticMarkup(<Reply language="tr" body="Done" steps={steps} turn={{ created: 5, seconds: 125, status: "complete" }} />);
  expect(html.replace(/<[^>]+>/g, " ")).toMatch(/2 dk 5 sn çalıştı\s+2 dosya değişti, 1 komut çalıştı\s+1 adım başarısız, 1 istek reddedildi/);
  expect(html).not.toContain("make test");
  const stopped = renderToStaticMarkup(<Reply language="en" body="" steps={steps} turn={{ created: 5, status: "cancelled" }} />);
  expect(stopped).toMatch(/<span>Stopped<\/span>/);
  expect([0, 59, 60, 3600, 3725].map(value => duration(value, "en"))).toEqual(["0s", "59s", "1m", "1h", "1h 2m"]);
});

test("linked images do not nest anchors and punctuation is not double-escaped", () => {
  const html = format('[![CI](https://example.org/ci.svg)](https://github.com/runs)\n\nTom & Jerry\'s "quote" `a < b && c > d`');
  expect(html.match(/<a /g)?.length).toBe(1);
  expect(html).toContain('href="https://github.com/runs"');
  expect(html).toContain(">CI</a>");
  expect(html).toContain("Tom &amp; Jerry&#x27;s &quot;quote&quot;");
  expect(html).not.toContain("&amp;amp;");
});

test("table copy preserves columns, strips formatting and protects spreadsheet formulas", () => {
  const source = "| **Name** | Value |\n|---|---|\n| [Docs](https://example.org) | -12 |\n| `a\tb` | =2+2 |";
  expect(tableText(marked.lexer(source)[0] as Tokens.Table)).toBe("Name\tValue\nDocs\t-12\na b\t'=2+2");
  expect(format(source)).toContain("Copy table");
});

test("external addresses require confirmation and expose the ASCII host", () => {
  const html = format("[click](https://bücher.example/abc) [unsafe](http://example.org) [lookalike](https://github.com.example/)");
  expect(html).toContain('title="https://xn--bcher-kva.example/abc"');
  expect(html.match(/class="outside"/g)).toHaveLength(2);
  expect(html).not.toContain("href=");
});
