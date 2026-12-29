import { expect, test } from "vitest";
import { defaults, entries, filter, origins, visible } from "./inboxData";
import { vi } from "vitest";

test("shared origins load once, without standalone conversations", async () => {
  const fetch = vi.fn(async () => Response.json("demo/shared"));
  vi.stubGlobal("fetch",fetch);
  try {
    const projects = [1,2,-1].map(id => ({ id,folder:String(id),name:"demo",archived:false,pinned:false,shared:false }));
    const result = await origins(projects,new AbortController().signal);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(result).toHaveLength(1);
    expect(result[0].projects).toHaveLength(2);
  } finally { vi.unstubAllGlobals(); }
});

test("review requests take precedence and filters combine with search", () => {
  const rows = entries([{ repo:"demo/test",projects:[],viewer:"me",items:[{
    title:"<img> Fix",number:42,author:{login:"me"},state:"OPEN",updatedAt:"",createdAt:"",
    assignees:{nodes:[]},reviewRequests:{nodes:[{requestedReviewer:{login:"me"}}]},
    labels:{nodes:[{name:"good first"}]},comments:{totalCount:0},
  }] }]);
  expect(filter(rows,{ ...defaults,group:"requested",search:'fix #42 @me label:"good first"' })).toHaveLength(1);
  expect(filter(rows,{ ...defaults,author:"other" })).toHaveLength(0);
});

import { patchLines } from "./ReviewCode";
test("ignore whitespace keeps context and real changes", () => {
  const patch = "@@ -1,2 +1,2 @@\n-a b\n+a  b\n same\n-old\n+new";
  expect(patchLines(patch,true)).toEqual(["@@ -1,2 +1,2 @@"," a  b"," same","-old","+new"]);
  expect(patchLines(patch,false)).toEqual(patch.split("\n"));
});

test("template comments stay hidden, code keeps them", () => {
  expect(visible("<!-- fill\nthis in -->\nFix `<!-- a -->` now\n```html\n<!-- b -->\n```\n<!-- open")).toBe(
    "Fix `<!-- a -->` now\n```html\n<!-- b -->\n```");
});
