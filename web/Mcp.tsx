import { useEffect, useState } from "react";
import type { Language } from "./language";
import { ExtensionRow, type SkillAction } from "./Slash";
import { post, type Project } from "./workspaceApi";
import { Icon } from "./Icon";

type Config = { name: string; command: string; args: string[]; url: string; values: Record<string, string | null>; source?: string };
type Server = Config & { everywhere: boolean; project: boolean | null; enabled: boolean };
type Sources = { items: Config[]; skipped: number };
const blank: Config = { name: "", command: "", args: [], url: "", values: {} };
const copy = {
  en: {
    add: "Add server", take: "Take from this computer", name: "Name", local: "Local command",
    args: "Arguments, one per line", url: "HTTP address", environment: "Environment variables", headers: "Headers",
    cancel: "Cancel", save: "Save", remove: "Remove", hidden: "Hidden", variable: "Add field", key: "Name", value: "Value",
    reset: "Reset this project", empty: "No servers yet.", none: "No compatible servers found.", list: "Choose a server to review",
    timing: "Servers start off. Default follows Everywhere. Changes apply to the next session.",
    limits: "MCP is off in read-only and Second Brain sessions. Each tool call needs approval.",
    providers: "Agent support", support: "Claude can use local and HTTP servers. Codex, ACP and Copilot use local tools only. HTTP is unsupported there because approval cannot be guaranteed. Antigravity is unsupported. Servers in your own Claude and Codex settings stay off here until you import them. Copilot and Antigravity may still start theirs.",
    public: "Keep secrets out of commands, arguments and URLs. Use ${NAME} in a field below. Use HTTPS for remote credentials.",
    trust: "Only enable servers you trust. Local commands run with your permissions when the session starts.",
    confirm: "Store hidden values in the local database? The database is unencrypted. Cancel to replace them with ${NAME}.",
    failed: "Check the name, command or URL and fields. Re-enter hidden values when changing the destination.",
    duplicate: "That name is already in use.", omitted: "Unsupported entries skipped", loading: "Loading…", retry: "Retry",
    edit: "Edit server", replace: "Enter a variable reference or a new value to replace a hidden value.",
  },
  tr: {
    add: "Sunucu ekle", take: "Bu bilgisayardan al", name: "Ad", local: "Yerel komut",
    args: "Argümanlar, her satıra bir tane", url: "HTTP adresi", environment: "Ortam değişkenleri", headers: "HTTP başlıkları",
    cancel: "İptal", save: "Kaydet", remove: "Kaldır", hidden: "Gizli", variable: "Alan ekle", key: "Ad", value: "Değer",
    reset: "Bu projeyi sıfırla", empty: "Henüz sunucu yok.", none: "Uyumlu sunucu bulunamadı.", list: "İncelemek için sunucu seç",
    timing: "Sunucular kapalı başlar. Varsayılan, Her yerde ayarını izler. Değişiklikler sonraki oturumda uygulanır.",
    limits: "Salt okunur oturumlarda ve Second Brain’de MCP kapalıdır. Her araç çağrısı onay ister.",
    providers: "Ajan desteği", support: "Claude yerel ve HTTP sunucularını kullanabilir. Codex, ACP ve Copilot yalnızca yerel araçları kullanır. HTTP çağrılarında onay garanti edilemediği için HTTP desteklenmez. Antigravity desteklenmez. Claude ve Codex’in kendi ayarındaki sunucular, içe aktarana kadar burada kapalıdır. Copilot ve Antigravity kendi sunucularını yine de başlatabilir.",
    public: "Komut, argüman ve adrese gizli bilgi yazma. Aşağıdaki alanlarda ${AD} kullan. Uzak sunucuya kimlik bilgisi göndermek için HTTPS kullan.",
    trust: "Yalnızca güvendiğin sunucuları aç. Yerel komutlar oturum başında senin yetkilerinle çalışır.",
    confirm: "Gizli değerler yerel veritabanına kaydedilsin mi? Veritabanı şifrelenmemiştir. ${AD} kullanmak için iptal et.",
    failed: "Adı, komutu veya adresi ve alanları kontrol et. Hedefi değiştirdiysen gizli değerleri yeniden gir.",
    duplicate: "Bu ad zaten kullanılıyor.", omitted: "Atlanan uyumsuz kayıtlar", loading: "Yükleniyor…", retry: "Tekrar dene",
    edit: "Sunucuyu düzenle", replace: "Gizli değeri değiştirmek için bir değişken adı veya yeni değer gir.",
  },
};

