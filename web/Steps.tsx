import { Icon } from "./Icon";
import { agentCopy } from "./agentCopy";
import type { Language } from "./language";
import type { Approval, Step } from "./workspaceApi";
import "./steps.css";

const icons = { command: "terminal", edit: "edit", read: "file", search: "search", other: "sliders" } as const;

/** Direction controls could make a command read differently from what runs. */
export function reveal(text: string) {
  return text.replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, mark => "\\u" + mark.charCodeAt(0).toString(16));
}

function Detail({ text, patch }: { text: string; patch: boolean }) {
  const shown = reveal(text.replace(/\n+$/, ""));
  return <pre className="step-detail" dir="ltr" tabIndex={0}>
    {patch ? shown.split("\n").map((line, i) => <div key={i} data-kind={line[0]}>{line || " "}</div>) : shown}
  </pre>;
}

/** Splits a reply at the points where the agent used a tool. */
export function timeline(body: string, steps: Step[]) {
  const parts: (string | Step[])[] = [];
  const segment = (start: number, end: number) => {
    while (start < end && body[start] === "\n") start++;
    while (end > start && body[end - 1] === "\n") end--;
    return body.slice(start, end);
  };
  let from = 0;
  const blocked = new Set<string>();
  for (const step of steps) {
    if (step.status === "blocked") {
      const key = JSON.stringify([step.kind, step.title, step.detail]);
      if (blocked.has(key)) continue;
      blocked.add(key);
    }
    const text = segment(from, Math.min(step.at, body.length));
    if (text) parts.push(text);
    from = Math.max(from, step.at);
    const last = parts.at(-1);
    if (Array.isArray(last)) last.push(step);
    else parts.push([step]);
  }
  const rest = segment(from, body.length);
  if (rest) parts.push(rest);
  return parts;
}

export function StepGroup({ steps, live, language }: { steps: Step[]; live: boolean; language: Language }) {
  const a = agentCopy[language];
  const rows = steps.map((step, i) => {
    const row = <>
      <Icon name={icons[step.kind]} /><code className="truncate" title={step.title}>{reveal(step.title)}</code>
      {step.status !== "done" && <small data-status={step.status}>{a.steps[step.status]}</small>}
    </>;
    return step.detail
      ? <details key={i} className="step"><summary>{row}<Icon name="right" /></summary><Detail text={step.detail} patch={step.kind === "edit"} /></details>
      : <div key={i} className="step">{row}</div>;
  });
  if (steps.length < 5) return <div className="steps">{rows}</div>;
  return <details className="steps" open={live}>
    <summary><Icon name="right" />{a.stepCount.replace("#", String(steps.length))}</summary>{rows}
  </details>;
}

export function ApprovalCard({ approvals, busy, language, decide }: {
  approvals: Approval[]; busy: boolean; language: Language; decide: (id: number, allow: boolean) => void;
}) {
  const a = agentCopy[language];
  const [first] = approvals;
  return <section className="approval" aria-live="polite" aria-label={a.approval}>
    <div className="row"><b><Icon name={icons[first.kind]} />{a.asks[first.kind]}</b>
      {approvals.length > 1 && <small>1 / {approvals.length}</small>}</div>
    {first.title && <small className="approval-title" dir="ltr">{reveal(first.title)}</small>}
    <Detail key={first.id} text={first.detail} patch={first.kind === "edit"} />
    {first.reason && <p>{reveal(first.reason)}</p>}
    <div key={"answer" + first.id} className="form-buttons">
      <button type="button" disabled={busy} onClick={() => decide(first.id, false)}>{a.refuse}</button>
      <button type="button" className="primary" disabled={busy} onClick={() => decide(first.id, true)}>{a.allow}</button>
    </div>
  </section>;
}
