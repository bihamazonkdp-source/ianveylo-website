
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
    const url = new URL(request.url);
    if (url.pathname === "/api/paddle" && request.method === "POST") return webhook(request, env);
    if (url.pathname === "/api/subscribe" && request.method === "POST") return subscribe(request, env);
    if (url.pathname === "/download") return download(url, env);
    if (url.pathname.startsWith("/assets/videos/")) return video(request, env, url);
    return env.ASSETS.fetch(request);
  },
};

// Prijava na newsletter: sprema email u Brevo listu (BREVO_LIST_ID).
async function subscribe(request, env) {
  const json = (obj, status = 200) => new Response(JSON.stringify(obj), {
    status,
    headers: {
      "content-type": "application/json",
      "cache-control": "no-store"
    }
  });

  let email = "";
  try {
    email = String((await request.json()).email || "").trim().toLowerCase();
  } catch (e) {}

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || email.length > 254)
    return json({ ok: false, error: "invalid_email" }, 400);

  const r = await fetch("https://api.brevo.com/v3/contacts", {
    method: "POST",
    headers: {
      "api-key": env.BREVO_API_KEY,
      "content-type": "application/json",
      accept: "application/json"
    },
    body: JSON.stringify({
      email,
      listIds: [Number(env.BREVO_LIST_ID)],
      updateEnabled: true
    }),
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

  const headers = {
    "content-type": "video/mp4",
    "accept-ranges": "bytes"
  };

  let start = 0, end = head.size - 1, status = 200;

  const m = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get("range") || "");

  if (m && (m[1] || m[2])) {
    if (m[1]) {
      start = Number(m[1]);
      if (m[2]) end = Math.min(Number(m[2]), end);
    } else {
      start = Math.max(head.size - Number(m[2]), 0);
    }

    if (start > end)
      return new Response(null, {
        status: 416,
        headers: { "content-range": `bytes */${head.size}` }
      });

    status = 206;
    headers["content-range"] = `bytes ${start}-${end}/${head.size}`;
  }

  headers["content-length"] = String(end - start + 1);

  const object = await env.BOOKS.get(name, {
    range: { offset: start, length: end - start + 1 }
  });

  return new Response(object.body, { status, headers });
}

