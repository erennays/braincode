import { expect, test } from "vitest";
import { grouped, summarize, type Day } from "./prices";

const row:Day={date:"2026-12-31",provider:"claude",model:"claude-sonnet-4-6",conversation:"1",input:4e6,cached:1e6,writes:2e6,hour:1e6,output:1e6,processed:5e6,turns:1,priced:0,cost_usd:null,partial:false};
test("usage prices distinguish both write durations, missing splits and actual charges",()=>{
  expect(summarize([row],{})).toMatchObject({cost_usd:28.05,savings:2.7,counts:[1e6,1e6,2e6,1e6]});
  expect(summarize([{...row,writes:null}],{})).toMatchObject({cost_usd:null,split:true});
  expect(summarize([{...row,model:"unknown"}],{}).priced).toBe(0);
  expect(summarize([{...row,model:"claude-sonnet-4-6-20260201"}],{}).cost_usd).toBe(28.05);
  const rows=[row,{...row,cost_usd:1,date:"2026-12-30"}];
  const custom={"claude/claude-sonnet-4-6":[1,0,1,2,3]};
  expect(summarize(rows,custom)).toMatchObject({cost_usd:8,reported:1,estimated:1,conversations:1});
  expect(grouped(rows,x=>x.date,custom).reduce((n,d)=>n+d.cost_usd!,0)).toBe(8);
});
