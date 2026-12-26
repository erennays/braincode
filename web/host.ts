export type HostInfo = {
  version: string;
  platform: string;
  architecture: string;
  name?: string | null;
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
