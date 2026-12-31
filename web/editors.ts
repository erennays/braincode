import type { Language } from "./language";

const names: Record<string, string> = {
  clion: "CLion", webstorm: "WebStorm", pycharm: "PyCharm", rustrover: "RustRover", goland: "GoLand", rider: "Rider", phpstorm: "PhpStorm",
  code: "VS Code", cursor: "Cursor", windsurf: "Windsurf", zed: "Zed", codium: "VSCodium", subl: "Sublime Text", idea: "IntelliJ IDEA",
};
export const editorName = (id: string, language: Language) => names[id] ?? (language === "tr" ? "Dosya yöneticisi" : "File manager");
export const openIn = (id: string, language: Language) => language === "tr"
  ? id in names ? `${names[id]} ile aç` : "Dosya yöneticisinde aç"
  : id in names ? `Open in ${names[id]}` : "Open in file manager";
/** The chosen program may be missing on this computer. */
export const chosenEditor = (available: string[], choice: unknown) => available.find(id => id === choice) ?? available[0];
