export type HostInfo = {
  version: string;
  platform: string;
  architecture: string;
  name?: string | null;
  update?: { previous: string; target: string; state: string; backup: string } | null;
};

export async function getHost(): Promise<HostInfo> {
  const response = await fetch("/api/host", { signal: AbortSignal.timeout(5000) });
  if (!response.ok) throw new Error("Host unavailable");
  const data = await response.json();
  if (![data?.version, data?.platform, data?.architecture].every(value =>
    typeof value === "string" && value.length > 0
  )) throw new Error("Invalid host response");
  return data;
}

function parts(version: string) {
  const numbers = version.split(".").map(Number);
  if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version) || !numbers.every(Number.isSafeInteger)) {
    throw new Error("Invalid version");
  }
  return numbers;
}

export async function checkRelease(signal?: AbortSignal) {
  const host = await getHost();
  const installed = parts(host.version);
  const response = await fetch("https://api.github.com/repos/erennays/braincode/releases/latest", {
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(10000)]) : AbortSignal.timeout(10000), credentials: "omit", redirect: "error", referrerPolicy: "no-referrer",
  });
  if (response.status === 404) return "unpublished";
  if (!response.ok) throw new Error("Release unavailable");
  const release = await response.json();
  if (release?.draft !== false || release.prerelease !== false || typeof release.tag_name !== "string") {
    throw new Error("Invalid release");
  }
  const version: string = release.tag_name.replace(/^v/, "");
  const latest = parts(version);
  const difference = latest.findIndex((value, index) => value !== installed[index]);
  return difference >= 0 && latest[difference] > installed[difference] ? { version } : "current";
}