async function hmac(secret, text) {
  const enc = new TextEncoder();

  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );

  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(text));

  return [...new Uint8Array(sig)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function same(a, b) {
  if (a.length !== b.length) return false;

  let d = 0;

  for (let i = 0; i < a.length; i++)
    d |= a.charCodeAt(i) ^ b.charCodeAt(i);

  return d === 0;
}

async function paddle(env, path) {
  const r = await fetch("https://api.paddle.com" + path, {
    headers: {
      Authorization: "Bearer " + env.PADDLE_API_KEY
    }
  });

  if (!r.ok) throw new Error("Paddle " + r.status);

  return (await r.json()).data;
}

async function webhook(request, env) {
  const body = await request.text();

  const parts = (request.headers.get("Paddle-Signature") || "")
    .split(";")
    .map((p) => p.split("="));

  const ts = (parts.find((p) => p[0] === "ts") || [])[1];

  if (!ts || Math.abs(Date.now() / 1000 - Number(ts)) > 300)
    return new Response("bad timestamp", { status: 401 });

  const expected = await hmac(env.PADDLE_WEBHOOK_SECRET, ts + ":" + body);

  if (!parts.some((p) => p[0] === "h1" && same(p[1] || "", expected)))
    return new Response("bad signature", { status: 401 });

  const event = JSON.parse(body);

  if (event.event_type !== "transaction.completed")
    return new Response("ignored");

  const txn = event.data;
  const marker = "sent/" + txn.id;

  if (await env.BOOKS.head(marker))
    return new Response("already sent");

  const books = [...new Set(
    txn.items.flatMap((i) => PRICES[i.price.id] || [])
  )];

  if (!books.length)
    return new Response("no books");

  const customer = await paddle(env, "/customers/" + txn.customer_id);

  // Kreiranje download dugmadi za kupljene knjige.
  const links = [];

  for (const b of books) {
    const s = await hmac(env.LINK_SECRET, txn.id + ":" + b);

    links.push(`
      <tr>
        <td style="padding: 0 0 28px 0;">

          <div style="
            font-family: Arial, sans-serif;
            font-size: 17px;
            font-weight: bold;
            color: #f5f0e7;
            text-align: center;
            padding-bottom: 14px;
            letter-spacing: 0.3px;
          ">
            ${BOOKS[b].title}
          </div>

          <a
            href="${env.SITE_URL}/download?t=${txn.id}&b=${b}&s=${s}"
            style="
              display: block;
              background-color: #d6bd8a;
              color: #10131b;
              text-align: center;
              padding: 16px 20px;
              text-decoration: none;
              font-family: Arial, sans-serif;
              font-size: 12px;
              font-weight: bold;
              letter-spacing: 2px;
              border-radius: 4px;
            "
          >
            DOWNLOAD THE BOOK
          </a>

        </td>
      </tr>
    `);
  }

  const htmlContent = `
  <div style="
    background-color: #f3f1ed;
    padding: 35px 12px;
  ">

    <table
      width="100%"
      cellpadding="0"
      cellspacing="0"
      border="0"
      style="
        max-width: 600px;
        margin: 0 auto;
        background-color: #10131b;
        font-family: Arial, sans-serif;
        color: #f5f0e7;
      "
    >

      <!-- BRAND HEADER -->
      <tr>
        <td
          align="center"
          style="padding: 45px 25px 30px;"
        >
          <div style="
            font-size: 25px;
            font-weight: normal;
            letter-spacing: 6px;
            color: #d6bd8a;
          ">
            IAN VEYLO
          </div>
        </td>
      </tr>

      <!-- MAIN TITLE -->
      <tr>
        <td
          style="
            padding: 25px 30px 20px;
            text-align: center;
          "
        >
          <div style="
            font-size: 30px;
            line-height: 1.3;
            font-weight: normal;
            color: #f5f0e7;
          ">
            Your Books Are Ready.
          </div>

          <p style="
            font-size: 14px;
            line-height: 1.8;
            color: #c5c1b9;
            margin-top: 16px;
          ">
            Thank you for your purchase.<br>
            Your reading journey begins here.
          </p>
        </td>
      </tr>

      <!-- BOOK DOWNLOAD SECTION -->
      <tr>
        <td style="padding: 30px 35px 20px;">

          <div style="
            font-size: 11px;
            letter-spacing: 2px;
            color: #d6bd8a;
            margin-bottom: 28px;
            text-align: center;
          ">
            YOUR PURCHASE
          </div>

          <table
            width="100%"
            cellpadding="0"
            cellspacing="0"
            border="0"
          >
            ${links.join("")}
          </table>

        </td>
      </tr>

      <!-- FOOTER MESSAGE -->
      <tr>
        <td
          align="center"
          style="padding: 5px 35px 35px;"
        >
          <p style="
            font-size: 13px;
            line-height: 1.8;
            color: #c5c1b9;
            text-align: center;
          ">
            Keep this email safe. You can return to your
            downloads whenever you need them.
          </p>
        </td>
      </tr>

      <!-- BRAND FOOTER -->
      <tr>
        <td
          align="center"
          style="
            padding: 28px 20px;
            border-top: 1px solid #393939;
          "
        >
          <div style="
            color: #d6bd8a;
            letter-spacing: 5px;
            font-size: 14px;
          ">
            IAN VEYLO
          </div>

          <p style="
            font-size: 11px;
            color: #888888;
            margin-top: 12px;
          ">
            Thank you for being a reader.
          </p>
        </td>
      </tr>

    </table>
  </div>
  `;

  const r = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: {
      "api-key": env.BREVO_API_KEY,
      "content-type": "application/json"
    },
    body: JSON.stringify({
      sender: {
        name: "Ian Veylo",
        email: env.SENDER_EMAIL
      },
      replyTo: {
        email: "support@ianveylo.com"
      },
      to: [{ email: customer.email }],
      subject: "Your Books Are Ready | Ian Veylo",
      htmlContent,
    }),
  });

  // Greška -> Paddle ponavlja obavijest kasnije.
  if (!r.ok) {
    console.log("Brevo email failed", r.status, await r.text());
    return new Response("email failed", { status: 502 });
  }

  await env.BOOKS.put(marker, new Date().toISOString());

  return new Response("sent");
}

async function download(url, env) {
  const t = url.searchParams.get("t") || "";
  const b = url.searchParams.get("b") || "";
  const s = url.searchParams.get("s") || "";

  const book = Object.hasOwn(BOOKS, b) ? BOOKS[b] : null;

  if (!book || !same(s, await hmac(env.LINK_SECRET, t + ":" + b)))
    return new Response("Invalid link", { status: 403 });

  const adjustments = await paddle(
    env,
    "/adjustments?transaction_id=" + encodeURIComponent(t)
  );

  if (adjustments.some(
    (a) =>
      (a.action === "refund" || a.action === "chargeback") &&
      a.status === "approved"
  ))
    return new Response("This order was refunded.", { status: 403 });

  const file = await env.BOOKS.get(book.file);

  if (!file)
    return new Response("File missing, please contact us.", { status: 404 });

  return new Response(file.body, {
    headers: {
      "content-type": "application/pdf",
      "content-disposition": `attachment; filename="${book.file}"`,
      "cache-control": "private, no-store",
    },
  });
}
