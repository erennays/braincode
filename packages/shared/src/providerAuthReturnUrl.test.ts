import { describe, expect, it } from "vite-plus/test";
import { providerAuthReturnLink, providerAuthReturnUrl } from "./providerAuthReturnUrl.ts";

describe("provider auth return destinations", () => {
  it.each(["t3code", "braincode"])(
    "returns to %s Welcome and the selected settings instance",
    (scheme) => {
      expect(providerAuthReturnUrl(`${scheme}://app/welcome?code=secret#agents:machine-id`)).toBe(
        `${scheme}://app/welcome#agents:machine-id`,
      );
      expect(
        providerAuthReturnUrl(`${scheme}://app/settings/providers?instanceId=work&code=secret`),
      ).toBe(`${scheme}://app/settings/providers?instanceId=work`);
    },
  );
  it.each([
    "t3code://attacker/welcome",
    "t3code://app/welcome/../evil",
    "https://attacker.example/welcome",
  ])("rejects %s", (url) => expect(providerAuthReturnUrl(url)).toBeUndefined());
  it("sends a browser back through the braincode link, not T3 Code's t3code handler", () => {
    expect(providerAuthReturnLink("t3code-dev://app/settings/providers?instanceId=work")).toBe(
      "braincode-dev://app/settings/providers?instanceId=work",
    );
    expect(providerAuthReturnLink("http://localhost:3773/welcome")).toBe(
      "http://localhost:3773/welcome",
    );
  });
});
