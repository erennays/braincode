import { useEffect, useState } from "react";
import { providerNames } from "./agents";
import type { Language } from "./language";
import { post } from "./workspaceApi";

type Grants = { codex: boolean; claude: boolean };
type Status = { grants: Grants | null; running: boolean; files: number; total: number; bytes: number; skipped: number };
const off = { codex:false, claude:false };
const copy = {
  en:{
    question:"Also count use outside BrainCode?", title:"External usage",
    detail:"Read local CLI history for the providers you allow. Only counts, model, date and one-way keys for sessions and duplicates are saved, with file positions to resume. No messages are saved. Nothing leaves this computer. Antigravity’s binary records have no verified usage format.",
    later:"Not now", allow:"Allow selected", erase:"Delete imported history", confirm:"Delete only imported counts and stop counting? CLI files will stay intact.",
    stop:"Stop", scanning:"Reading history", skipped:"Files skipped", failed:"Could not update usage history.", removed:"Imported history deleted."
  },
  tr:{
    question:"BrainCode dışındaki kullanım da sayılsın mı?", title:"Harici kullanım",
    detail:"İzin verdiğin sağlayıcıların yerel CLI geçmişi okunur. Yalnızca sayımlar, model, tarih, oturum ve tekrarlar için tek yönlü anahtarlar ve devam etmek için dosya konumu saklanır. Mesajlar kaydedilmez. Bilgisayardan veri çıkmaz. Antigravity’nin ikili kayıtlarında kullanım biçimi doğrulanamadı.",
    later:"Şimdi değil", allow:"Seçilenlere izin ver", erase:"İçe aktarılan geçmişi sil", confirm:"Yalnızca içe aktarılan sayımlar silinip sayma kapatılsın mı? CLI dosyaları korunacak.",
    stop:"Durdur", scanning:"Geçmiş okunuyor", skipped:"Atlanan dosya", failed:"Kullanım geçmişi güncellenemedi.", removed:"İçe aktarılan geçmiş silindi."
  }
};
export function UsageHistory({language,refresh,reload}:{
  language:Language;refresh?:number;reload?:(update:(n:number)=>number)=>void;
}) {
  const t=copy[language];
  const settings=refresh===undefined;
  const [state,set]=useState<Status>();
  const [chosen,choose]=useState(off);
  const [notice,say]=useState("");
  const [busy,wait]=useState(false);
  const [version,bump]=useState(0);
  useEffect(()=>{
    const controller=new AbortController();
    let timer:ReturnType<typeof setTimeout>;
    async function read(start:boolean) {
      try {
        const next=await post<Status>("usage-history",{action:start?"start":"status"},controller.signal);
        if (controller.signal.aborted) return;
        set(next);
        if (!settings && (next.grants?.claude || next.grants?.codex)) reload?.(n=>n+1);
        if(next.running) timer=setTimeout(()=>void read(false),900);
      } catch { if(!controller.signal.aborted) say(t.failed); }
    }
    void read(!settings);
    return ()=>{controller.abort();clearTimeout(timer);};
  },[settings,refresh,version,reload,t.failed]);
  async function change(action:string,grants?:Grants) {
    wait(true);
    try {
      set(await post<Status>("usage-history",{action,grants}));
      say(action==="delete"?t.removed:"");
      if(action==="save"&&!settings) bump(n=>n+1);
      if(action==="stop") reload?.(n=>n+1);
    } catch { say(t.failed); } finally { wait(false); }
  }
  if(!state) return notice?<small role="alert">{notice}</small>:null;
  const grants=state.grants??chosen;
  return <>
    {(settings||!state.grants)&&<section className="history-permission">
      <h3>{settings?t.title:t.question}</h3>
      <p>{t.detail}</p>
      <div>{(["codex","claude"] as const).map(p=><label key={p}>
        <input type="checkbox" disabled={busy} checked={grants[p]} onChange={()=>{
          const next={...grants,[p]:!grants[p]};
          if(settings) void change("save",next); else choose(next);
        }}/>{providerNames[p]}</label>)}
        {settings?<button disabled={busy} onClick={()=>{if(window.confirm(t.confirm)) void change("delete");}}>{t.erase}</button>:<>
          <button disabled={busy} onClick={()=>void change("save",off)}>{t.later}</button>
          <button className="primary" disabled={busy||!chosen.codex&&!chosen.claude} onClick={()=>void change("save",chosen)}>{t.allow}</button>
        </>}
      </div>
    </section>}
    {state.running&&<div className="row" role="status">{t.scanning} · {state.files}/{state.total} · {Math.floor(state.bytes/1e6)} MB
      <button disabled={busy} onClick={()=>void change("stop")}>{t.stop}</button></div>}
    {!!state.skipped&&<small>{t.skipped} · {state.skipped}</small>}
    {notice&&<small role="status">{notice}</small>}
  </>;
}
