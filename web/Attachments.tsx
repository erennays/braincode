import { useEffect, useState } from "react";
import { Icon } from "./Icon";
import { agentCopy } from "./agentCopy";
import type { Held } from "./attachments";
import type { Language } from "./language";
import { post, type Attachment, type AttachmentInfo } from "./workspaceApi";
import "./attachments.css";

const source = (file: Attachment) => "data:" + file.mime + ";base64," + file.data;
const isImage = (mime: string) => mime !== "text/plain";

export function HeldFiles({ files, language, remove }: { files: Held[]; language: Language; remove?: (key: number) => void }) {
  const a = agentCopy[language];
  return <div className="held-files">
    {files.map(file => <div key={file.key} title={file.name}>
      {isImage(file.mime) ? <img src={source(file)} alt="" /> : <Icon name="file" />}
      <span className="truncate">{file.name}</span>
      <button type="button" className="square" disabled={!remove} title={a.removeFile} aria-label={a.removeFile + " · " + file.name}
        onClick={() => remove?.(file.key)}><Icon name="close" /></button>
    </div>)}
  </div>;
}

export function SentFile({ info, chat }: { info: AttachmentInfo; chat: number }) {
  const [file, setFile] = useState<Attachment>();
  const [open, setOpen] = useState(false);
  const image = isImage(info.mime);
  useEffect(() => {
    if (file || !(image || open)) return;
    const controller = new AbortController();
    post<Attachment>("attachment", { chat, id: info.id }, controller.signal).then(setFile).catch(() => { /* The name stays visible. */ });
    return () => controller.abort();
  }, [chat, info.id, image, open, file]);
  return <div className="sent-file" data-open={open}>
    <button type="button" aria-expanded={open} title={info.name} onClick={() => setOpen(!open)}>
      {image && file ? <img src={source(file)} alt={info.name} /> : <><Icon name="file" /><span className="truncate">{info.name}</span></>}
    </button>
    {open && !image && file && <pre className="step-detail" tabIndex={0}>{file.data}</pre>}
  </div>;
}
