export async function onRequestPost(context) {
  const { request, env } = context;

  const body = await request.json().catch(() => null);
  const phone = normalizePhone(body?.phone);
  if (!phone) {
    return json({ error: "Invalid phone number format." }, 400);
  }
  const turnstileToken = body?.turnstileToken?.toString();

  if (!phone) return json({ error: "Phone is required." }, 400);
  if (!turnstileToken) return json({ error: "Turnstile token missing." }, 400);

  // 1) Verify Turnstile (server-side validation is mandatory)
  const tsOk = await verifyTurnstile(env.TURNSTILE_SECRET, turnstileToken, request);
  if (!tsOk) return json({ error: "Bot check failed. Please retry." }, 400);

  // 2) Generate 6-digit code
  const code = String(Math.floor(100000 + Math.random() * 900000));

  // 3) Create signed cookie containing hash(code), phone, expiry
  const exp = Date.now() + 10 * 60 * 1000; // 10 min
  const codeHash = await sha256(`${env.CODE_SIGNING_SALT}:${code}`);
  const payload = { phone, codeHash, exp };

  const cookie = await signCookie(payload, env.COOKIE_SIGNING_SECRET);

  // 4) Call Zapier hook to send SMS (Zapier -> Twilio)
  // Zapier will not return a synchronous "result" we can use; it triggers the Zap. :contentReference[oaicite:6]{index=6}
  await fetch(env.ZAPIER_SMS_HOOK_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ phone, code })
  }).catch(() => null);

  return new Response(JSON.stringify({ ok: true }), {
    status: 200,
    headers: {
      "content-type": "application/json",
      // HttpOnly so JS can’t read it; Secure so HTTPS only
      "set-cookie": `vcode=${cookie}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=600`
    }
  });
}

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "content-type": "application/json" }
  });
}

async function verifyTurnstile(secret, token, request) {
  const ip = request.headers.get("CF-Connecting-IP") || "";
  const form = new FormData();
  form.append("secret", secret);
  form.append("response", token);
  if (ip) form.append("remoteip", ip);

  const resp = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
    method: "POST",
    body: form
  });
  const data = await resp.json().catch(() => null);
  return Boolean(data?.success);
}

async function sha256(text) {
  const enc = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest("SHA-256", enc);
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, "0")).join("");
}

async function hmacSha256(secret, text) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(text));
  return btoa(String.fromCharCode(...new Uint8Array(sig)));
}

async function signCookie(payloadObj, secret) {
  const payload = btoa(JSON.stringify(payloadObj));
  const sig = await hmacSha256(secret, payload);
  return `${payload}.${sig}`;
}

function normalizePhone(phoneRaw) {
  if (!phoneRaw) return "";

  let raw = phoneRaw.toString().trim();

  if (raw.startsWith("+")) {
    const digits = raw.slice(1).replace(/[^\d]/g, "");
    const normalized = "+" + digits;
    if (/^\+\d{10,15}$/.test(normalized)) return normalized;
    return "";
  }

  const digitsOnly = raw.replace(/[^\d]/g, "");

  if (digitsOnly.length === 10) {
    return "+1" + digitsOnly;
  }

  if (digitsOnly.length === 11 && digitsOnly.startsWith("1")) {
    return "+" + digitsOnly;
  }

  return "";
}

