import { eligible, profileKey } from "./Profiles";
import { useId, useRef, useState, type RefObject } from "react";
import { accessHelp, agentCopy, agentNotice } from "./agentCopy";
import {
  accessLevels, favoriteKey, foldModels, favoritesKey, isTrusted, knownModels, loadFavorites, parseFavorite,
  providerCapabilities, providerNames, providerReadiness, providers, subagentSupported, type Choice, type Model,
} from "./agents";
import { ProviderLogo } from "./Logo";
import { writeDevice } from "./device";
import { Icon } from "./Icon";
import { isDesktop } from "./WindowControls";
import type { Language } from "./language";
import type { AgentStatus, Provider } from "./workspaceApi";
import "./models.css";

type Tab = Provider | "favorites";
type Row = Model & { provider: Provider };

type Props = {
  preview?: boolean;
  project: number;
  ownTree: boolean;
  child: boolean;
  language: Language;
  menu: RefObject<HTMLDivElement | null>;
  agent?: AgentStatus;
  folder: string;
  choice: Choice;
  model?: Model;
  effort?: string;
  modelsOf: (provider: Provider) => Model[] | undefined;
  waiting: boolean;
  locked: boolean;
  sending: boolean;
  fresh: boolean;
  modifier: string;
  pick: (choice: Choice) => void;
  rescan: () => void;
  connect: (provider: Provider) => void;
  disconnect: () => void;
};

