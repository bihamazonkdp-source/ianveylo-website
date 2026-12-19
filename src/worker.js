// Paddle -> email s linkovima (Brevo) -> preuzimanje iz privatnog R2 spremnika.
// Tajne (wrangler secret put ...): PADDLE_WEBHOOK_SECRET, PADDLE_API_KEY, BREVO_API_KEY, LINK_SECRET
const BOOKS = {
  obedience: { title: "The Obedience Protocol", file: "the-obedience-protocol.pdf" },
  final: { title: "The Final Protocol", file: "the-final-protocol.pdf" },
};
const PRICES = {
  pri_01ma1mfgxparyepffcnq8w2tv4: ["obedience"],
  pri_01ma1mfh04yprxq4tnraet3ar4: ["obedience"],
  pri_01ma1mfh2ybpnbbb0p1xkn887c: ["final"],
  pri_01ma1mfh59w4jeqwc6n3540sv4: ["final"],
  pri_01ma1mfh84fqsytkv1ffbgh93g: ["obedience", "final"],
};

export default {
  async fetch(request, env) {
    try { return await route(request, env); }
    catch (e) { console.log("Unhandled error", request.method, new URL(request.url).pathname, String(e)); return new Response("Something went wrong, please try again.", { status: 500 }); }
  },
};

async function route(request, env) {
  const url = new URL(request.url);
  if (url.pathname === "/api/paddle" && request.method === "POST") return webhook(request, env);
  if (url.pathname === "/api/subscribe" && request.method === "POST") return subscribe(request, env);
  if (url.pathname === "/download") return download(url, env);
  if (url.pathname.startsWith("/assets/videos/")) return video(request, env, url);
  return env.ASSETS.fetch(request);
}

// Prijava na newsletter: sprema email u Brevo listu (BREVO_LIST_ID).
async function subscribe(request, env) {
  const json = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
  let email = "";
  try { email = String((await request.json()).email || "").trim().toLowerCase(); } catch (e) {}
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || email.length > 254) return json({ ok: false, error: "invalid_email" }, 400);
  const r = await fetch("https://api.brevo.com/v3/contacts", {
    method: "POST",
    headers: { "api-key": env.BREVO_API_KEY, "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ email, listIds: [Number(env.BREVO_LIST_ID)], updateEnabled: true }),
  });
  if (r.ok) return json({ ok: true });
  console.log("Brevo subscribe failed", r.status, await r.text());
  return json({ ok: false, error: "brevo_error" }, 502);
}

// Video: prvo iz repozitorija, a ako ga tamo nema, iz R2 spremnika (s podrškom za premotavanje).
async function video(request, env, url) {
  const asset = await env.ASSETS.fetch(request);
  if (asset.status !== 404) return asset;
  const name = url.pathname.split("/").pop();
  if (name !== "video-01.mp4") return asset;
  const head = await env.BOOKS.head(name);
  if (!head) return asset;
  const headers = { "content-type": "video/mp4", "accept-ranges": "bytes" };
  let start = 0, end = head.size - 1, status = 200;
  const m = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get("range") || "");
  if (m && (m[1] || m[2])) {
    if (m[1]) { start = Number(m[1]); if (m[2]) end = Math.min(Number(m[2]), end); }
    else start = Math.max(head.size - Number(m[2]), 0);
    if (start > end) return new Response(null, { status: 416, headers: { "content-range": `bytes */${head.size}` } });
    status = 206;
    headers["content-range"] = `bytes ${start}-${end}/${head.size}`;
  }
  headers["content-length"] = String(end - start + 1);
  const object = await env.BOOKS.get(name, { range: { offset: start, length: end - start + 1 } });
  return new Response(object.body, { status, headers });
}

