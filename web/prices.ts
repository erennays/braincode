import type { Provider } from "./workspaceApi";

export type Day = { provider: Provider; model: string | null; conversation: string | null; date: string;
  input: number; cached: number; writes: number | null; hour: number | null; output: number;
  processed: number; turns: number; priced: number; cost_usd: number | null; partial: boolean };
export type Prices = Record<string, number[]>;
export const keyOf = (d: Pick<Day,"provider"|"model">) => d.provider + "/" + d.model;
const sources: Record<string,string> = {};
const standard: Prices = {};
function list(provider: Provider, source: string, names: string, rates: number[]) {
  for (const model of names.split(" ")) {
    const key = keyOf({provider,model});
    standard[key] = rates;
    sources[key] = source || "https://developers.openai.com/api/docs/models/" + model;
  }
}

// 2027-01-01, USD/M standard short context. Input, read, short write, long write, output.
// https://developers.openai.com/api/docs/pricing/ and https://developers.openai.com/api/docs/models/<id>
const open = "https://developers.openai.com/api/docs/pricing/";
list("codex",open,"gpt-6.3-astra",[8,.4,10,20,40]);
list("codex",open,"gpt-6.2-sol",[2,.1,2.5,5,10]);
list("codex",open,"gpt-6.1-terra",[1,.05,1.25,2.5,5]);
list("codex",open,"gpt-6-luna",[.1,.01,.125,.25,.5]);
list("codex","","gpt-5.5",[5,.5,0,0,30]);
list("codex","","gpt-5.4",[2.5,.25,0,0,15]);
list("codex","","gpt-5.4-mini",[.75,.075,0,0,4.5]);
list("codex","","gpt-5.4-nano",[.2,.02,0,0,1.25]);
list("codex","","gpt-5.3-codex gpt-5.2 gpt-5.2-codex",[1.75,.175,0,0,14]);
list("codex","","gpt-5.1-codex-max gpt-5-codex",[1.25,.125,0,0,10]);
list("codex","","gpt-5.1-codex-mini",[.25,.025,0,0,2]);
// 2027-01-01 https://platform.claude.com/docs/en/about-claude/pricing
const anthropic = "https://platform.claude.com/docs/en/about-claude/pricing";
list("claude",anthropic,"claude-fable-5-2 claude-mythos-5-2",[8,.2,10,16,40]);
list("claude",anthropic,"claude-fable-5-1 claude-mythos-5-1",[10,.25,12.5,20,50]);
list("claude",anthropic,"claude-fable-5 claude-mythos-5",[10,1,12.5,20,50]);
list("claude",anthropic,"claude-opus-5-6 claude-opus-5-5",[4,.2,5,8,20]);
list("claude",anthropic,"claude-opus-5 claude-opus-4-8 claude-opus-4-7 claude-opus-4-6 claude-opus-4-5",[5,.5,6.25,10,25]);
list("claude",anthropic,"claude-sonnet-5-6 claude-sonnet-5-5",[2,.1,2.5,4,10]);
list("claude",anthropic,"claude-sonnet-5",[2,.2,2.5,4,10]);
list("claude",anthropic,"claude-sonnet-4-6 claude-sonnet-4-5 claude-sonnet-4",[3,.3,3.75,6,15]);
list("claude",anthropic,"claude-haiku-4-5",[1,.1,1.25,2,5]);
list("claude",anthropic,"claude-haiku-5-5",[.1,.01,.125,.2,.5]);

export function price(key: string, overrides: Prices) {
  const local = overrides[key];
  return Array.isArray(local) && local.length === 5 && local.every(n => Number.isFinite(n) && n >= 0) ? local : standard[key] ?? standard[undated(key)];
}
// Claude model IDs may end in a release date.
const undated = (key: string) => key.replace(/-\d{8}$/, "");
export const source = (key: string) => sources[key] ?? sources[undated(key)];

export function summarize(records: Day[], overrides: Prices) {
  let processed=0, turns=0, reported=0, estimated=0, cost=0, savings=0, partial=false, split=false, hasRates=false;
  const counts=[0,0,0,0], costs=[0,0,0,0], conversations=new Set<string>();
  for (const row of records) {
    if (row.conversation) conversations.add(row.conversation);
    turns+=row.turns;
    processed+=row.processed;
    partial ||= row.partial;
    const rates=price(keyOf(row), overrides);
    const writes=row.writes ?? 0, hour=row.hour ?? 0;
    const unknown=row.writes===null && row.provider!=="codex" || writes>0 && row.hour===null;
    split ||= unknown;
    const parts=[Math.max(0,row.input-row.cached-writes),row.cached,writes,row.output];
    parts.forEach((v,i)=>counts[i]+=v);
    if (row.cost_usd!==null) { cost+=row.cost_usd; reported+=row.turns; }
    if (!rates) continue;
    savings+=row.cached*(rates[0]-rates[1])/1e6;
    if (unknown || row.partial) continue;
    hasRates=true;
    const amounts=[parts[0]*rates[0],parts[1]*rates[1],(writes-hour)*rates[2]+hour*rates[3],parts[3]*rates[4]];
    amounts.forEach((v,i)=>costs[i]+=v/1e6);
    if (row.cost_usd===null) {
      estimated+=row.turns;
      cost+=amounts.reduce((a,b)=>a+b,0)/1e6;
    }
  }
  return { processed, counts, costs, turns, reported, estimated, priced:reported+estimated, partial, split, hasRates,
    conversations:conversations.size, savings:records.some(r=>price(keyOf(r),overrides))?savings:null, cost_usd:reported+estimated?cost:null };
}

export function grouped(rows: Day[], key: (row:Day)=>string, overrides:Prices) {
  const groups = new Map<string,Day[]>();
  for (const row of rows) {
    const k=key(row);
    if (!groups.has(k)) groups.set(k,[]);
    groups.get(k)!.push(row);
  }
  return [...groups].map(([key,items])=>({key,items,...summarize(items,overrides)}));
}
