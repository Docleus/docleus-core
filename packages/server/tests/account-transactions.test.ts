import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { testStorageLocation } from "@docleus/testing";
import { afterEach, expect, it } from "vitest";
import type { Instance } from "../src/index.ts";
import { account, bootWith, client } from "./helpers.ts";

const instances: Instance[] = [];
const directories: string[] = [];
const boot = bootWith(instances);

afterEach(async () => {
  await Promise.all(instances.splice(0).map((instance) => instance.dispose()));
  await Promise.all(
    directories
      .splice(0)
      .map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

async function sharedInstances() {
  const dataDir = await mkdtemp(
    join(tmpdir(), "docleus-account-transactions-"),
  );
  directories.push(dataDir);
  const database = await testStorageLocation();
  const options = { dataDir, database, role: "web" } as const;
  const first = await boot(options);
  const second = await boot(options);
  return { first, second };
}

it("creates one initial admin across instances sharing a database", async () => {
  const { first, second } = await sharedInstances();
  const responses = await Promise.all(
    [first, second].map((instance, index) =>
      client(instance).call("POST", "/api/setup", {
        token: instance.setupToken,
        email: `admin${index}@example.com`,
        name: "Admin",
        password: "correct horse",
      }),
    ),
  );
  expect(responses.map((response) => response.status).toSorted()).toEqual([
    201, 409,
  ]);
  expect(await first.ctx.identity.countUsers()).toBe(1);
  expect(await first.ctx.authz.listGrants({ kind: "instance" })).toHaveLength(
    1,
  );
});

it.each(["instance", "org"] as const)(
  "retains the last %s administrator across instances",
  async (kind) => {
    const { first, second } = await sharedInstances();
    const alice = await account(first, "alice@example.com", { isAdmin: true });
    const bob = await account(first, "bob@example.com", { isAdmin: true });
    const org = await first.ctx.content.createOrg({
      slug: "acme",
      name: "Acme",
    });
    const scope = { kind: "org", orgId: org.id } as const;
    await first.ctx.authz.grant(alice.id, scope, "owner");
    await first.ctx.authz.grant(bob.id, scope, "owner");

    const responses = await Promise.all(
      [alice, bob].map((user, index) => {
        const api = client(index === 0 ? first : second, { token: user.token });
        return kind === "instance"
          ? api.call("PUT", `/api/users/${user.id}/admin`, { isAdmin: false })
          : api.call("DELETE", `/api/orgs/${org.id}/members/${user.id}`);
      }),
    );
    expect(responses.map((response) => response.status).toSorted()).toEqual(
      kind === "instance" ? [200, 409] : [204, 409],
    );
    const remaining = await first.ctx.authz.listGrants(
      kind === "instance" ? { kind } : scope,
    );
    expect(remaining).toHaveLength(1);
  },
);

it("rolls back signup and invitation consumption when the grant fails", async () => {
  const instance = await boot();
  const admin = await account(instance, "admin@example.com", { isAdmin: true });
  const { org } = await admin.api.json<{ org: { id: string } }>(
    "POST",
    "/api/orgs",
    { slug: "acme", name: "Acme" },
  );
  const { token } = await instance.ctx.identity.createInvitation({
    email: "new@example.com",
    data: { kind: "org", orgId: org.id, role: "member" },
  });
  await instance.ctx.storage.db.schema
    .createIndex("test_one_grant_per_scope")
    .on("authz_grants" as never)
    .column("scope_key" as never)
    .unique()
    .execute();
  const input = {
    invitation: token,
    name: "New",
    password: "correct horse",
  };
  const response = await client(instance).call(
    "POST",
    "/api/auth/signup",
    input,
  );
  expect(response.status).toBe(500);
  expect(await instance.ctx.identity.findUserByEmail("new@example.com")).toBe(
    undefined,
  );
  expect(await instance.ctx.identity.findInvitation(token)).toBeDefined();

  await instance.ctx.storage.db.schema
    .dropIndex("test_one_grant_per_scope")
    .execute();
  expect(
    (await client(instance).call("POST", "/api/auth/signup", input)).status,
  ).toBe(201);
});
