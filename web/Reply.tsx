import { Fragment, lazy, memo, Suspense, useState, type ComponentType, type ReactNode } from "react";
import { marked, type MarkedToken, type Token, type Tokens } from "marked";
import { CopyText } from "./CopyText";
import { Icon } from "./Icon";
import { LiveTurn, StepGroup, timeline, TurnSummary, type Turn } from "./Steps";
import { isDesktop } from "./WindowControls";
import type { Language } from "./language";
import type { Step } from "./workspaceApi";
import "./reply.css";

const Syntax = lazy<ComponentType<{ name: string; text: string }>>(() => import("./Syntax").catch(() => ({ default: ({ text }: { text: string }) => text })));
const labels = {
  en: { source: "Show source", formatted: "Show formatted", code: "Code", wrap: "Wrap long lines" },
  tr: { source: "Kaynağı göster", formatted: "Biçimli göster", code: "Kod", wrap: "Uzun satırları kaydır" },
};

function CodeBlock({ name, text, language }: { name: string; text: string; language: Language }) {
  const tag = name.trim().split(/\s+/, 1)[0].toLowerCase();
  const [wrap, setWrap] = useState<boolean>();
  const preferred = () => typeof document !== "undefined" && "wrap" in document.documentElement.dataset;
  const t = labels[language];
  return <div className="reply-code" data-wrapped={wrap}>
    <div><span className="truncate">{tag || t.code}</span>
      <button type="button" className="wrap-lines" title={t.wrap} aria-label={t.wrap} aria-pressed={wrap ?? preferred()}
        onClick={() => setWrap(!(wrap ?? preferred()))}><Icon name="wrap" /></button>
      <CopyText text={text} kind="code" language={language} /></div>
    <pre tabIndex={0} dir="ltr"><code>{tag && text.length <= 32768
      ? <Suspense fallback={text}><Syntax name={tag} text={text} /></Suspense>
      : text}</code></pre>
  </div>;
}

function linkTarget(value: string) {
  try {
    const url = new URL(value);
    if (["http:", "https:"].includes(url.protocol) && !url.username && !url.password) return url.href;
  } catch { /* Relative paths and malformed destinations stay as text. */ }
}

function plainText(tokens: Token[]): string {
  return (tokens as MarkedToken[]).map(token => {
    if (token.type === "image") return token.text;
    if ("tokens" in token && token.tokens) return plainText(token.tokens);
    return "text" in token ? token.text : token.raw;
  }).join("");
}

export function tableText(table: Tokens.Table) {
  return [table.header, ...table.rows].map(row => row.map(cell => {
    const value = plainText(cell.tokens).replace(/[\t\r\n]/g, " ");
    // Keep spreadsheet formulas in agent replies inert when pasted.
    return /^\s*[=+@-]/.test(value) && !/^-\d+(\.\d+)?$/.test(value) ? "'" + value : value;
  }).join("\t")).join("\n");
}

function render(tokens: Token[], language: Language, depth = 0, inLink = false): ReactNode {
  if (depth > 32) return tokens.map(t => t.raw).join("");
  const nested = (items: Token[], linked = inLink) => render(items, language, depth + 1, linked);
  const cells = (row: Tokens.TableCell[]) => row.map((cell, i) => {
    const Tag = cell.header ? "th" : "td";
    return <Tag key={i} style={{ textAlign: cell.align ?? "start" }}>{nested(cell.tokens)}</Tag>;
  });

  // Only built-in lexer tokens are enabled. Never insert HTML from a message.
  return (tokens as MarkedToken[]).map((token, key) => {
    switch (token.type) {
      case "space": case "def": return null;
      case "br": return <br key={key} />;
      case "hr": return <hr key={key} />;
      case "text": return token.tokens ? <Fragment key={key}>{nested(token.tokens)}</Fragment> : token.text;
      case "escape": case "html": return token.text;
      case "codespan": return <code key={key}>{token.text}</code>;
      case "em": return <em key={key}>{nested(token.tokens)}</em>;
      case "strong": return <strong key={key}>{nested(token.tokens)}</strong>;
      case "del": return <del key={key}>{nested(token.tokens)}</del>;
      case "paragraph": return <p key={key}>{nested(token.tokens)}</p>;
      case "blockquote": return <blockquote key={key}>{nested(token.tokens)}</blockquote>;
      case "heading": {
        const Heading = (["h1", "h2", "h3", "h4", "h5", "h6"] as const)[token.depth - 1];
        return <Heading key={key}>{nested(token.tokens)}</Heading>;
      }
      case "checkbox": return <input key={key} type="checkbox" disabled checked={token.checked} />;
      case "list_item": return <li key={key}>{nested(token.tokens)}</li>;
      case "list": return token.ordered
        ? <ol key={key} start={token.start === "" ? undefined : token.start}>{nested(token.items)}</ol>
        : <ul key={key}>{nested(token.items)}</ul>;
      case "code": return <CodeBlock key={key} text={token.text} name={token.lang ?? ""} language={language} />;
      case "link": case "image": {
        const href = linkTarget(token.href);
        if (!href) return token.raw;
        const title = token.type === "image" ? (token.text || href) : nested(token.tokens, true);
        if (inLink) return <Fragment key={key}>{title}</Fragment>;
        if (typeof window !== "undefined" && isDesktop()) {
          return <span key={key} title={href}>{title} <CopyText text={href} language={language} kind="link" /></span>;
        }
        return <a key={key} href={href} target="_blank" rel="noopener noreferrer" title={href}>{title}</a>;
      }
      case "table": return <div key={key} className="reply-table">
        <div className="table-tools"><CopyText text={tableText(token)} kind="table" language={language} /></div>
        <div className="table-scroll" tabIndex={0}>
        <table><thead><tr>{cells(token.header)}</tr></thead>
          <tbody>{token.rows.map((row, i) => <tr key={i}>{cells(row)}</tr>)}</tbody>
        </table></div>
      </div>;
    }
  });
}

export const Markdown = memo(function Markdown({ body, language }: { body: string; language: Language }) {
  if (body.length <= 131072) {
    try {
      return <div className="message-body reply">{render(marked.lexer(body, { gfm: true }), language)}</div>;
    } catch { /* A malformed reply must not prevent reading the conversation. */ }
  }
  return <div className="message-body">{body}</div>;
});

export function Reply({ body, language, steps, turn, live = false }: {
  body: string; language: Language; steps?: Step[]; turn?: Turn; live?: boolean;
}) {
  const [source, toggle] = useState(false);
  const [open, expand] = useState(false);
  const t = labels[language];
  const summary = !live && turn && steps?.some(step => step.kind !== "message") && steps;
  const parts = steps?.length ? timeline(body, steps) : [body];
  return <>
    {live && turn && <LiveTurn created={turn.created} language={language} />}
    {summary && <TurnSummary turn={turn} steps={summary} open={open} toggle={() => expand(!open)} language={language} />}
    {source ? <div className="message-body">{body}</div> : parts.map((part, i) => typeof part === "string"
      ? <Markdown key={i} body={part} language={language} />
      : part[0].kind === "message" ? <div key={i} className="joined"><div className="message-body">{part[0].detail}</div></div>
      : (!summary || open) && <StepGroup key={i} steps={part} language={language} />)}
    {body && !live && <div className="reply-actions">
      <CopyText text={body} language={language} kind="source" />
      <button type="button" title={source ? t.formatted : t.source} aria-label={source ? t.formatted : t.source} aria-pressed={source} onClick={() => toggle(!source)}>
        <Icon name="code" />
      </button>
    </div>}
  </>;
}
