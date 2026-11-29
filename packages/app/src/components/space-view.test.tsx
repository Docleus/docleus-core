import { act, useEffect, useRef, useState } from "react";
import { Context, type BlockNode, type PageEditorProps } from "@docleus/sdk";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { HostContext, type Host } from "../lib/host.tsx";
import { createUiService, type HostUiService } from "../lib/ui-service.ts";
import {
  createTestDom,
  currentPath,
  visit,
  type TestDom,
} from "../test-dom.tsx";
import { App } from "./app.tsx";
import { createToastStore } from "../lib/toasts.ts";

const SPACE = "/api/orgs/o1/spaces/s1";
const PAGE = `${SPACE}/pages/p1`;
const CR = "branch=cr%2F1";

const ME = {
  user: { id: "u1", email: "ada@example.com", name: "Ada", hasPassword: true },
  isAdmin: false,
};

function body(text: string): BlockNode {
  return {
    id: "root",
    type: "doc",
    v: 1,
    attrs: {},
    content: [
      {
        id: "b1",
        type: "paragraph",
        v: 1,
        attrs: {},
        inline: [{ type: "text", text }],
      },
    ],
  };
}

function branch(name: string, head: string | null) {
  return {
    spaceId: "s1",
    name,
    head: head ?? undefined,
    base: name === "main" ? undefined : "r1",
    createdAt: 1,
  };
}

let dom: TestDom;
let ui: HostUiService;
let mounts: number;

/** Records what the host passes and saves on demand. */
function TestEditor(props: PageEditorProps) {
  const [isMounted] = useState(() => ++mounts);
  const draft = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState("");
  const save = (text: string) => {
    props.save({ text }).then(
      () => setStatus(`saved ${text}`),
      (error: unknown) =>
        setStatus(`failed ${error instanceof Error ? error.message : ""}`),
    );
  };
  return (
    <section aria-label="Test editor">
      <output aria-label="Editor branch">{props.branch}</output>
      <output aria-label="Editor mount">{isMounted}</output>
      <output aria-label="Save status">{status}</output>
      <input ref={draft} aria-label="Local editor draft" />
      <button type="button" onClick={() => save("one")}>
        Save one
      </button>
      <button type="button" onClick={() => save("two")}>
        Save two
      </button>
      <button
        type="button"
        onClick={() =>
          props.onSaveState?.({ kind: "error", message: "Write failed" })
        }
      >
        Report save error
      </button>
      <button
        type="button"
        onClick={() => props.onSaveState?.({ kind: "saved" })}
      >
        Report saved
      </button>
      <button
        type="button"
        onClick={() => props.onSaveState?.({ kind: "saving" })}
      >
        Report saving
      </button>
    </section>
  );
}

function host(): Host {
  const root = new Context();
  ui = createUiService(root);
  root.provide("ui", ui);
  ui.registerSlot("page.editor", { id: "test", component: TestEditor });
  return {
    root,
    ui,
    loader: { apply: async () => undefined, urls: [] },
    toasts: createToastStore(),
  };
}

function routeSpace(name: string, query: string, head: string | null): void {
  const suffix = query === "" ? "" : `?${query}`;
  dom.route("GET", `${SPACE}${suffix}`, () => ({
    body: {
      space: { id: "s1", orgId: "o1", slug: "s", name: "Guide" },
      branch: branch(name, head),
      head,
      pages: [
        { id: "p1", title: "Intro", parent: null, order: 1 },
        { id: "p2", title: "Usage", parent: null, order: 2 },
      ],
      canWrite: true,
    },
  }));
  dom.route("GET", `${PAGE}${suffix}`, () => ({
    body: {
      page: {
        id: "p1",
        type: "page",
        title: "Intro",
        parent: undefined,
        order: 1,
        fields: {},
        body: body(name),
      },
      head,
    },
  }));
}

async function renderApp(): Promise<void> {
  await dom.render(
    <HostContext value={host()}>
      <App />
    </HostContext>,
  );
}

