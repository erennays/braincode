import { isLoopbackHost } from "./preview.ts";

export function providerAuthReturnUrl(value: string | undefined): string | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    const desktop =
      ["t3code:", "t3code-dev:", "braincode:", "braincode-dev:"].includes(url.protocol) &&
      url.host === "app";
    const web =
      ["http:", "https:"].includes(url.protocol) &&
      (isLoopbackHost(url.hostname) || url.origin === "https://app.t3.codes");
    if (
      url.username ||
      url.password ||
      (!desktop && !web) ||
      (url.pathname !== "/welcome" &&
        url.pathname !== "/settings" &&
        !url.pathname.startsWith("/settings/"))
    )
      return undefined;
    for (const key of Array.from(url.searchParams.keys())) {
      if (
        url.pathname === "/welcome" ||
        !["machine", "project", "checkout", "environmentId", "instanceId"].includes(key)
      ) {
        url.searchParams.delete(key);
      }
    }
    if (url.pathname !== "/welcome" || !/^#agents:[\w-]+$/u.test(url.hash)) url.hash = "";
    return url.toString();
  } catch {
    return undefined;
  }
}

const DESKTOP_RENDERER_LINK_SCHEMES: Record<string, string> = {
  "t3code:": "braincode:",
  "t3code-dev:": "braincode-dev:",
};

/**
 * The address a browser opens to return. T3 Code owns the OS handler for the desktop renderer's
 * t3code scheme, so a desktop return travels as a braincode link instead.
 */
export function providerAuthReturnLink(value: string | undefined): string | undefined {
  const destination = providerAuthReturnUrl(value);
  if (!destination) return undefined;
  const protocol = new URL(destination).protocol;
  const linkProtocol = DESKTOP_RENDERER_LINK_SCHEMES[protocol];
  return linkProtocol ? linkProtocol + destination.slice(protocol.length) : destination;
}
