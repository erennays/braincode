import type { Language } from "./language";

export const agentCopy = {
  en: {
    agent: "Agent", connect: "Connect agent", disconnect: "Disconnect", connecting: "Connecting…",
    model: "Model", send: "Send", stop: "Stop", ready: "Connected", running: "Working…",
    title: "ACP agent", local: "Save locally", start: "Start session", cancel: "Cancel",
    trust: "Start the configured program in this folder? Only use a trusted agent. It runs with your system permissions and may send project data to its provider.",
    limits: "BrainCode denies permission, file and terminal requests. The program can still act on its own. Configure a read-only sandbox separately.",
    privacy: "Send shares your new prompt. Save keeps it local. Starting a new session does not send previous messages.",
    unconfigured: "Set BRAINCODE_ACP to a JSON array with an absolute executable path and any arguments, then restart BrainCode.",
    invalidCommand: "Check BRAINCODE_ACP. Use an absolute path to an executable and separate arguments.",
    launchFailed: "The agent could not start. Check the program and its permissions.",
    authRequired: "Sign in through the agent’s own program, then reconnect.",
    disconnected: "The agent disconnected. Reconnect to start a fresh session.",
    incompatible: "This agent does not support ACP v1.", cancelled: "Stopped", limit: "Agent limit reached",
    protocol: "The agent rejected the request or returned an invalid response.",
    modelUnavailable: "The selected model is unavailable.", emptyReply: "No text returned.",
    timeout: "The agent timed out.", tooLarge: "The reply exceeded 1 MiB.",
    interrupted: "The run was interrupted.", stale: "Refresh before trying again. Check whether the message was saved.",
    failed: "Check the connection and refresh before trying again.",
  },
  tr: {
    agent: "Ajan", connect: "Ajan bağla", disconnect: "Bağlantıyı kes", connecting: "Bağlanıyor…",
    model: "Model", send: "Gönder", stop: "Durdur", ready: "Bağlı", running: "Çalışıyor…",
    title: "ACP ajanı", local: "Yerel kaydet", start: "Oturum başlat", cancel: "Vazgeç",
    trust: "Yapılandırdığın program bu klasörde başlatılsın mı? Yalnızca güvendiğin bir ajanı kullan. Program senin sistem yetkilerinle çalışır ve proje verilerini sağlayıcısına gönderebilir.",
    limits: "BrainCode izin, dosya ve terminal isteklerini reddeder. Program kendi başına işlem yapabilir. Salt okunur çalışma için ayrıca yalıtılmış bir ortam ayarla.",
    privacy: "Gönder ile yeni mesajın ajana gider. Kaydet ile yerel kalır. Yeni oturuma önceki mesajlar aktarılmaz.",
    unconfigured: "BRAINCODE_ACP değişkenine programın tam yolunu ve parametrelerini JSON dizisi olarak yazıp BrainCode’u yeniden başlat.",
    invalidCommand: "BRAINCODE_ACP değerini kontrol et. Programın tam yolunu ve parametreleri ayrı ayrı yaz.",
    launchFailed: "Ajan başlatılamadı. Programı ve çalıştırma iznini kontrol et.",
    authRequired: "Ajanın kendi programında oturum açıp yeniden bağlan.",
    disconnected: "Ajan bağlantısı kesildi. Yeni oturum için tekrar bağlan.",
    incompatible: "Bu ajan ACP v1 desteklemiyor.", cancelled: "Durduruldu", limit: "Ajan sınırına ulaşıldı",
    protocol: "Ajan isteği reddetti veya geçersiz bir yanıt verdi.",
    modelUnavailable: "Seçilen model kullanılamıyor.", emptyReply: "Metin yanıtı gelmedi.",
    timeout: "Ajan zaman aşımına uğradı.", tooLarge: "Yanıt 1 MiB sınırını aştı.",
    interrupted: "Çalışma kesildi.", stale: "Yeniden denemeden önce yenile ve mesajın kaydedilip kaydedilmediğini kontrol et.",
    failed: "Bağlantıyı kontrol et ve yeniden denemeden önce yenile.",
  },
};

export function agentNotice(language: Language, code: string) {
  const text = agentCopy[language];
  return Object.hasOwn(text, code) ? text[code as keyof typeof text] : text.failed;
}
