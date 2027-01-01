import { isDesktop } from "./WindowControls";
import type { Language } from "./language";
import { responsibility } from "./responsibility";

type Copy = Record<Language, string>;
export const sections = [
  { id: "general", title: { en: "General", tr: "Genel" } },
  { id: "appearance", title: { en: "Appearance", tr: "Görünüm" } },
  { id: "sidebar", title: { en: "Sidebar", tr: "Kenar çubuğu" } },
  { id: "chat", title: { en: "Conversation", tr: "Sohbet" } },
  { id: "shortcuts", title: { en: "Shortcuts", tr: "Kısayollar" } },
  { id: "accounts", title: { en: "Accounts and models", tr: "Hesaplar ve modeller" }, group: { en: "Agents", tr: "Ajanlar" } },
  { id: "skills", title: { en: "Skills", tr: "Skills" } },
  { id: "mcp", title: { en: "MCP", tr: "MCP" } },
  { id: "automation", title: { en: "Automation", tr: "Otomasyon" } },
  { id: "phone", title: { en: "Phone and tablet", tr: "Telefon ve tablet" }, group: { en: "Connections", tr: "Bağlantılar" } },
  { id: "brain", title: { en: "Second Brain", tr: "Second Brain" } },
  { id: "updates", title: { en: "Updates", tr: "Güncellemeler" }, group: { en: "Other", tr: "Diğer" } },
  { id: "archive", title: { en: "Archive", tr: "Arşiv" } },
] as const satisfies readonly { id: string; title: Copy; group?: Copy }[];
export type Section = typeof sections[number]["id"];

