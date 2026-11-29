import { expect, it } from "vitest";
import { isAhead, type SiteStatus } from "./publish.tsx";

it("enables publication when a secondary space changed", () => {
  const status: SiteStatus = {
    site: {
      id: "site",
      orgId: "org",
      slug: "docs",
      name: "Docs",
      spaces: [],
      theme: undefined,
      domain: undefined,
      active: "publication",
      url: "/sites/org/docs/",
    },
    canPublish: true,
    head: "primary-unchanged",
    live: { publication: "publication", revision: "primary-unchanged", at: 1 },
    hasChanges: true,
  };
  expect(isAhead(status)).toBe(true);
});