function output(label: string): string {
  return (
    dom.container.querySelector(`output[aria-label="${label}"]`)?.textContent ??
    ""
  );
}

function callsTo(method: string): string[] {
  return dom.calls
    .filter((call) => call.method === method)
    .map((call) => call.path);
}

async function clickButton(name: string): Promise<void> {
  const found = await dom.waitFor(() => dom.button(name));
  await dom.click(found);
}

/** Renames a page through its row menu and the inline title field. */
async function renameFromMenu(title: string, next: string): Promise<void> {
  await clickButton(`Actions for ${title}`);
  await clickButton("Rename");
  const field = await dom.waitFor(() => dom.field("Rename page"));
  await dom.type(field, next);
  await act(async () => {
    field.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
    );
  });
}

beforeEach(() => {
  dom = createTestDom();
  mounts = 0;
  dom.route("GET", "/api/me", () => ({ body: ME }));
  dom.route("GET", `${SPACE}/frontend`, () => ({ body: { editors: [] } }));
  routeSpace("main", "", "r1");
  routeSpace("cr/1", CR, "r1");
});

afterEach(async () => {
  await dom.dispose();
});

describe("SpaceView on a branch", () => {
  it.each(["main", "cr/1", "automatic"])(
    "retains the displayed body's base after a title save on %s",
    async (source) => {
      const isAutomatic = source === "automatic";
      const target = source === "main" ? "" : `?${CR}`;
      visit(`/orgs/o1/spaces/s1/pages/p1?${source === "cr/1" ? CR : "edit=1"}`);
      dom.route("PATCH", `${PAGE}${target}`, () => ({
        body: { head: "another-author-and-title" },
      }));
      const bases: unknown[] = [];
      dom.route("PUT", `${PAGE}/body${target}`, (call) => {
        const base = (call.body as { base: unknown }).base;
        bases.push(base);
        return base === "r1"
          ? {
              status: 409,
              body: { code: "api/stale-head", message: "Body changed" },
            }
          : { body: { head: "overwritten" } };
      });
      await renderApp();
      await dom.waitFor(() => output("Editor mount") === "1");
      if (isAutomatic) ui.registerEditBranch(async () => "cr/1");
      routeSpace(
        source === "main" ? "main" : "cr/1",
        target.slice(1),
        "another-author",
      );
      const title = await dom.waitFor(() =>
        dom.container.querySelector<HTMLElement>("h1.title"),
      );
      await act(async () => {
        title.textContent = "Renamed";
        title.dispatchEvent(
          new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
        );
      });
      await dom.waitFor(() => callsTo("PATCH").length === 1);
      if (isAutomatic)
        await dom.waitFor(() => output("Editor branch") === "cr/1");
      await clickButton("Save one");
      await dom.waitFor(() => output("Save status") !== "");
      expect(bases).toEqual(["r1"]);
      expect(output("Save status")).toBe("failed Body changed");
      expect(output("Editor mount")).toBe("1");
    },
  );

  it("retains the current editor when renaming another page through the tree", async () => {
    visit("/orgs/o1/spaces/s1/pages/p2?edit=1");
    for (const suffix of ["", `?${CR}`])
      dom.route("GET", `${SPACE}/pages/p2${suffix}`, () => ({
        body: {
          head: "r1",
          page: {
            id: "p2",
            type: "page",
            title: "Usage",
            order: 2,
            fields: {},
            body: body("Usage"),
          },
        },
      }));
    dom.route("PATCH", `${PAGE}?${CR}`, () => ({ body: { head: "r2" } }));
    await renderApp();
    ui.registerEditBranch(async () => "cr/1");
    const input = await dom.waitFor(() => dom.field("Local editor draft"));
    await dom.type(input, "Keep this page input");
    const mount = output("Editor mount");
    await renameFromMenu("Intro", "Renamed intro");
    await dom.waitFor(() => output("Editor branch") === "cr/1");
    expect(output("Editor mount")).toBe(mount);
    expect(dom.field("Local editor draft")?.value).toBe("Keep this page input");
  });

  it.each([false, true])(
    "retains another page's pending input after an earlier title save (failure: %s)",
    async (hasFailure) => {
      visit("/orgs/o1/spaces/s1/pages/p1?edit=1");
      let release = () => {};
      const pending = new Promise<void>((resolve) => {
        release = resolve;
      });
      dom.route("PATCH", `${PAGE}?${CR}`, async () => {
        await pending;
        return hasFailure
          ? {
              status: 503,
              body: { code: "service/busy", message: "Rename failed" },
            }
          : { body: { head: "r2" } };
      });
      for (const suffix of ["", `?${CR}`])
        dom.route("GET", `${SPACE}/pages/p2${suffix}`, () => ({
          body: {
            head: "r1",
            page: {
              id: "p2",
              type: "page",
              title: "Usage",
              order: 2,
              fields: {},
              body: body("Usage"),
            },
          },
        }));
      await renderApp();
      ui.registerEditBranch(async () => "cr/1");
      const title = await dom.waitFor(() =>
        dom.container.querySelector<HTMLElement>("h1.title"),
      );
      await act(async () => {
        title.textContent = "First title";
        title.dispatchEvent(
          new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
        );
      });
      await dom.waitFor(() => callsTo("PATCH").length === 1);
      const next = await dom.waitFor(() =>
        dom.container.querySelector<HTMLAnchorElement>('a[href$="/pages/p2"]'),
      );
      await dom.click(next);
      await dom.waitFor(
        () => dom.container.querySelector("h1.title")?.textContent === "Usage",
      );
      await clickButton("Edit");
      const draft = await dom.waitFor(() => dom.field("Local editor draft"));
      await dom.type(draft, "Keep second page input");
      const mount = output("Editor mount");
      await act(async () => release());
      expect(currentPath()).toBe("/orgs/o1/spaces/s1/pages/p2?edit=1");
      expect(output("Editor branch")).toBe("main");
      expect(output("Editor mount")).toBe(mount);
      expect(dom.field("Local editor draft")?.value).toBe(
        "Keep second page input",
      );
      dom.route("PUT", `${SPACE}/pages/p2/body?${CR}`, () => ({
        body: { head: "r3" },
      }));
      await clickButton("Save one");
      await dom.waitFor(() => output("Editor branch") === "cr/1");
      expect(output("Editor mount")).toBe(mount);
      expect(dom.field("Local editor draft")?.value).toBe(
        "Keep second page input",
      );
    },
  );

  it.each([false, true])(
    "retains title and body input when the first title write moves branches (failure: %s)",
    async (hasFailure) => {
      visit("/orgs/o1/spaces/s1/pages/p1?edit=1");
      let release = () => {};
      const pending = new Promise<void>((resolve) => {
        release = resolve;
      });
      dom.route("PATCH", `${PAGE}?${CR}`, async () => {
        await pending;
        return hasFailure
          ? {
              status: 503,
              body: { code: "service/busy", message: "Rename failed" },
            }
          : { body: { head: "r2" } };
      });
      await renderApp();
      ui.registerEditBranch(async () => "cr/1");
      const title = await dom.waitFor(() =>
        dom.container.querySelector<HTMLElement>("h1.title"),
      );
      await act(async () => {
        title.textContent = "Keep this title";
        title.dispatchEvent(
          new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
        );
      });
      await dom.waitFor(() => callsTo("PATCH").length === 1);
      const input = await dom.waitFor(() => dom.field("Local editor draft"));
      await dom.type(input, "Keep this body");
      await act(async () => release());
      await dom.waitFor(() => output("Editor branch") === "cr/1");
      expect(output("Editor mount")).toBe("1");
      expect(dom.field("Local editor draft")?.value).toBe("Keep this body");
      expect(dom.container.querySelector("h1.title")?.textContent).toBe(
        "Keep this title",
      );
    },
  );

  it.each(["main", "cr/1"])(
    "keeps late body saves from %s from replacing another branch's base and editor",
    async (source) => {
      visit(`/orgs/o1/spaces/s1/pages/p1?${source === "main" ? "edit=1" : CR}`);
      routeSpace("other", "branch=other", "other-head");
      let release = () => {};
      const pending = new Promise<void>((resolve) => {
        release = resolve;
      });
      dom.route("PUT", `${PAGE}/body?${CR}`, async () => {
        await pending;
        return { body: { head: "r2" } };
      });
      const bases: unknown[] = [];
      dom.route("PUT", `${PAGE}/body?branch=other`, (call) => {
        bases.push((call.body as { base: unknown }).base);
        return { body: { head: "other-next" } };
      });
      await renderApp();
      ui.registerEditBranch(async () => "cr/1");
      ui.registerSlot("page.header", {
        id: "switch",
        component: (props) => (
          <>
            <button type="button" onClick={() => props.openBranch("other")}>
              Other branch
            </button>
            <button type="button" onClick={() => props.openBranch("cr/1")}>
              Original branch
            </button>
          </>
        ),
      });
      await clickButton("Save one");
      await dom.waitFor(() => callsTo("PUT").length === 1);
      await clickButton("Other branch");
      await dom.waitFor(() => output("Editor branch") === "other");
      expect(output("Editor mount")).toBe("2");
      await act(async () => release());
      await clickButton("Save two");
      await dom.waitFor(() => output("Save status") === "saved two");
      expect(bases).toEqual(["other-head"]);
      await clickButton("Original branch");
      await dom.waitFor(() => output("Editor branch") === "cr/1");
      expect(output("Editor mount")).toBe("3");
    },
  );

  it.each(["main", "cr/1"])(
    "keeps queued title writes from %s on their original branch after navigation",
    async (source) => {
      visit(`/orgs/o1/spaces/s1/pages/p1?${source === "main" ? "edit=1" : CR}`);
      routeSpace("other", "branch=other", "r1");
      let release = () => {};
      const pending = new Promise<void>((resolve) => {
        release = resolve;
      });
      let writes = 0;
      dom.route("PATCH", `${PAGE}?${CR}`, async () => {
        if (++writes === 1) await pending;
        return { body: { head: "r2" } };
      });
      dom.route("PATCH", `${PAGE}?branch=other`, () => ({
        body: { head: "r3" },
      }));
      await renderApp();
      ui.registerEditBranch(async () => "cr/1");
      ui.registerSlot("page.header", {
        id: "switch",
        component: (props) => (
          <button type="button" onClick={() => props.openBranch("other")}>
            Switch branch
          </button>
        ),
      });
      const title = await dom.waitFor(() =>
        dom.container.querySelector<HTMLElement>("h1.title"),
      );
      const enter = async (text: string) =>
        act(async () => {
          title.textContent = text;
          title.dispatchEvent(
            new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
          );
        });
      await enter("First");
      await dom.waitFor(() => writes === 1);
      await enter("Queued");
      await clickButton("Switch branch");
      await dom.waitFor(() => output("Editor branch") === "other");
      await act(async () => release());
      await dom.waitFor(() => callsTo("PATCH").length === 2);
      expect(callsTo("PATCH")).toEqual([`${PAGE}?${CR}`, `${PAGE}?${CR}`]);
    },
  );

  it("retains a newer title draft when an earlier save refreshes the page", async () => {
    visit(`/orgs/o1/spaces/s1/pages/p1?${CR}`);
    let release = () => {};
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    let writes = 0;
    let stored = "Intro";
    dom.route("GET", `${SPACE}?${CR}`, () => ({
      body: {
        space: { id: "s1", orgId: "o1", slug: "s", name: "Guide" },
        branch: branch("cr/1", "r1"),
        head: "r1",
        pages: [{ id: "p1", title: stored, parent: null, order: 1 }],
        canWrite: true,
      },
    }));
    dom.route("PATCH", `${PAGE}?${CR}`, async (call) => {
      writes += 1;
      if (writes === 1) await pending;
      if (writes === 2)
        return {
          status: 503,
          body: { code: "service/busy", message: "Rename failed" },
        };
      stored = (call.body as { title: string }).title;
      return { body: { head: `r${writes + 1}` } };
    });
    await renderApp();
    const title = await dom.waitFor(() =>
      dom.container.querySelector<HTMLElement>("h1.title"),
    );
    const enter = async (text: string) =>
      act(async () => {
        title.textContent = text;
        title.dispatchEvent(
          new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
        );
      });
    await enter("First title");
    await dom.waitFor(() => writes === 1);
    await enter("Keep the newer title");
    await act(async () => release());
    await dom.waitFor(() => writes === 2);
    await dom.waitFor(() =>
      document.body.textContent?.includes("Rename failed"),
    );
    expect(stored).toBe("First title");
    expect(title.textContent).toBe("Keep the newer title");
    await clickButton("Done");
    await dom.waitFor(() => currentPath() === "/orgs/o1/spaces/s1/pages/p1");
    expect(stored).toBe("Keep the newer title");
  });

  it("keeps queued title text when its page is unmounted during a pending save", async () => {
    visit(`/orgs/o1/spaces/s1/pages/p1?${CR}`);
    let release = () => {};
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    let writes = 0;
    dom.route("PATCH", `${PAGE}?${CR}`, async () => {
      writes += 1;
      if (writes === 1) await pending;
      return { body: { head: `r${writes + 1}` } };
    });
    dom.route("GET", `${SPACE}/pages/p2?${CR}`, () => ({
      body: {
        head: "r1",
        page: {
          id: "p2",
          title: "Usage",
          type: "page",
          order: 2,
          fields: {},
          body: body("Usage"),
        },
      },
    }));
    await renderApp();
    const title = await dom.waitFor(() =>
      dom.container.querySelector<HTMLElement>("h1.title"),
    );
    const enter = async (text: string) =>
      act(async () => {
        title.textContent = text;
        title.dispatchEvent(
          new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
        );
      });
    await enter("First title");
    await dom.waitFor(() => writes === 1);
    await enter("Queued title");
    const next = await dom.waitFor(() =>
      dom.container.querySelector<HTMLAnchorElement>('a[href*="/pages/p2?"]'),
    );
    await dom.click(next);
    await dom.waitFor(
      () => dom.container.querySelector("h1.title")?.textContent === "Usage",
    );
    await act(async () => release());
    await dom.waitFor(() => writes === 2);
    const saved = dom.calls.filter((call) => call.method === "PATCH");
    expect(saved.map((call) => call.body)).toEqual([
      { title: "First title" },
      { title: "Queued title" },
    ]);
  });

  it("retains a failed title and retries it before leaving edit mode", async () => {
    visit(`/orgs/o1/spaces/s1/pages/p1?${CR}`);
    let isRejected = true;
    dom.route("PATCH", `${PAGE}?${CR}`, () =>
      isRejected
        ? {
            status: 503,
            body: { code: "service/busy", message: "Rename failed" },
          }
        : { body: { head: "r2" } },
    );
    await renderApp();
    const title = await dom.waitFor(() =>
      dom.container.querySelector<HTMLElement>("h1.title"),
    );
    const enter = async () =>
      act(async () => {
        title.dispatchEvent(
          new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
        );
      });
    await act(async () => {
      title.textContent = "New title";
    });
    await enter();
    await dom.waitFor(() => callsTo("PATCH").length === 1);
    await enter();
    await dom.waitFor(() => callsTo("PATCH").length === 2);
    await clickButton("Done");
    expect(currentPath()).toBe(`/orgs/o1/spaces/s1/pages/p1?${CR}`);
    expect(title.textContent).toBe("New title");
    isRejected = false;
    await clickButton("Done");
    await dom.waitFor(() => currentPath() === "/orgs/o1/spaces/s1/pages/p1");
    expect(callsTo("PATCH").length).toBeGreaterThanOrEqual(3);
  });

  it("waits for an in-flight title save before leaving edit mode", async () => {
    visit(`/orgs/o1/spaces/s1/pages/p1?${CR}`);
    let release = () => {};
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    dom.route("PATCH", `${PAGE}?${CR}`, async () => {
      await pending;
      return { body: { head: "r2" } };
    });
    await renderApp();
    const title = await dom.waitFor(() =>
      dom.container.querySelector<HTMLElement>("h1.title"),
    );
    await act(async () => {
      title.textContent = "New title";
      title.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      );
    });
    await dom.waitFor(() => callsTo("PATCH").length === 1);
    await clickButton("Done");
    expect(currentPath()).toBe(`/orgs/o1/spaces/s1/pages/p1?${CR}`);
    await act(async () => release());
    await dom.waitFor(() => currentPath() === "/orgs/o1/spaces/s1/pages/p1");
    expect(callsTo("PATCH")).toHaveLength(1);
  });

  it("clears a previous page's save error when opening another page", async () => {
    visit(`/orgs/o1/spaces/s1/pages/p1?${CR}`);
    dom.route("GET", `${SPACE}/pages/p2?${CR}`, () => ({
      body: {
        head: "r1",
        page: {
          id: "p2",
          title: "Usage",
          type: "page",
          order: 2,
          fields: {},
          body: body("Usage"),
        },
      },
    }));
    await renderApp();
    await dom.waitFor(() => output("Editor branch") === "cr/1");
    await clickButton("Report save error");
    const second = await dom.waitFor(() =>
      dom.container.querySelector<HTMLAnchorElement>('a[href*="/pages/p2?"]'),
    );
    await dom.click(second);
    await dom.waitFor(
      () => dom.container.querySelector("h1.title")?.textContent === "Usage",
    );
    expect(dom.container.querySelector(".save-state")).toBeNull();
    await clickButton("Done");
    await dom.waitFor(() => currentPath() === "/orgs/o1/spaces/s1/pages/p2");
  });

  it("keeps edit mode when a plugin's stop task fails and allows retry", async () => {
    visit(`/orgs/o1/spaces/s1/pages/p1?${CR}`);
    await renderApp();
    let attempts = 0;
    ui.registerSlot("space.bar", {
      id: "stop-task",
      component: function StopTaskBar(props) {
        useEffect(
          () =>
            props.onStopEditing(async () => {
              attempts += 1;
              if (attempts === 1) throw new Error("Temporary cleanup failure");
            }),
          [props.onStopEditing],
        );
        return <span>Plugin guard</span>;
      },
    });
    await dom.waitFor(() => dom.text().includes("Plugin guard"));
    await clickButton("Done");
    expect(attempts).toBe(1);
    expect(dom.button("Done")).toBeDefined();
    expect(currentPath()).toBe(`/orgs/o1/spaces/s1/pages/p1?${CR}`);
    await clickButton("Done");
    await dom.waitFor(() => currentPath() === "/orgs/o1/spaces/s1/pages/p1");
    expect(attempts).toBe(2);
  });

  it.each([false, true])(
    "keeps the editor when saving fails (in flight %s)",
    async (isInFlight) => {
      visit(`/orgs/o1/spaces/s1/pages/p1?${CR}`);
      await renderApp();
      await dom.waitFor(() => output("Editor branch") === "cr/1");
      if (isInFlight) {
        await clickButton("Report saving");
        await clickButton("Done");
        await clickButton("Report save error");
      } else {
        await clickButton("Report save error");
        await clickButton("Done");
      }
      expect(currentPath()).toBe(`/orgs/o1/spaces/s1/pages/p1?${CR}`);
      expect(dom.button("Done")).toBeDefined();
      expect(output("Editor mount")).toBe("1");
      await clickButton("Report saved");
      await clickButton("Done");
      await dom.waitFor(() => currentPath() === "/orgs/o1/spaces/s1/pages/p1");
    },
  );

  it("loads the space and the page from ?branch= and keeps it in links", async () => {
    visit(`/orgs/o1/spaces/s1/pages/p1?${CR}`);
    const seen: { branch: string; entryId: string }[] = [];
    await renderApp();
    ui.registerSlot("page.header", {
      id: "probe",
      component: (props) => {
        seen.push({ branch: props.branch, entryId: props.entryId });
        return (
          <button type="button" onClick={() => props.openBranch("main")}>
            Leave
          </button>
        );
      },
    });

    await dom.waitFor(() => output("Editor branch") === "cr/1");
    expect(callsTo("GET")).toContain(`${SPACE}?${CR}`);
    expect(callsTo("GET")).toContain(`${PAGE}?${CR}`);
    // A branch is edit mode; without a plugin's bar item the bar names it.
    expect(dom.container.querySelector(".bar .tag")?.textContent).toBe("cr/1");
    expect(dom.button("Done")).toBeDefined();
    const link = [...dom.container.querySelectorAll("nav a")].find(
      (anchor) => anchor.textContent === "Intro",
    );
    expect(link?.getAttribute("href")).toBe(
      `/orgs/o1/spaces/s1/pages/p1?${CR}`,
    );
    await dom.waitFor(() => seen.length > 0);
    expect(seen.at(-1)).toEqual({ branch: "cr/1", entryId: "p1" });

    await clickButton("Leave");
    await dom.waitFor(() => output("Editor branch") === "main");
    expect(currentPath()).toBe("/orgs/o1/spaces/s1/pages/p1");
    expect(dom.button("Done")).toBeUndefined();
    expect(dom.button("Edit")).toBeDefined();
    expect(output("Editor mount")).toBe("2");
  });

  it("keeps the branch on the way back from space settings", async () => {
    visit(`/orgs/o1/spaces/s1/settings?${CR}`);
    dom.route("GET", `${SPACE}/site`, () => ({
      body: { site: null, canPublish: true, head: "r1" },
    }));
    await renderApp();
    const back = await dom.waitFor(() =>
      [...dom.container.querySelectorAll<HTMLElement>(".bar a")].find(
        (anchor) => anchor.textContent === "Back to pages",
      ),
    );
    expect(back.getAttribute("href")).toBe(`/orgs/o1/spaces/s1?${CR}`);
    const intro = [...dom.container.querySelectorAll("nav a")].find(
      (anchor) => anchor.textContent === "Intro",
    );
    expect(intro?.getAttribute("href")).toBe(
      `/orgs/o1/spaces/s1/pages/p1?${CR}`,
    );
  });

  it("moves the first body save on main to the resolved branch without remounting the editor", async () => {
    visit("/orgs/o1/spaces/s1/pages/p1");
    const asked: (string | undefined)[] = [];
    const saves: { path: string; base: unknown }[] = [];
    let heads = 1;
    dom.route("PUT", `${PAGE}/body?${CR}`, (call) => {
      saves.push({
        path: call.path,
        base: (call.body as { base: unknown }).base,
      });
      return { body: { head: `r${++heads}` } };
    });
    await renderApp();
    ui.registerEditBranch(async (context) => {
      asked.push(context.entryId);
      return "cr/1";
    });
    await dom.waitFor(() => output("Editor branch") === "main");

    await clickButton("Save one");
    await clickButton("Save two");
    await dom.waitFor(() => output("Save status") === "saved two");
    await dom.waitFor(() => output("Editor branch") === "cr/1");

    expect(asked).toEqual(["p1"]);
    expect(currentPath()).toBe(`/orgs/o1/spaces/s1/pages/p1?${CR}`);
    expect(saves.map((save) => save.base)).toEqual(["r1", "r2"]);
    expect(callsTo("PUT").every((path) => path.endsWith(`?${CR}`))).toBe(true);
    expect(output("Editor mount")).toBe("1");
    expect(callsTo("GET")).toContain(`${PAGE}?${CR}`);

    // The branch's reload answered an older head; the next save must still
    // be based on the head the last save returned.
    await clickButton("Save one");
    await dom.waitFor(() => saves.length === 3);
    expect(saves[2]?.base).toBe("r3");
    expect(output("Editor mount")).toBe("1");
  });

  it("creates a page on the resolved branch and opens it there", async () => {
    visit("/orgs/o1/spaces/s1");
    dom.route("POST", `${SPACE}/pages?${CR}`, () => ({
      status: 201,
      body: { page: { id: "p1" }, head: "r2" },
    }));
    await renderApp();
    const asked: (string | undefined)[] = [];
    ui.registerEditBranch(async (context) => {
      asked.push(context.entryId);
      return "cr/1";
    });

    await clickButton("+ New page");
    await dom.waitFor(() => output("Editor branch") === "cr/1");
    expect(asked).toEqual([undefined]);
    expect(callsTo("POST")).toEqual([`${SPACE}/pages?${CR}`]);
    expect(currentPath()).toBe(`/orgs/o1/spaces/s1/pages/p1?${CR}`);
  });

  it("keeps writes on main when no resolver chooses a branch", async () => {
    visit("/orgs/o1/spaces/s1/pages/p1?edit=1");
    dom.route("PUT", `${PAGE}/body`, () => ({ body: { head: "r2" } }));
    dom.route("PATCH", PAGE, () => ({
      body: { page: { id: "p1" }, head: "r3" },
    }));
    await renderApp();
    await dom.waitFor(() => output("Editor branch") === "main");

    await clickButton("Save one");
    await dom.waitFor(() => output("Save status") === "saved one");
    await renameFromMenu("Intro", "Start");
    await dom.waitFor(() => callsTo("PATCH").length === 1);
    expect(callsTo("PUT")).toEqual([`${PAGE}/body`]);
    expect(callsTo("PATCH")).toEqual([PAGE]);
    expect(currentPath()).toBe("/orgs/o1/spaces/s1/pages/p1?edit=1");
    expect(output("Editor branch")).toBe("main");
  });

  it("renames on the resolved branch and asks once per visit", async () => {
    visit("/orgs/o1/spaces/s1/pages/p1");
    let asked = 0;
    dom.route("PATCH", `${PAGE}?${CR}`, () => ({
      body: { page: { id: "p1" }, head: "r2" },
    }));
    await renderApp();
    ui.registerEditBranch(async () => {
      asked++;
      return "cr/1";
    });
    await renameFromMenu("Intro", "Start");
    await dom.waitFor(() => output("Editor branch") === "cr/1");
    expect(callsTo("PATCH")).toEqual([`${PAGE}?${CR}`]);
    expect(asked).toBe(1);
  });

  it("shows a resolver's error and does not write", async () => {
    visit("/orgs/o1/spaces/s1/pages/p1");
    await renderApp();
    ui.registerEditBranch(async () => {
      throw new Error("could not start a change request");
    });
    await clickButton("Save one");
    await dom.waitFor(
      () => output("Save status") === "failed could not start a change request",
    );
    expect(callsTo("PUT")).toEqual([]);
    expect(currentPath()).toBe("/orgs/o1/spaces/s1/pages/p1");
  });

  it("shows the message of a rejected commit", async () => {
    visit("/orgs/o1/spaces/s1/pages/p1");
    dom.route("PATCH", PAGE, () => ({
      status: 409,
      body: {
        code: "change-requests/commit-rejected",
        message: "this space uses change requests; edit in a change request",
      },
    }));
    await renderApp();
    await renameFromMenu("Intro", "Start");
    const toast = await dom.waitFor(() =>
      document.querySelector('.toast[role="status"]'),
    );
    expect(toast.textContent).toBe(
      "this space uses change requests; edit in a change request",
    );
  });
});