/** Every setting that search can find. Each one is an element with the ID "set-" + key. */
export const settings = {
  language: { in: "general", name: { en: "Language", tr: "Dil" }, help: { en: "The language of the app.", tr: "Uygulamadaki yazıların dili." } },
  clock: { in: "general", name: { en: "Time format", tr: "Saat biçimi" }, help: { en: "The time next to messages.", tr: "Mesajların yanındaki saat." } },
  editor: { in: "general", name: { en: "Open projects in", tr: "Projeyi açan program" }, help: { en: "The program that the information card and Files use.", tr: "Bilgi kartının ve Dosyalar’ın kullandığı program." } },
  root: { in: "general", name: { en: "Default folder", tr: "Varsayılan klasör" }, help: { en: "New projects are created inside this folder.", tr: "Yeni projeler bu klasörün içinde oluşturulur." } },
  tray: { in: "general", name: { en: "Keep running in the tray when the window is closed", tr: "Pencere kapanınca sistem tepsisinde çalışmaya devam et" },
    help: { en: "Agents and automations keep working. Choose Quit completely from the tray icon to exit.", tr: "Ajanlar ve otomasyonlar çalışmayı sürdürür. Çıkmak için tepsi simgesinden Tamamen kapat’ı seç." } },
  awake: { in: "general", name: { en: "Keep the computer awake", tr: "Bilgisayar uyanık kalsın" }, help: { en: "No automatic sleep while an agent works. The screen can turn off. Closing the lid still sleeps.", tr: "Ajan çalışırken bilgisayar kendiliğinden uyumaz. Ekran kapanabilir. Kapağı kapatırsan yine uyur." } },
  renew: { in: "general", name: { en: "Continue when the limit resets", tr: "Kota yenilenince sürdür" }, help: { en: "A request that hit a limit continues by itself after the reset. This uses your new allowance.", tr: "Kotaya takılan istek, kota yenilenince kendiliğinden sürer. Yeni kotandan harcar." } },
  responsibility: { in: "general", name: { en: "Responsibility", tr: "Sorumluluk" }, help: { en: responsibility.en.full, tr: responsibility.tr.full } },
  mode: { in: "appearance", name: { en: "Mode", tr: "Mod" }, help: { en: "Dark, light or the same as the system.", tr: "Koyu, açık ya da sistemle aynı." } },
  dark: { in: "appearance", name: { en: "Dark theme", tr: "Koyu tema" }, help: { en: "Colors used in dark mode.", tr: "Koyu moddaki renkler." } },
  light: { in: "appearance", name: { en: "Light theme", tr: "Açık tema" }, help: { en: "Colors used in light mode.", tr: "Açık moddaki renkler." } },
  font: { in: "appearance", name: { en: "Message font", tr: "Mesaj yazı tipi" }, help: { en: "The typeface of messages and the message box.", tr: "Mesajların ve yazma kutusunun yazı tipi." } },
  reduce: { in: "appearance", name: { en: "Reduce motion", tr: "Hareketi azalt" }, help: { en: "Turns off transitions.", tr: "Geçiş animasyonlarını kapatır." } },
  compact: { in: "sidebar", name: { en: "Compact rows", tr: "Sıkışık satırlar" }, help: { en: "Fits more conversations on the screen.", tr: "Ekrana daha çok sohbet sığar." } },
  recent: { in: "sidebar", name: { en: "Most recent first", tr: "Son kullanılan üstte" }, help: { en: "The conversation you used last moves to the top.", tr: "En son yazdığın sohbet başa gelir." } },
  idle: { in: "sidebar", name: { en: "Move idle conversations to done automatically", tr: "Hareketsiz sohbetleri otomatik olarak Biten’e taşı" },
    help: { en: "Count days since the last message, agent activity or return to the list. Applies on this host. Nothing is deleted.", tr: "Süre son mesajdan, ajan etkinliğinden veya listeye geri aldığın andan başlar. Bu bilgisayarda geçerlidir. Hiçbir sohbet silinmez." } },
  hideEmpty: { in: "sidebar", name: { en: "Hide empty projects", tr: "Boş projeleri gizle" }, help: { en: "Projects with active conversations always appear. The Projects page shows all of them.", tr: "Aktif sohbeti olan projeler hep görünür. Projeler sayfası hepsini gösterir." } },
  size: { in: "chat", name: { en: "Text size", tr: "Yazı boyutu" }, help: { en: "The size of messages and the message box.", tr: "Mesajların ve yazma kutusunun yazı boyutu." } },
  measure: { in: "chat", name: { en: "Conversation width", tr: "Sohbet genişliği" }, help: { en: "How much of a large screen the messages use.", tr: "Mesajların geniş ekranda ne kadar yer kapladığı." } },
  follow: { in: "chat", name: { en: "Messages while the agent works", tr: "Ajan çalışırken yazılan mesaj" }, help: { en: "Join the running work or wait for the next turn. Ctrl Enter does the other one.", tr: "Süren işe katılsın ya da sırasını beklesin. Ctrl Enter diğerini yapar." } },
  wrap: { in: "chat", name: { en: "Wrap long code lines", tr: "Uzun kod satırlarını kaydır" }, help: { en: "In messages, files and changes. Each code block can also switch it.", tr: "Mesajlarda, dosyalarda ve değişikliklerde. Her kod kutusunda ayrıca değiştirilebilir." } },
  alerts: { in: "chat", name: { en: "Tell about other conversations", tr: "Diğer sohbetleri haber ver" }, help: { en: "A short note appears when another conversation finishes, fails or needs you.", tr: "Başka bir sohbet bitince, hata verince ya da seni bekleyince kısa bir not çıkar." } },
  titles: { in: "chat", name: { en: "Shorten conversation names", tr: "Sohbet adlarını kısalt" }, help: { en: "After the first answer, the agent writes a short name for a long one. Each name uses a little allowance.", tr: "İlk yanıttan sonra uzun adın yerine ajan kısa bir ad yazar. Her ad kotandan az harcar." } },
  shortcuts: { in: "shortcuts", name: { en: "Keyboard shortcuts", tr: "Klavye kısayolları" }, help: { en: "Everything you can do with a key combination.", tr: "Tuşlarla yapabileceğin her şey." } },
  profiles: { in: "accounts", name: { en: "Agent profiles", tr: "Ajan profilleri" }, help: { en: "Codex, Claude and other agents, where they can work and what replaces them.", tr: "Codex, Claude ve diğer ajanlar, hangi projede çalışacakları ve yedekleri." } },
  skills: { in: "skills", name: { en: "Shared and project skills", tr: "Ortak ve projeye özel Skill’ler" }, help: { en: "Import skills and choose where to use them.", tr: "Skill’leri içe aktar ve nerede kullanılacağını seç." } },
  mcp: { in: "mcp", name: { en: "MCP servers", tr: "MCP sunucuları" }, help: { en: "Add or import local commands and HTTP tools.", tr: "Yerel komut ve HTTP araçları ekle veya içe aktar." } },
  automation: { in: "automation", name: { en: "Scheduled messages", tr: "Zamanlanmış mesajlar" }, help: { en: "Messages that BrainCode sends at a set time.", tr: "BrainCode’un belirlediğin saatte gönderdiği mesajlar." } },
  devices: { in: "phone", name: { en: "Paired devices", tr: "Eşleşen cihazlar" }, help: { en: "Pair a phone or tablet with a QR code and choose which ones can manage.", tr: "Telefonu ya da tableti QR koduyla eşle, hangisinin yönetebileceğini seç." } },
  brain: { in: "brain", name: { en: "Brain connection", tr: "Second Brain bağlantısı" }, help: { en: "Connect, update or disconnect your Brain folder.", tr: "Second Brain klasörünü bağla, güncelle ya da ayır." } },
  updates: { in: "updates", name: { en: "App updates", tr: "Uygulama güncellemesi" }, help: { en: "Check for a new BrainCode version and install it.", tr: "Yeni BrainCode sürümünü kontrol et ve kur." } },
  archive: { in: "archive", name: { en: "Archived items", tr: "Arşivlenenler" }, help: { en: "Bring back archived projects and conversations.", tr: "Arşivlenen projeleri ve sohbetleri geri getir." } },
} as const satisfies Record<string, { in: Section; name: Copy; help: Copy }>;
export type Setting = keyof typeof settings;

/** Ignores case, accents and the difference between dotted and dotless i. */
export function fold(text: string) {
  return text.toLowerCase().replace(/ı/g, "i").normalize("NFD").replace(/\p{M}/gu, "");
}

export function searchSettings(query: string): Setting[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const has = (text: string) => words.every(word => fold(text).includes(word));
  return (Object.keys(settings) as Setting[]).filter(key => key !== "tray" || isDesktop()).map(key => {
    const { name, help, in: owner } = settings[key];
    const title = sections.find(section => section.id === owner)!.title;
    const names = name.en + " " + name.tr;
    return { key, rank: has(names) ? 0 : has([names, help.en, help.tr, title.en, title.tr].join(" ")) ? 1 : 2 };
  }).filter(item => item.rank < 2).sort((a, b) => a.rank - b.rank).map(item => item.key);
}
