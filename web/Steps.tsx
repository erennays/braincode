import { Icon } from "./Icon";
import { agentCopy } from "./agentCopy";
import type { Language } from "./language";
import { useEffect, useState } from "react";
import type { Approval, Step } from "./workspaceApi";
import "./steps.css";

const icons = { command: "terminal", edit: "edit", read: "file", search: "search", other: "sliders", message: "chat" } as const;

/** Direction controls could make a command read differently from what runs. */
export function reveal(text: string) {
  return text.replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, mark => "\\u" + mark.charCodeAt(0).toString(16));
}

function Detail({ text, patch }: { text: string; patch: boolean }) {
  const shown = reveal(text);
  return <pre className="step-detail" dir="ltr" tabIndex={0}>
    {patch ? shown.split("\n").map((line, i) => <div key={i} data-kind={line[0]}>{line || " "}</div>) : shown}
  </pre>;
}

/** Splits a reply where the agent used a tool or the user joined in. A user message is always a part of its own. */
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
    if (Array.isArray(last) && step.kind !== "message" && last[0].kind !== "message") last.push(step);
    else parts.push([step]);
  }
  const rest = segment(from, body.length);
  if (rest) parts.push(rest);
  return parts;
}

/** What a finished turn did, counted only from steps that report an outcome. */
export function tally(steps: Step[]) {
  const files = new Set<string>();
  const count = { commands: 0, failed: 0, declined: 0 };
  for (const step of steps) {
    if (step.kind === "edit" && step.status === "done") for (const name of step.title.split(", ")) files.add(name);
    if (step.kind === "command" && ["done", "failed"].includes(step.status)) count.commands++;
    if (step.status === "failed") count.failed++;
    if (["declined", "blocked"].includes(step.status)) count.declined++;
  }
  return { files: files.size, ...count };
}

export function duration(seconds: number, language: Language) {
  const [hour, minute, second] = language === "tr" ? [" sa", " dk", " sn"] : ["h", "m", "s"];
  const whole = Math.max(0, Math.floor(seconds));
  if (whole < 60) return whole + second;
  if (whole < 3600) return Math.floor(whole / 60) + minute + (whole % 60 ? " " + whole % 60 + second : "");
  return Math.floor(whole / 3600) + hour + (whole % 3600 >= 60 ? " " + Math.floor(whole % 3600 / 60) + minute : "");
}

export type Turn = { created: number; seconds?: number; status: string };

export function LiveTurn({ created, language }: { created: number; language: Language }) {
  const [now, tick] = useState(() => Date.now() / 1000);
  useEffect(() => {
    const timer = setInterval(() => { if (!document.hidden) tick(Date.now() / 1000); }, 1000);
    return () => clearInterval(timer);
  }, []);
  return <div className="turn-summary">{agentCopy[language].turn.live.replace("#", duration(now - created, language))}</div>;
}

export function TurnSummary({ turn, steps, open, toggle, language }: {
  turn: Turn; steps: Step[]; open: boolean; toggle: () => void; language: Language;
}) {
  const t = agentCopy[language].turn;
  const done = tally(steps);
  const state = turn.status === "complete" ? "worked" : turn.status === "cancelled" ? "stopped" : "failed";
  const count = (n: number, one: string, many: string) => n > 0 && (n === 1 ? one : many.replace("#", String(n)));
  const parts = [count(done.files, t.file, t.files), count(done.commands, t.command, t.commands)].filter(Boolean);
  const trouble = [count(done.failed, t.failedStep, t.failedSteps), count(done.declined, t.declinedStep, t.declinedSteps)].filter(Boolean);
  return <button type="button" className="turn-summary" aria-expanded={open} onClick={toggle}>
    <span>{turn.seconds === undefined ? t.plain[state] : t[state].replace("#", duration(turn.seconds, language))}</span>
    {parts.length > 0 && <span>{parts.join(", ")}</span>}
    {trouble.length > 0 && <span className="turn-trouble">{trouble.join(", ")}</span>}
    <Icon name="right" />
  </button>;
}

export function StepGroup({ steps, language }: { steps: Step[]; language: Language }) {
  const a = agentCopy[language];
  const rows = steps.map((step, i) => {
    const row = <>
      <Icon name={icons[step.kind]} /><code className="truncate" title={step.title}>{reveal(step.title)}</code>
      {step.status !== "done" && <small data-status={step.status}>{a.steps[step.status]}</small>}
    </>;
    return step.detail
      ? <details key={i} className="step"><summary>{row}<Icon name="right" /></summary><Detail text={step.detail.replace(/\n+$/, "")} patch={step.kind === "edit"} /></details>
      : <div key={i} className="step">{row}</div>;
  });
  if (steps.length < 5) return <div className="steps">{rows}</div>;
  return <details className="steps" open>
    <summary><Icon name="right" />{a.stepCount.replace("#", String(steps.length))}</summary>{rows}
  </details>;
}

export function ApprovalCard({ approvals, busy, language, decide, repeats }: {
  approvals: Approval[]; busy: boolean; language: Language; decide: (id: number, allow: boolean, always?: boolean) => void; repeats?: boolean;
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
      {repeats && first.repeats && <button type="button" disabled={busy} title={a.alwaysHint} onClick={() => decide(first.id, true, true)}>{a.always}</button>}
      <button type="button" className="primary" disabled={busy} onClick={() => decide(first.id, true)}>{a.allow}</button>
    </div>
  </section>;
}