function Editor({ initial, edit, language, busy, close, save }: {
  initial: Config; edit: boolean; language: Language; busy: boolean; close: () => void; save: (body: object) => void;
}) {
  const t = copy[language];
  const [http, toggle] = useState(!!initial.url);
  const [fields, set] = useState(() => Object.entries(initial.values).map(([key, value]) => ({ key, value })));
  const literal = fields.some(f => f.value === null ? !edit : !/^(Bearer )?\$\{[a-zA-Z_]\w*\}$/.test(f.value));
  return <form className="mcp-editor" autoComplete="off" onSubmit={event => {
    event.preventDefault();
    if (literal && !confirm(t.confirm)) return;
    const data = new FormData(event.currentTarget);
    const text = (key: string) => String(data.get(key) ?? "").trim();
    const config = { name: text("name"), command: text("command"), url: text("url"),
      args: text("args").split("\n").filter(Boolean),
      values: Object.fromEntries(fields.filter(f => f.value !== null).map(f => [f.key, f.value])) };
    save({ type: "save", config, edit, confirmed: literal, source: initial.source, hidden: fields.filter(f => f.value === null).map(f => f.key) });
  }}>
    <fieldset disabled={busy}>
      <legend>{edit ? t.edit : t.add}</legend>
      <div className="mcp-fields">
        <label>{t.name}<input name="name" defaultValue={initial.name} readOnly={edit || !!initial.source} required maxLength={96} pattern="[A-Za-z0-9][A-Za-z0-9_\-]*" placeholder="docs" /></label>
        <label>{language === "tr" ? "Bağlantı" : "Connection"}
          <select value={http ? "http" : "local"} onChange={e => { toggle(e.target.value === "http"); set([]); }}>
            <option value="local">{t.local}</option><option value="http">HTTP</option>
          </select>
        </label>
      </div>
      {http ? <label>{t.url}<input name="url" type="url" required defaultValue={initial.url} placeholder="https://example.org/mcp" /></label> : <>
        <label>{t.local}<input name="command" required defaultValue={initial.command} placeholder="node" /></label>
        <label>{t.args}<textarea name="args" rows={2} defaultValue={initial.args.join("\n")} placeholder="/path/to/server.js" /></label>
      </>}
      <small>{t.public}</small>
      <div className="set-foot"><b>{http ? t.headers : t.environment}</b>
        <button type="button" onClick={() => set([...fields, { key: "", value: "" }])}>+ {t.variable}</button></div>
      {fields.map(({ key, value }, i) => <div className="mcp-pair" key={i}>
        <input required aria-label={t.key} placeholder={http ? "Authorization" : "API_KEY"} value={key} readOnly={value === null}
          onChange={e => set(fields.map((f, n) => n === i ? { ...f, key: e.target.value } : f))} />
        <input type={value && /^(Bearer )?\$\{[a-zA-Z_]\w*\}$/.test(value) ? "text" : "password"} autoComplete="new-password" required={value !== null} aria-label={t.value} placeholder={value === null ? t.hidden : "${API_KEY}"} value={value ?? ""}
          onChange={e => set(fields.map((f, n) => n === i ? { ...f, value: e.target.value } : f))} />
        <button type="button" className="square" aria-label={t.remove + " " + key} onClick={() => set(fields.filter((_, n) => n !== i))}><Icon name="trash" /></button>
      </div>)}
      {fields.some(f => f.value === null) && <small>{t.replace}</small>}
      <div className="form-buttons">
        <button type="button" className="secondary" onClick={close}>{t.cancel}</button>
        <button className="primary" disabled={new Set(fields.map(f => f.key)).size !== fields.length}>{t.save}</button>
      </div>
    </fieldset>
  </form>;
}

export function Mcp({ project, language }: { project: Project; language: Language }) {
  const t = copy[language];
  const [items, list] = useState<Server[]>();
  const [sources, show] = useState<Sources>();
  const [editor, open] = useState<Config>();
  const [busy, wait] = useState(false);
  const [error, fail] = useState("");
  const context = { project: project.id, folder: project.folder, chat: project.chat };
  async function request(body: object, discover = false) {
    wait(true); fail("");
    try {
      if (discover) show(await post<Sources>("mcp", { ...context, ...body }));
      else { list(await post<Server[]>("mcp", { ...context, ...body })); open(undefined); show(undefined); }
    } catch (e) { fail(e instanceof Error && e.message === "duplicate" ? t.duplicate : t.failed); }
    finally { wait(false); }
  }
  useEffect(() => { void request({ type: "list" }); }, []);
  const change = (action: SkillAction) => request({ type: "set", action });
  return <div className="skill-inventory">
    <section className="collection">
      <p>{t.limits}</p>
      <details><summary>{t.providers}</summary><p>{t.support}</p><p>{t.trust}</p></details>
      {!editor && !sources && <>
        <button className="secondary" disabled={busy} onClick={() => open(blank)}>{t.add}</button>
        <button className="secondary" disabled={busy} onClick={() => request({ type: "discover" }, true)}>{t.take}</button>
      </>}
      {sources && !editor && <fieldset>
        <legend>{sources.items.length ? t.list : t.none}</legend>
        {sources.items.map(s => <button key={s.source + s.name} className="secondary" onClick={() => open(s)}>{s.name} · {s.source}</button>)}
        {!!sources.skipped && <p>{t.omitted} · {sources.skipped}</p>}
        <button className="secondary" onClick={() => show(undefined)}>{t.cancel}</button>
      </fieldset>}
      {editor && <Editor initial={editor} edit={!editor.source && !!editor.name} language={language} busy={busy} save={request} close={() => { open(undefined); fail(""); }} />}
      {busy && <p role="status">{t.loading}</p>}
      {error && <p role="alert">{error} {!editor && <button onClick={() => request({ type: "list" })}>{t.retry}</button>}</p>}
    </section>
    <h4>{project.name}</h4>
    <p>{t.timing}</p>
    {items?.some(s => s.project !== null) && <button disabled={busy || !!editor} onClick={() => change({ type: "reset" })}>{t.reset}</button>}
    {items?.length === 0 && <p>{t.empty}</p>}
    {items?.map(item => <ExtensionRow key={item.name} item={item} language={language} saving={busy || !!editor}
      save={change} edit={() => { show(undefined); open(item); }} remove={() => {
        if (confirm(t.remove + " · " + item.name + "?")) void request({ type: "remove", name: item.name, confirmed: true });
      }}>
      <span>{item.url || item.command}</span>
      <small>{item.url ? "HTTP" : t.local}{Object.values(item.values).includes(null) && " · " + t.hidden}</small>
    </ExtensionRow>)}
  </div>;
}
