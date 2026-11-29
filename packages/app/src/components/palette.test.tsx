import { useState, act } from "react";
import { Context, MAIN_BRANCH } from "@docleus/sdk";
import { afterEach, beforeEach, expect, it } from "vitest";
import { HostContext, type Host } from "../lib/host.tsx";
import { createPluginLoader } from "../lib/plugin-loader.ts";
import { createToastStore } from "../lib/toasts.ts";
import { createUiService } from "../lib/ui-service.ts";
import { createTestDom, type TestDom } from "../test-dom.tsx";
import { Palette } from "./palette.tsx";

let dom: TestDom;
beforeEach(() => {
  dom = createTestDom();
});
afterEach(async () => dom.dispose());

function Search() {
  const [isOpen, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open search
      </button>
      {isOpen && (
        <Palette
          context={{
            orgId: undefined,
            spaceId: undefined,
            entryId: undefined,
            branch: MAIN_BRANCH,
          }}
          commands={[]}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

it("returns keyboard focus to the search trigger after Escape", async () => {
  const root = new Context();
  const host: Host = {
    root,
    ui: createUiService(root),
    loader: createPluginLoader(root),
    toasts: createToastStore(),
  };
  await dom.render(
    <HostContext value={host}>
      <Search />
    </HostContext>,
  );
  const trigger = await dom.waitFor(() => dom.button("Open search"));
  trigger.focus();
  await dom.click(trigger);
  const input = await dom.waitFor(() =>
    document.querySelector<HTMLInputElement>(
      '[aria-label="Search pages and commands"]',
    ),
  );
  expect(document.activeElement).toBe(input);
  await act(async () => {
    input.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
  });
  expect(
    document.querySelector('[aria-label="Search and commands"]'),
  ).toBeNull();
  expect(document.activeElement).toBe(trigger);
});
