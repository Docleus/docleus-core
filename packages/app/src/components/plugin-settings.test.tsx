import { afterEach, beforeEach, expect, it } from "vitest";
import { act } from "react";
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

it("reports a failed toggle and allows retrying the same choice", async () => {
  const path = "/api/orgs/org/plugins";
  let isEnabled = false;
  dom.route("GET", path, () => ({
    body: {
      plugins: [{ name: "acme.plugin", version: "0.0.1", enabled: isEnabled }],
    },
  }));
  let release = () => {};
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  dom.route("PUT", path, async () => {
    await pending;
    return {
      status: 403,
      body: {
        code: "api/forbidden",
        message: "Only an administrator can change plugins",
      },
    };
  });
  await dom.render(<PluginSettings scope={{ kind: "org", orgId: "org" }} />);
  const on = await dom.waitFor(() => dom.button("On"));
  await dom.click(on);
  expect(on.disabled).toBe(true);
  expect(dom.button("Off")?.disabled).toBe(true);
  await act(async () => release());
  const alert = await dom.waitFor(() =>
    dom.container.querySelector('[role="alert"]'),
  );
  expect(alert.textContent).toContain(
    "Only an administrator can change plugins",
  );
  expect(dom.button("Off")?.getAttribute("aria-pressed")).toBe("true");

  dom.route("PUT", path, () => {
    isEnabled = true;
    return { body: {} };
  });
  await dom.click(on);
  await dom.waitFor(() => on.getAttribute("aria-pressed") === "true");
  expect(dom.container.querySelector('[role="alert"]')).toBeNull();
});
