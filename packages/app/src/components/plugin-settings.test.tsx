import { afterEach, beforeEach, expect, it } from "vitest";
import { createTestDom, type TestDom } from "../test-dom.tsx";
import { PluginSettings } from "./plugin-settings.tsx";

let dom: TestDom;
beforeEach(() => {
  dom = createTestDom();
});
afterEach(async () => dom.dispose());

it.each([false, true])(
  "shows an explicit %s override even when the organization agrees",
  async (value) => {
    const path = "/api/orgs/org/spaces/space/plugins";
    dom.route("GET", path, () => ({
      body: {
        plugins: [
          {
            name: "acme.plugin",
            version: "0.0.1",
            hasEditor: true,
            enabled: value,
            inherited: value,
            override: value,
          },
        ],
      },
    }));
    dom.route("PUT", path, () => ({ body: {} }));
    await dom.render(
      <PluginSettings
        scope={{ kind: "space", orgId: "org", spaceId: "space" }}
      />,
    );
    const inherit = await dom.waitFor(() => dom.button("Same as organization"));
    expect(dom.button(value ? "On" : "Off")?.getAttribute("aria-pressed")).toBe(
      "true",
    );
    await dom.click(inherit);
    expect(dom.calls.find((call) => call.method === "PUT")?.body).toEqual({
      plugin: "acme.plugin",
      enabled: null,
    });
  },
);
