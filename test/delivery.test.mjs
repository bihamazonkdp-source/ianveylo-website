// Lokalni test isporuke: node --test test/
// Simulira Paddle webhook -> Brevo email -> preuzimanje (R2), bez pravih ključeva i mreže.
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import worker from "../src/worker.js";

const SECRETS = { PADDLE_WEBHOOK_SECRET: "whsec_test", PADDLE_API_KEY: "pdl_test", BREVO_API_KEY: "xkeysib_test", LINK_SECRET: "x".repeat(48) };
const BUNDLE_PRICE = "pri_01ma1mfh84fqsytkv1ffbgh93g";

function makeEnv() {
  const store = new Map([
    ["the-obedience-protocol.pdf", "%PDF-obedience"],
    ["the-final-protocol.pdf", "%PDF-final"],
  ]);
  return {
    ...SECRETS,
    SENDER_EMAIL: "books@ianveylo.com",
    SITE_URL: "https://ianveylo.com",
    BREVO_LIST_ID: "2",
    ASSETS: { fetch: async () => new Response("asset") },
    BOOKS: {
      store,
      head: async (k) => (store.has(k) ? { size: store.get(k).length } : null),
      get: async (k) => (store.has(k) ? { body: store.get(k), size: store.get(k).length } : null),
      put: async (k, v) => void store.set(k, v),
    },
  };
}

// Lažni Paddle + Brevo.
function mockNetwork(opts = {}) {
  const calls = { brevo: [], paddle: [] };
  globalThis.fetch = async (url, init = {}) => {
    url = String(url);
    if (url.startsWith("https://api.paddle.com")) {
      calls.paddle.push(url);
      if (opts.paddleDown) return new Response("boom", { status: 500 });
      if (url.includes("/customers/")) return Response.json({ data: { id: "ctm_1", email: opts.email ?? "buyer@example.com" } });
      if (url.includes("/adjustments")) return Response.json({ data: opts.adjustments ?? [] });
    }
    if (url.startsWith("https://api.brevo.com/v3/smtp/email")) {
      calls.brevo.push(JSON.parse(init.body));
      return opts.brevoDown ? new Response("nope", { status: 500 }) : Response.json({ messageId: "m1" }, { status: 201 });
    }
    throw new Error("unexpected fetch " + url);
  };
  return calls;
}

function signed(event, { secret = SECRETS.PADDLE_WEBHOOK_SECRET, ts = Math.floor(Date.now() / 1000) } = {}) {
  const body = JSON.stringify(event);
  const h1 = crypto.createHmac("sha256", secret).update(`${ts}:${body}`).digest("hex");
  return new Request("https://ianveylo.com/api/paddle", { method: "POST", body, headers: { "Paddle-Signature": `ts=${ts};h1=${h1}` } });
}

const completed = (id = "txn_test1", priceId = BUNDLE_PRICE) => ({
  event_type: "transaction.completed",
  data: { id, customer_id: "ctm_1", items: [{ price: { id: priceId } }] },
});

function linksFrom(mail) {
  return [...mail.htmlContent.matchAll(/href="([^"]+)"/g)].map((m) => m[1].replaceAll("&amp;", "&"));
}

test("kupnja bundlea: email s 2 linka i oznaka 'sent'", async () => {
  const env = makeEnv(); const net = mockNetwork();
  const res = await worker.fetch(signed(completed()), env);
  assert.equal(res.status, 200); assert.equal(await res.text(), "sent");
  assert.equal(net.brevo.length, 1);
  assert.equal(net.brevo[0].to[0].email, "buyer@example.com");
  assert.equal(linksFrom(net.brevo[0]).length, 2);
  assert.ok(env.BOOKS.store.has("sent/txn_test1"));
});

test("linkovi iz emaila stvarno skidaju PDF", async () => {
  const env = makeEnv(); const net = mockNetwork();
  await worker.fetch(signed(completed()), env);
  for (const link of linksFrom(net.brevo[0])) {
    const res = await worker.fetch(new Request(link), env);
    assert.equal(res.status, 200, link);
    assert.equal(res.headers.get("content-type"), "application/pdf");
  }
});

