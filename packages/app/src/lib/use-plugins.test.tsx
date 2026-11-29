import { act } from "react";
import { Context } from "@docleus/sdk";
import { afterEach, beforeEach, expect, it } from "vitest";
import { createTestDom, type TestDom } from "../test-dom.tsx";
import { HostContext, type Host } from "./host.tsx";
import { createPluginLoader } from "./plugin-loader.ts";
import { createToastStore } from "./toasts.ts";
import { createUiService } from "./ui-service.ts";
import { usePlugins } from "./use-plugins.ts";

let dom: TestDom;
beforeEach(() => {
  dom = createTestDom();
});
afterEach(async () => dom.dispose());

function Frontend(props: { url: string }) {
  const plugins = usePlugins(props.url);
  return <output>{plugins.isReady ? "Ready" : "Loading"}</output>;
}

it("ignores a superseded space response before applying its plugins", async () => {
  const root = new Context();
  const loader = createPluginLoader(root, async () => ({
    plugin: { name: "editor", apply() {} },
  }));
  const host: Host = {
    root,
    loader,
    ui: createUiService(root),
    toasts: createToastStore(),
  };
  let release = () => {};
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  dom.route("GET", "/disabled", async () => {
    await pending;
    return { body: { editors: [] } };
  });
  dom.route("GET", "/enabled", () => ({
    body: { editors: [{ name: "editor", url: "/editor.js" }] },
  }));
  const render = (url: string) =>
    dom.render(
      <HostContext value={host}>
        <Frontend url={url} />
      </HostContext>,
    );
  await render("/disabled");
  await render("/enabled");
  await dom.waitFor(() => dom.text() === "Ready");
  expect(loader.urls).toEqual(["/editor.js"]);
  await act(async () => release());
  expect(loader.urls).toEqual(["/editor.js"]);
  await loader.apply([]);
});
