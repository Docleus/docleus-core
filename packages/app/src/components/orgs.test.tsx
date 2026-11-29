import { Context } from "@docleus/sdk";
import { afterEach, beforeEach, expect, it } from "vitest";
import { HostContext, type Host } from "../lib/host.tsx";
import { createToastStore } from "../lib/toasts.ts";
import { createUiService } from "../lib/ui-service.ts";
import { createTestDom, type TestDom } from "../test-dom.tsx";
import { OrgHome } from "./orgs.tsx";

let dom: TestDom;
beforeEach(() => {
  dom = createTestDom();
});
afterEach(async () => dom.dispose());

it("uses the readable organization overview for a live space card", async () => {
  const root = new Context();
  const host: Host = {
    root,
    ui: createUiService(root),
    loader: { urls: [], apply: async () => {} },
    toasts: createToastStore(),
  };
  dom.route("GET", "/api/orgs/org", () => ({
    body: {
      org: { id: "org", slug: "org", name: "Organization" },
      spaces: [
        {
          id: "space",
          orgId: "org",
          slug: "docs",
          name: "Guide",
          isPublished: true,
        },
      ],
    },
  }));
  dom.route("GET", "/api/orgs/org/sites", () => ({ status: 403 }));
  await dom.render(
    <HostContext value={host}>
      <OrgHome orgId="org" />
    </HostContext>,
  );
  await dom.waitFor(() => dom.text().includes("Guide"));
  expect(dom.text()).toContain("Live");
  expect(dom.text()).not.toContain("Not published");
});
