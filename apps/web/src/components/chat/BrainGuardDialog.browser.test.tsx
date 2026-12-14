import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import {
  BrainGuardDialog,
  claimBrainGuardAutoOpen,
  dismissBrainGuardAutoOpen,
} from "./BrainGuardDialog";

const dialog = (overrides: Partial<Parameters<typeof BrainGuardDialog>[0]> = {}) => (
  <BrainGuardDialog
    open
    onClose={() => {}}
    projectTitle="Scraper"
    baseDirectory={null}
    pickFolder={undefined}
    choose={async () => null}
    {...overrides}
  />
);

describe("BrainGuardDialog", () => {
  it("names the code folder in the user's language", async () => {
    {
      await using _screen = await render(dialog());
      await expect
        .element(page.getByLabelText("Folder name"))
        .toHaveAttribute("placeholder", "Projects");
      await expect.element(page.getByText("Code will go to ~/Projects/Scraper")).toBeVisible();
    }
    await using _screen = await render(dialog(), { locale: "tr" });
    await expect
      .element(page.getByLabelText("Klasör adı"))
      .toHaveAttribute("placeholder", "Projeler");
  });

  it("starts from the projects folder in Settings and follows the fields", async () => {
    await using _screen = await render(dialog({ baseDirectory: "~/Code/work" }));
    await expect.element(page.getByText("Code will go to ~/Code/work/Scraper")).toBeVisible();
    await userEvent.fill(page.getByLabelText("Subfolder"), "scraper-v2");
    await expect.element(page.getByText("Code will go to ~/Code/work/scraper-v2")).toBeVisible();
  });

  it("asks for the joined folder and shows a refusal inline", async () => {
    const choose = vi.fn(async (_path: string) => "Choose a folder outside your Brain vault.");
    await using _screen = await render(dialog({ choose }));
    await userEvent.fill(page.getByLabelText("Location"), "/srv/");
    await userEvent.fill(page.getByLabelText("Folder name"), "code");
    await userEvent.keyboard("{Enter}");
    expect(choose).toHaveBeenCalledWith("/srv/code/Scraper");
    await expect
      .element(page.getByRole("alert"))
      .toHaveTextContent("Choose a folder outside your Brain vault.");
  });

  it("closes on Not now", async () => {
    const onClose = vi.fn();
    await using _screen = await render(dialog({ onClose }));
    // The popup animates in, which keeps Playwright's actionability check waiting.
    (page.getByRole("button", { name: "Not now" }).element() as HTMLButtonElement).click();
    expect(onClose).toHaveBeenCalled();
  });
});

describe("claimBrainGuardAutoOpen", () => {
  it("opens once per run, for the notice that claimed it, and only for a fresh notice", () => {
    const now = 1_000_000;
    expect(claimBrainGuardAutoOpen("run-1", "notice-a", now - 1_000, now)).toBe(true);
    expect(claimBrainGuardAutoOpen("run-1", "notice-a", now - 1_000, now)).toBe(true);
    expect(claimBrainGuardAutoOpen("run-1", "notice-b", now - 500, now)).toBe(false);
    expect(claimBrainGuardAutoOpen("run-2", "notice-c", now - 600_000, now)).toBe(false);
    dismissBrainGuardAutoOpen("run-1");
    expect(claimBrainGuardAutoOpen("run-1", "notice-a", now - 1_000, now)).toBe(false);
  });
});
