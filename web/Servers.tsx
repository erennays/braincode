import { useEffect, useRef, useState } from "react";
import { Icon } from "./Icon";
import type { Language } from "./language";
import { post, type Project } from "./workspaceApi";

type List = Record<string, "terminal" | "agent">;
let next = 0;

export function Servers({ project, language }: { project: Project; language: Language }) {
  const [list, set] = useState<List>({});
  const [all, expand] = useState(false);
  const anchor = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const controller = new AbortController();
    let timer: number | undefined;
    let visible = false;
    let pending = false;
    async function refresh() {
      clearTimeout(timer);
      if (pending || !visible || document.hidden || controller.signal.aborted) return;
      const delay = next - performance.now();
      if (delay > 0) {
        timer = window.setTimeout(refresh, delay);
        return;
      }
      pending = true;
      next = performance.now() + 5000;
      try {
        const data = await post<List | "unsupported">("servers", { project: project.id }, controller.signal);
        if (data === "unsupported") return;
        set(data);
      } catch { set({}); }
      if (controller.signal.aborted) return;
      pending = false;
      timer = window.setTimeout(refresh, 5000);
    }
    const observer = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; void refresh(); });
    observer.observe(anchor.current!.closest(".info-card")!);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      controller.abort();
      clearTimeout(timer);
      observer.disconnect();
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [project.id]);
  const tr = language === "tr";
  const rows = Object.entries(list);
  return <><span ref={anchor} hidden />
    {rows.length > 0 && <section className="servers">
      <hr /><small>{tr ? "Sunucular" : "Servers"}</small>
      {rows.slice(0, all ? undefined : 4).map(([port, kind]) =>
        <a key={port} href={"http://localhost:" + port + "/"} target="_blank" rel="noopener noreferrer">
          <Icon name="globe" /><span>localhost:{port}<small className="truncate">{kind === "terminal" ? "Terminal" : tr ? "Ajan" : "Agent"} · {project.name}</small></span>
        </a>)}
      {!all && rows.length > 4 && <button className="agent-row" onClick={() => expand(true)}><Icon name="down" />{rows.length - 4} {tr ? "tane daha göster" : "more"}</button>}
    </section>}
  </>;
}
