/** 内置业务 Service 更新验收：稳定资源、操作快照、安全策略与失败保旧。 */
import assert from "node:assert/strict";
import test from "node:test";
import { Downtown, EnvService } from "@downcity/downtown";
import { AccountsService, CreditsService, FeedbackService, OrganizationsService, PaymentService, UsageService } from "../bin/index.js";
import { createSqliteDb } from "./usage/sqlite-db.mjs";
import { create_test_admin_session } from "./admin-fixture.mjs";
const gate = () => { let release; const promise = new Promise((resolve) => { release = resolve; }); return { promise, release }; };
async function fixture(service) {
  const database = createSqliteDb(":memory:"); const downtown = new Downtown({ database }); downtown.use(new EnvService()); downtown.use(service); await downtown.health();
  const user = (await (await downtown.runtime.get_authenticator()).createToken({ user_id: "owner" })).user_token;
  const admin = await create_test_admin_session(downtown);
  const request = (path, body, token = user) => downtown.fetch(new Request(`http://localhost/v1/${service.id}/${path}`, {
    method: body === undefined ? "GET" : "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }));
  return { downtown, database, request, admin };
}
function block_action(service, id) {
  const entered = gate(); const release = gate(); let once = true;
  service.hook.before(async (ctx) => { if (ctx.action.id === id && once) { once = false; entered.release(); await release.promise; } });
  return { entered, release };
}

test("Organizations keeps per-operation limits and refuses count overflow after lowering across high slots", async () => {
  const service = new OrganizationsService({ max_organizations_per_user: 3 }); const f = await fixture(service);
  try {
    const first = await service.create("owner", { name: "one" }); await service.create("owner", { name: "two" }); await service.create("owner", { name: "three" });
    await service.archive("owner", { organization_id: first.organization.organization_id }); await service.renew({ max_organizations_per_user: 2 });
    await assert.rejects(service.create("owner", { name: "overflow" }), /LIMIT_REACHED/);
    assert.equal((await service.list_my("owner")).length, 2);
    await service.renew({ max_organizations_per_user: 3 });
    const block = block_action(service, "create"); const old = f.request("create", { name: "old-bound" }); await block.entered.promise;
    await service.renew({ max_organizations_per_user: 2 }); block.release.release(); assert.equal((await old).status, 200);
    await assert.rejects(service.create("owner", { name: "new" }), /LIMIT_REACHED/);
    for (const next of [{ max_organizations_per_user: 0 }, { max_organizations_per_user: 1.5 }, { max_organizations_per_user: 5, tables: {} }]) await assert.rejects(service.renew(next));
    assert.equal((await service.list_my("owner")).length, 3);
  } finally { await f.downtown.dispose(); }
});

test("Usage binds all Readers before hooks and keeps borrowed Service references stable", async () => {
  const seen = [];
  const readers = (name) => ({ ai_usage_reader: {
    aggregate_user_daily_usage: async () => { seen.push(`${name}.ai`); return { days: [], data_available_from: null }; },
    list_user_recent_usage: async () => ({ items: [], has_more: false }),
    aggregate_admin_usage: async () => { seen.push(`${name}.admin-ai`); return { users: [] }; },
  }, credits_usage_reader: {
    aggregate_user_daily_charges: async () => { seen.push(`${name}.credits`); return { days: [], data_available_from: null }; },
    aggregate_admin_charges: async () => ({}),
  }, account_usage_reader: { list_usage_account_registrations: async () => { seen.push(`${name}.accounts`); return []; } } });
  const old = readers("old"); const next = readers("new"); const service = new UsageService(old); const f = await fixture(service);
  try {
    const block = block_action(service, "me"); const query = "me?from=2026-01-01&to=2026-01-01&timezone=UTC";
    const old_request = f.request(query); await block.entered.promise; await service.renew(next); block.release.release(); assert.equal((await old_request).status, 200);
    assert.equal((await f.request(query)).status, 200);
    assert.equal((await f.request("admin/retention?from=2026-01-01&to=2026-01-01&timezone=UTC", undefined, f.admin)).status, 200);
    assert.deepEqual(seen, ["old.ai", "old.credits", "new.ai", "new.credits", "new.admin-ai", "new.accounts"]);
    assert.equal(service.options.ai_usage_reader, next.ai_usage_reader); assert.equal(Object.isFrozen(next.ai_usage_reader), false);
    await assert.rejects(service.renew({ ...next, ai_usage_reader: {} }), /Invalid/);
    await assert.rejects(service.renew({ ...next, database: {} }), /accepts only/);
    assert.equal(service.options.ai_usage_reader, next.ai_usage_reader);
  } finally { await f.downtown.dispose(); }
});

test("Accounts keeps authentication resources, binds token TTL and revalidates durable OAuth callbacks", async () => {
  const service = new AccountsService({ local_login: true, token_ttl: "1h", trusted_web_callbacks: ["https://product.example/callback"] }); const f = await fixture(service);
  try {
    const runtime = service.runtime; const auth = runtime.auth; const issue = service.install_context.createUserToken; const ttls = [];
    service.install_context.createUserToken = (input) => { ttls.push(input.ttl); return issue(input); };
    const block = block_action(service, "login/start"); const old = f.request("login/start", { provider: "local", client_type: "cli" }); await block.entered.promise;
    await service.renew({ token_ttl: "2h", trusted_web_callbacks: ["https://product.example/callback"] }); block.release.release(); assert.equal((await old).status, 200);
    assert.equal((await f.request("login/start", { provider: "local", client_type: "cli" })).status, 200); assert.deepEqual(ttls, ["1h", "2h"]);
    const flow = runtime.flow; const pending = await flow.start("google", "web", new Request("https://downtown.example/login"), { client_type: "web", redirect_uri: "https://product.example/callback", state: "s".repeat(32), code_challenge: "c".repeat(43), code_challenge_method: "S256" });
    await service.renew({}); await assert.rejects(runtime.flow.read(pending.login_id), /trusted product callback/);
    assert.equal(runtime, service.runtime); assert.equal(auth, service.runtime.auth);
    await assert.rejects(service.renew({ token_ttl: "31d" }), /token_ttl/); await assert.rejects(service.renew({ providers: [] }), /accepts only/);
    await assert.rejects(service.renew({ trusted_web_callbacks: ["https://example.com/callback?untrusted=1"] }));
    assert.equal(runtime.read_token_ttl(), undefined);
  } finally { await f.downtown.dispose(); }
});

test("Payment binds resolver and policy together while preserving wallet, inbox and old orders", async () => {
  const pending = gate(); const entered = gate();
  const service = new PaymentService({ providers: [], topup_policy: { currency: "usd", minimum_minor: 10 }, resolve_topup: async () => { entered.release(); await pending.promise; return { credits: 100 }; }, on_paid: async () => {} });
  const f = await fixture(service);
  try {
    const wallet = service.wallet; const inbox = service.inbox;
    const operation = {}; const old = service.resolve_topup({ user_id: "owner", provider: "fixture", currency: "usd", topup_amount_minor: 10 }, operation); await entered.promise;
    await service.renew({ topup_policy: { currency: "usd", minimum_minor: 20 }, resolve_topup: () => ({ credits: 200 }) }); pending.release();
    assert.equal((await old).credits, 100); assert.equal(service.get_topup_policy(operation).minimum_minor, 10);
    assert.equal((await service.resolve_topup({})).credits, 200); assert.equal(service.get_topup_policy().minimum_minor, 20);
    assert.equal(service.wallet, wallet); assert.equal(service.inbox, inbox);
    await assert.rejects(service.renew({ resolve_topup: () => ({ credits: 300 }), on_paid: async () => {} }), /accepts only/);
    await assert.rejects(service.renew({ resolve_topup: () => ({}), topup_policy: { currency: "usd", minimum_minor: 0 } }), /Invalid/);
    assert.equal((await service.resolve_topup({})).credits, 200);
    await service.renew({ resolve_topup: () => ({ credits: 250 }) }); assert.equal(service.get_topup_policy(), null);
  } finally { pending.release(); await f.downtown.dispose(); }
});

test("Credits Feedback and Env have no service runtime config and reject renew", async () => {
  for (const service of [new CreditsService(), new FeedbackService(), new EnvService()]) await assert.rejects(service.renew({}), /does not support renew/);
});

test("Payment checkout captures old resolver and stores immutable amount and Credits despite concurrent renew", async () => {
  const entered = gate(); const release = gate(); const checkouts = [];
  const provider = {
    id: "fixture", label: "Fixture", env: [],
    method: () => ({ id: "fixture", type: "checkout", enabled: true, label: "Fixture", service: "payment", action: "checkout/create", requires_user: true, currency: "usd" }),
    createCheckout: async (input) => { checkouts.push(input.payment); return { provider_session_id: `s_${input.payment.payment_id}`, checkout_url: "https://pay.example/checkout" }; },
    parseWebhook: async () => { throw new Error("unused fixture"); },
  };
  const service = new PaymentService({ providers: [provider], topup_policy: { currency: "usd", minimum_minor: 10 },
    resolve_topup: async () => { entered.release(); await release.promise; return { credits: 111 }; }, on_paid: async () => {} });
  const f = await fixture(service); f.downtown.queue.use({ send: async () => {} });
  try {
    const first = f.request("checkout/create", { method_id: "fixture", topup_amount_minor: 100, idempotency_key: "renew-first" }); await entered.promise;
    await service.renew({ resolve_topup: () => ({ credits: 222 }), topup_policy: { currency: "usd", minimum_minor: 20 } }); release.release();
    assert.equal((await first).status, 200);
    assert.equal((await f.request("checkout/create", { method_id: "fixture", topup_amount_minor: 100, idempotency_key: "renew-second" })).status, 200);
    const orders = await service._tables.payments.select({ user_id: "owner" });
    assert.deepEqual(orders.map((row) => row.credits).sort(), [111, 222]); assert.ok(orders.every((row) => row.amount_minor === 100));
    assert.deepEqual(checkouts.map((row) => row.credits), [111, 222]);
  } finally { release.release(); await f.downtown.dispose(); }
});

test("all business renew calls isolate queued policy data and retain borrowed Readers and functions", async () => {
  const callback = "https://product.example/callback";
  const accounts = new AccountsService(); const payment = new PaymentService({ providers: [], resolve_topup: () => ({ credits: 1 }), on_paid: async () => {} });
  const organizations = new OrganizationsService({ max_organizations_per_user: 1 });
  const readers = { ai_usage_reader: { aggregate_user_daily_usage: async () => ({}), list_user_recent_usage: async () => ({}), aggregate_admin_usage: async () => ({}) },
    credits_usage_reader: { aggregate_user_daily_charges: async () => ({}), aggregate_admin_charges: async () => ({}) }, account_usage_reader: { list_usage_account_registrations: async () => [] } };
  const usage = new UsageService(readers); const resolver = () => ({ credits: 10 });
  const inputs = [
    [accounts, { token_ttl: "1h", trusted_web_callbacks: [callback] }, (input) => { input.token_ttl = "2h"; input.trusted_web_callbacks.push("https://other.example/callback"); }],
    [payment, { resolve_topup: resolver, topup_policy: { currency: "usd", minimum_minor: 10 } }, (input) => { input.resolve_topup = () => ({ credits: 20 }); input.topup_policy.minimum_minor = 20; }],
    [organizations, { max_organizations_per_user: 3 }, (input) => { input.max_organizations_per_user = 9; }],
    [usage, { ...readers }, (input) => { input.ai_usage_reader = {}; input.account_usage_reader = {}; }],
  ];
  for (const [service, input, mutate] of inputs) {
    const release = gate(); const blocker = service.serialize_update(() => release.promise);
    const updated = service.renew(input); mutate(input); release.release(); await blocker; await updated;
  }
  assert.equal(accounts.policy.token_ttl, "1h"); assert.deepEqual(accounts.policy.trusted_web_callbacks, [callback]);
  assert.equal(payment.get_topup_policy().minimum_minor, 10); assert.equal(payment.policy.resolve_topup, resolver); assert.equal((await payment.resolve_topup({})).credits, 10);
  assert.equal(organizations.max_organizations_per_user, 3); assert.equal(usage.options.ai_usage_reader, readers.ai_usage_reader);
  assert.equal(usage.options.account_usage_reader, readers.account_usage_reader); assert.equal(Object.isFrozen(readers.ai_usage_reader), false);
});