export function ModelMenu(props: Props) {
  const { language, menu, agent, folder, choice, model, effort, modelsOf, waiting, locked, sending, fresh, modifier } = props;
  const a = agentCopy[language];
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const [tab, setTab] = useState<Tab>(choice.provider);
  const [query, setQuery] = useState("");
  const [all, showAll] = useState(false);
  const [, refreshFavorites] = useState(0);
  const favorites = loadFavorites(choice.profile);
  const scope = (p: Provider) => p === choice.provider ? choice.profile ?? p : p;
  const candidates = agent?.profiles?.filter(p => eligible(p,props.project) && (!props.child || subagentSupported(agent,p.provider))) ?? [];
  const currentProfile = candidates.find(p => profileKey(p) === scope(choice.provider));
  const connected = agent && agent.phase !== "offline" && agent.profile === scope(agent.provider) ? agent.provider : undefined;
  const needle = query.trim().toLocaleLowerCase(language);

  function opened() {
    const box = button.current!.getBoundingClientRect();
    const edge = button.current!.closest("form")!.getBoundingClientRect().right;
    const width = Math.min(560, innerWidth - 16);
    const style = menu.current!.style;
    style.width = width + "px";
    style.left = Math.max(8, Math.min(edge - width, innerWidth - width - 8)) + "px";
    style.bottom = innerHeight - box.top + 10 + "px";
    style.maxHeight = Math.max(200, box.top - 20) + "px";
    setTab(!sending && favorites.length ? "favorites" : choice.provider);
    setQuery("");
    showAll(false);
    props.rescan();
    if (matchMedia("(pointer: fine)").matches) search.current?.focus();
  }

  function star(row: Row) {
    const key = favoriteKey(row.provider, row.id);
    const next = favorites.includes(key) ? favorites.filter(item => item !== key) : [...favorites, key];
    refreshFavorites(n => n + 1);
    writeDevice(favoritesKey(choice.profile), next);
  }

  const provider = tab === "favorites" ? undefined : tab;
  const shownProvider = provider ?? choice.provider;
  const readiness = provider && (agent?.provider !== provider || agent.profile === scope(provider)) && providerReadiness(agent, provider);
  const known = provider && modelsOf(provider);
  const listed: Row[] = provider
    ? (known?.length ? known : [{ id: "", name: a.defaultModel }]).map(item => ({ ...item, provider }))
    : favorites.map(parseFavorite).flatMap(item => {
      const found = (modelsOf(item.provider) ?? knownModels(item.provider))?.find(entry => entry.id === item.id);
      return found ? [{ ...found, provider: item.provider }] : [];
    });
  const matches = listed.filter(row => candidates.some(p => profileKey(p) === scope(row.provider)) && (!props.child || subagentSupported(agent, row.provider)) && (row.name + " " + row.id).toLocaleLowerCase(language).includes(needle));
  const selected = choice.provider === provider ? model?.id ?? null : null;
  const rows = needle || all || !provider ? matches : foldModels(matches, selected);
  const launcher = candidates.find(p => profileKey(p) === scope(shownProvider));
  const setup = provider && (launcher?.executable ? launcher.issue : agent?.[provider]);
  const ask = provider && !setup && !isTrusted(scope(provider), folder, props.project);
  const staleModel = !!provider && choice.provider === provider && !!choice.model && !!known && !known.some(item => item.id === choice.model);
  const needsModel = !!provider && connected === provider && !!known?.length && !agent?.models.current && !(choice.provider === provider && choice.model);
  const emptyLiveModels = !!provider && connected === provider && !!known && known.length === 0;
  const authNote = !setup && readiness
    ? readiness.auth === "required" || readiness.auth === "unsupported" ? a.authNeeded
      : readiness.auth === "unknown" ? a.authUnknown : undefined
    : undefined;
  const blocked = locked || waiting;

  function pick(row: Row) {
    if (blocked || setup) return;
    props.pick({ profile: scope(row.provider), provider: row.provider, access: choice.access, model: row.id || null });
    setTab(row.provider);
  }

  function move(step: number) {
    const items = [...menu.current!.querySelectorAll<HTMLElement>(".model-pick")];
    const next = items.indexOf(document.activeElement as HTMLElement) + step;
    if (next < 0) search.current?.focus();
    else items[Math.min(next, items.length - 1)]?.focus();
  }

  return <>
    <button ref={button} type="button" className="model-button" popoverTarget={id} aria-haspopup="dialog"
      title={a.choose} aria-label={[a.choose, providerNames[choice.provider], model?.name, effort].filter(Boolean).join(" · ")}>
      <ProviderLogo provider={choice.provider} />
      <span className="truncate">{[currentProfile?.name, model?.name ?? choice.model].filter(Boolean).join(" · ") || providerNames[choice.provider]}</span>
      {effort && <small>{effort}</small>}
    </button>
    <div ref={menu} id={id} popover="auto" role="dialog" aria-label={a.choose} className="model-menu"
      onToggle={event => { if (event.newState === "open") opened(); }}
      onKeyDown={event => {
        if ((event.ctrlKey || event.metaKey) && /^[1-9]$/.test(event.key)) {
          event.preventDefault();
          const row = rows[Number(event.key) - 1];
          if (row) pick(row);
        } else if (event.key === "Enter" && event.target === search.current) {
          event.preventDefault();
          if (needle && rows[0]) pick(rows[0]);
        } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
          event.preventDefault();
          move(event.key === "ArrowDown" ? 1 : -1);
        }
      }}>
      <div className="model-rail" role="group" aria-label={a.provider}>
        <button type="button" aria-pressed={tab === "favorites"} title={a.favorites} aria-label={a.favorites}
          onClick={() => setTab("favorites")}><Icon name="star" /></button>
        {providers.filter(item => !props.child || subagentSupported(agent, item)).filter(item => item !== "acp" || !agent?.acp || candidates.some(p => p.provider === "acp" && p.executable) || choice.provider === "acp").map(item =>
          <button key={item} type="button" aria-pressed={tab === item} title={providerNames[item]} aria-label={providerNames[item]}
            data-off={!!agent?.[item]} onClick={() => { setTab(item); showAll(false); }}>
            <ProviderLogo provider={item} />
          </button>)}
      </div>
      <div className="model-list">
        <label className="model-search"><Icon name="search" />
          <input ref={search} type="search" maxLength={100} placeholder={a.findModel} aria-label={a.findModel}
            value={query} onChange={event => setQuery(event.target.value)} />
        </label>
        <div className="model-scroll">
          <label className="profile-picker">{language === "tr" ? "Profil" : "Profile"}
            <select disabled={blocked} value={launcher ? profileKey(launcher) : ""} onChange={event => {
              const p = candidates.find(p => profileKey(p) === event.target.value);
              if (p) {
                props.pick({provider:p.provider,profile:profileKey(p),model:null,access:choice.access});
                setTab(p.provider);

              }
            }}>
              {!launcher && <option value="" disabled>{language === "tr" ? "Profil seç" : "Choose profile"}</option>}
              {candidates.map(p => <option key={p.id} value={profileKey(p)}>{providerNames[p.provider]} · {p.name}</option>)}
            </select>
          </label>
          {provider && <h3>
            {providerNames[provider]}
            {connected === provider && agent?.version && <small>v{agent.version}</small>}
            {connected === provider && <span className="dot online" title={a.ready} />}
            {authNote && <small>{authNote}</small>}
          </h3>}
          {setup ? <p role="status">{agentNotice(language, setup)}
            {!launcher?.executable && provider !== "acp" && <code> BRAINCODE_{provider!.toUpperCase()}</code>}</p> : <>
            {staleModel && provider && <p role="status">{a.modelStale}{" "}
              <button type="button" disabled={blocked} onClick={() => props.pick({ profile:scope(provider), provider, access: choice.access, model: null })}>
                {a.clearModel}
              </button></p>}
            {needsModel && <p role="status">{a.modelRequired}</p>}
            {emptyLiveModels && <p role="status">{a.emptyModelList}</p>}
            {!rows.length && <p>{needle ? a.noModels : a.noFavorites}</p>}
            {rows.map((row, i) => {
              const current = choice.provider === row.provider && (model?.id ?? "") === row.id;
              const favorite = favorites.includes(favoriteKey(row.provider, row.id));
              return <div className="model-row" key={row.provider + row.id}>
                <button type="button" className="model-pick" aria-pressed={current} disabled={blocked || !!setup} onClick={() => pick(row)}>
                  <ProviderLogo provider={row.provider} />
                  <span className="truncate">{row.name}</span>
                  {current && <Icon name="check" />}
                  {isDesktop() && i < 9 && <kbd>{modifier}+{i + 1}</kbd>}
                </button>
                {row.id && <button type="button" className="square model-star" aria-pressed={favorite}
                  title={favorite ? a.unfavorite : a.favorite} aria-label={(favorite ? a.unfavorite : a.favorite) + " · " + row.name}
                  onClick={() => star(row)}><Icon name="star" /></button>}
              </div>;
            })}
            {rows.length < matches.length && <button type="button" className="model-more" onClick={() => showAll(true)}>
              {a.showMore} · {matches.length - rows.length}</button>}
            {!props.preview && provider && candidates.some(p => profileKey(p) === scope(provider)) && connected !== provider && <div className="model-connect">
              {ask && <>
                <b>{a.trustFolder}</b>
                <code>{folder}</code>
                {launcher?.executable && <code>{launcher.executable}</code>}
                <p>{providerCapabilities(agent, provider)?.verifiedReadOnly !== "supported" ? a.trust : a.readerTrust} {accessHelp(language, provider, choice.access)}</p>
              </>}
              <button type="button" className="primary" disabled={blocked} onClick={() => props.connect(provider)}>
                {ask ? sending ? a.trustSend : a.trustConnect : known ? a.refreshModels : a.fetchModels}
              </button>
            </div>}
          </>}
        </div>
      </div>
      {shownProvider === choice.provider && !!model?.efforts?.length && <div className="model-efforts" role="group" aria-label={a.effort}>
        <h3>{a.effort}</h3>
        {model.efforts.map(value => <button key={value} type="button" aria-pressed={effort === value} disabled={blocked}
          onClick={() => props.pick({ ...choice, model: model.id, effort: value })}>
          {value}{effort === value && <Icon name="check" />}
        </button>)}
      </div>}
      <div className="model-foot">
        <div className="access" role="group" aria-label={a.access}>
          {accessLevels.map(level => <button key={level} type="button" aria-pressed={choice.access === level} disabled={blocked || (level !== "read" && (!!choice.plan || (props.child && (!props.ownTree || level === "edit"))))}
            title={accessHelp(language, shownProvider, level)} onClick={() => props.pick({ ...choice, access: level })}>
            {level === "read" && <Icon name="lock" />}{a.levels[level]}</button>)}
        </div>
        {connected && !waiting && <button type="button" disabled={locked} onClick={props.disconnect}>{providerNames[connected]} · {a.disconnect}</button>}
        <small>{props.child && a.childLimit + " "}{accessHelp(language, shownProvider, choice.access)}{" "}
          {providerCapabilities(agent, shownProvider)?.verifiedReadOnly === "partial" ? a.cliRules
            : providerCapabilities(agent, shownProvider)?.verifiedReadOnly === "unsupported" ? a.limits
              : a.readerLimits}
          {fresh && " " + a.privacy}</small>
      </div>
    </div>
  </>;
}