// Izgled emaila (tabele + inline stilovi, da radi u Gmailu, Outlooku i Appleu).
const MAIL = { bg: "#0f1118", card: "#0f1118", line: "#2b2e38", gold: "#d6bc8a", text: "#f2efe8", muted: "#a7a69f" };
function bookEmail(links) {
  const font = "font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;";
  const rows = links.map((l) => `
        <tr><td style="padding:22px 32px 0 32px;${font}font-size:17px;font-weight:700;color:${MAIL.text};text-align:left;">${l.title}</td></tr>
        <tr><td style="padding:10px 32px 0 32px;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
            <td align="center" bgcolor="${MAIL.gold}" style="background:${MAIL.gold};border-radius:6px;">
              <a href="${l.url.replaceAll("&", "&amp;")}" target="_blank" style="display:block;padding:15px 20px;${font}font-size:14px;font-weight:700;letter-spacing:.5px;color:#1a1409;text-decoration:none;text-transform:uppercase;">Download the book</a>
            </td></tr></table>
        </td></tr>`).join("");
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="dark light"><title>Your books are ready</title></head>
<body style="margin:0;padding:0;background:${MAIL.bg};" bgcolor="${MAIL.bg}">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">Your books are ready to download.</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${MAIL.bg}" style="background:${MAIL.bg};"><tr><td align="center" style="padding:24px 12px;">
  <table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" bgcolor="${MAIL.card}" style="width:100%;max-width:600px;background:${MAIL.card};border:1px solid ${MAIL.line};border-radius:14px;">
    <tr><td align="center" style="padding:30px 32px 22px 32px;${font}font-size:22px;font-weight:700;letter-spacing:1px;color:${MAIL.gold};">IAN VEYLO</td></tr>
    <tr><td style="padding:0 32px;"><div style="border-top:1px solid ${MAIL.line};font-size:0;line-height:0;">&nbsp;</div></td></tr>
    <tr><td align="center" style="padding:30px 32px 6px 32px;${font}font-size:28px;line-height:34px;color:${MAIL.text};">Your Books Are Ready.</td></tr>
    <tr><td align="center" style="padding:6px 32px 0 32px;${font}font-size:15px;line-height:22px;color:${MAIL.muted};">Thank you for your purchase.<br>Your reading journey begins here.</td></tr>
    <tr><td align="center" style="padding:30px 32px 0 32px;${font}font-size:12px;font-weight:700;letter-spacing:1.5px;color:${MAIL.gold};">YOUR PURCHASE</td></tr>${rows}
    <tr><td align="center" style="padding:26px 32px 0 32px;${font}font-size:13px;line-height:19px;color:${MAIL.muted};">Keep this email safe. You can return to your downloads whenever you need them.</td></tr>
    <tr><td style="padding:26px 32px 0 32px;"><div style="border-top:1px solid ${MAIL.line};font-size:0;line-height:0;">&nbsp;</div></td></tr>
    <tr><td align="center" style="padding:22px 32px 4px 32px;${font}font-size:17px;font-weight:700;letter-spacing:1px;color:${MAIL.gold};">IAN VEYLO</td></tr>
    <tr><td align="center" style="padding:0 32px 28px 32px;${font}font-size:12px;color:${MAIL.muted};">Thank you for being a reader. Questions? Reply to this email or write to support@ianveylo.com.</td></tr>
  </table>
</td></tr></table>
</body></html>`;
}

async function hmac(secret, text) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(text));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function same(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

async function paddle(env, path) {
  const r = await fetch("https://api.paddle.com" + path, { headers: { Authorization: "Bearer " + env.PADDLE_API_KEY } });
  if (!r.ok) throw new Error("Paddle " + r.status);
  return (await r.json()).data;
}

async function webhook(request, env) {
  const body = await request.text();
  const parts = (request.headers.get("Paddle-Signature") || "").split(";").map((p) => p.split("="));
  const ts = (parts.find((p) => p[0] === "ts") || [])[1];
  if (!ts || Math.abs(Date.now() / 1000 - Number(ts)) > 300) return new Response("bad timestamp", { status: 401 });
  const expected = await hmac(env.PADDLE_WEBHOOK_SECRET, ts + ":" + body);
  if (!parts.some((p) => p[0] === "h1" && same(p[1] || "", expected))) return new Response("bad signature", { status: 401 });

  const event = JSON.parse(body);
  if (event.event_type !== "transaction.completed") return new Response("ignored");
  const txn = event.data;
  const marker = "sent/" + txn.id;
  if (await env.BOOKS.head(marker)) return new Response("already sent");

  const books = [...new Set(txn.items.flatMap((i) => PRICES[i.price.id] || []))];
  if (!books.length) return new Response("no books");

  let customer;
  try { customer = await paddle(env, "/customers/" + txn.customer_id); }
  catch (e) { console.log("Paddle customer lookup failed", String(e)); return new Response("customer lookup failed", { status: 502 }); }
  if (!customer || !customer.email) { console.log("No customer email for", txn.id); return new Response("no customer email", { status: 502 }); }
  const links = [];
  for (const b of books) {
    const s = await hmac(env.LINK_SECRET, txn.id + ":" + b);
    links.push({ title: BOOKS[b].title, url: `${env.SITE_URL}/download?t=${encodeURIComponent(txn.id)}&b=${b}&s=${s}` });
  }
  const r = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: { "api-key": env.BREVO_API_KEY, "content-type": "application/json" },
    body: JSON.stringify({
      sender: { name: "Ian Veylo", email: env.SENDER_EMAIL },
      replyTo: { email: "support@ianveylo.com" },
      to: [{ email: customer.email }],
      subject: "Your download from Ian Veylo",
      htmlContent: bookEmail(links),
      textContent: `Thank you for your purchase.\n\n${links.map((l) => `${l.title}: ${l.url}`).join("\n")}\n\nKeep this email to download again.`,
    }),
  });
  // Greška -> Paddle ponavlja obavijest kasnije.
  if (!r.ok) { console.log("Brevo send failed", r.status, await r.text()); return new Response("email failed", { status: 502 }); }
  await env.BOOKS.put(marker, new Date().toISOString());
  return new Response("sent");
}

async function download(url, env) {
  const t = url.searchParams.get("t") || "", b = url.searchParams.get("b") || "", s = url.searchParams.get("s") || "";
  const book = Object.hasOwn(BOOKS, b) ? BOOKS[b] : null;
  if (!book || !same(s, await hmac(env.LINK_SECRET, t + ":" + b))) return new Response("Invalid link", { status: 403 });
  let adjustments;
  try { adjustments = await paddle(env, "/adjustments?transaction_id=" + encodeURIComponent(t)); }
  catch (e) { console.log("Paddle adjustments lookup failed", String(e)); return new Response("Download temporarily unavailable, please try again in a minute.", { status: 503, headers: { "retry-after": "60" } }); }
  if (adjustments.some((a) => (a.action === "refund" || a.action === "chargeback") && a.status === "approved"))
    return new Response("This order was refunded.", { status: 403 });
  const file = await env.BOOKS.get(book.file);
  if (!file) return new Response("File missing, please contact us.", { status: 404 });
  return new Response(file.body, {
    headers: {
      "content-type": "application/pdf",
      "content-disposition": `attachment; filename="${book.file}"`,
      "cache-control": "private, no-store",
    },
  });
}