test("ponovljena obavijest ne šalje drugi email", async () => {
  const env = makeEnv(); const net = mockNetwork();
  await worker.fetch(signed(completed()), env);
  const res = await worker.fetch(signed(completed()), env);
  assert.equal(await res.text(), "already sent");
  assert.equal(net.brevo.length, 1);
});

test("pojedinačne knjige (sve cijene) dobivaju ispravan link", async () => {
  const cases = {
    pri_01ma1mfgxparyepffcnq8w2tv4: 1, pri_01ma1mfh04yprxq4tnraet3ar4: 1,
    pri_01ma1mfh2ybpnbbb0p1xkn887c: 1, pri_01ma1mfh59w4jeqwc6n3540sv4: 1,
  };
  for (const [price, n] of Object.entries(cases)) {
    const env = makeEnv(); const net = mockNetwork();
    const res = await worker.fetch(signed(completed("txn_" + price, price)), env);
    assert.equal(await res.text(), "sent", price);
    assert.equal(linksFrom(net.brevo[0]).length, n, price);
  }
});

test("neispravan potpis i star timestamp -> 401", async () => {
  const env = makeEnv(); mockNetwork();
  assert.equal((await worker.fetch(signed(completed(), { secret: "pogresan" }), env)).status, 401);
  assert.equal((await worker.fetch(signed(completed(), { ts: 1000 }), env)).status, 401);
});

test("Brevo pada -> 502 i bez oznake (Paddle ponavlja)", async () => {
  const env = makeEnv(); mockNetwork({ brevoDown: true });
  const res = await worker.fetch(signed(completed()), env);
  assert.equal(res.status, 502);
  assert.ok(!env.BOOKS.store.has("sent/txn_test1"));
});

test("Paddle API pada kod webhooka -> 5xx kontrolirano (ne baca iznimku)", async () => {
  const env = makeEnv(); mockNetwork({ paddleDown: true });
  const res = await worker.fetch(signed(completed()), env);
  assert.ok(res.status >= 500 && res.status < 600);
});

test("preuzimanje: krivotvoren link -> 403", async () => {
  const env = makeEnv(); mockNetwork();
  const res = await worker.fetch(new Request("https://ianveylo.com/download?t=txn_x&b=final&s=abc"), env);
  assert.equal(res.status, 403);
});

test("preuzimanje: refundirana narudžba -> 403", async () => {
  const env = makeEnv(); const net = mockNetwork();
  await worker.fetch(signed(completed()), env);
  mockNetwork({ adjustments: [{ action: "refund", status: "approved" }] });
  const res = await worker.fetch(new Request(linksFrom(net.brevo[0])[0]), env);
  assert.equal(res.status, 403);
});

test("preuzimanje: Paddle API privremeno pada -> kontroliran odgovor, ne iznimka", async () => {
  const env = makeEnv(); const net = mockNetwork();
  await worker.fetch(signed(completed()), env);
  mockNetwork({ paddleDown: true });
  const res = await worker.fetch(new Request(linksFrom(net.brevo[0])[0]), env);
  assert.ok(res.status === 503 || res.status === 200, "status " + res.status);
});

test("novi email: jedna knjiga = jedan gumb, bundle = dva, linkovi rade", async () => {
  let env = makeEnv(), net = mockNetwork();
  await worker.fetch(signed(completed("txn_one", "pri_01ma1mfgxparyepffcnq8w2tv4")), env);
  assert.equal((net.brevo[0].htmlContent.match(/Download the book/g) || []).length, 1);
  assert.match(net.brevo[0].htmlContent, /Your Books Are Ready\./);
  assert.match(net.brevo[0].htmlContent, /The Obedience Protocol/);
  assert.doesNotMatch(net.brevo[0].htmlContent, /The Final Protocol/);
  env = makeEnv(); net = mockNetwork();
  await worker.fetch(signed(completed("txn_two")), env);
  assert.equal((net.brevo[0].htmlContent.match(/Download the book/g) || []).length, 2);
  for (const link of linksFrom(net.brevo[0])) assert.equal((await worker.fetch(new Request(link), env)).status, 200);
});
