// functions/api/verify-submit.js
// Verifies SMS code (set by /api/send-code) and, if valid, forwards the lead to Zapier.
//
// Key behavior:
// - Validates Turnstile server-side
// - Validates verification cookie signature + expiry
// - Normalizes phone to E.164 (US default +1 if no country code provided)
// - Ensures lead.Phone matches the phone that requested the code
// - Verifies the 6-digit code by comparing hashes
// - Canonicalizes lead.Phone before sending to Zapier

export async function onRequestPost(context) {
  const { request, env } = context;

  const body = await request.json().catch(() => null);
  const code = body?.code?.toString()?.trim();
  const turnstileToken = body?.turnstileToken?.toString();
  const lead = body?.lead;

  if (!/^\d{6}$/.test(code || "")) return json({ error: "Invalid code format." }, 400);
  if (!turnstileToken) return json({ error: "Turnstile token missing." }, 400);
  if (!lead || typeof lead !== "object") return json({ error: "Lead payload missing." }, 400);

  // 1) Verify Turnstile
  const tsOk = await verifyTurnstile(env.TURNSTILE_SECRET, turnstileToken, request);
  if (!tsOk) return json({ error: "Bot check failed. Please retry." }, 400);

  // 2) Read the signed verification cookie set by /api/send-code
  const cookies = request.headers.get("cookie") || "";
  const v = getCookie(cookies, "vcode");
  if (!v) return json({ error: "No verification session found. Please resend code." }, 400);

  const parsed = await verifyCookie(v, env.COOKIE_SIGNING_SECRET);
  if (!parsed) return json({ error: "Verification session invalid. Please resend code." }, 400);
  if (Date.now() > parsed.exp) return json({ error: "Code expired. Please resend code." }, 400);

  // 3) Normalize and validate the lead phone (never trust the client formatting)
  //    normalizePhone() supports:
  //    - International users: must include +countrycode (e.g., +447911123456)
  //    - US users: may enter 10 digits; default assumed +1
  //    - US users: may enter 11 digits starting with 1
  const phone = normalizePhone(lead?.Phone);
  if (!phone) {
    return json(
      { error: "Invalid phone number. US: 10 digits ok. International: include +countrycode (E.164)." },
      400
    );
  }

  // 4) Ensure the phone matches the phone that requested the SMS code
  //    (parsed.phone was stored in the signed cookie by /api/send-code)
  if (phone !== parsed.phone) {
    return json({ error: "Phone mismatch. Please resend code." }, 400);
  }

  // 5) Verify the code by comparing hashes
  const codeHash = await sha256(`${env.CODE_SIGNING_SALT}:${code}`);
  if (codeHash !== parsed.codeHash) return json({ error: "Incorrect code. Try again." }, 400);

  // 6) Canonicalize the outgoing lead payload BEFORE sending to Zapier
  //    This guarantees your CRM always receives normalized E.164 in lead.Phone.
  lead.Phone = phone;

  // Optional: stamp verification metadata for downstream systems
  lead.PhoneVerified = true;
  lead.PhoneVerifiedAt = new Date().toISOString();

  // 7) Verified: now submit the final lead to Zapier intake hook
  await fetch(env.ZAPIER_LEAD_HOOK_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ lead })
  });

  // 8) Clear cookie after successful submit
  return new Response(JSON.stringify({ ok: true }), {
    status: 200,
    headers: {
      "content-type": "application/json",
      "set-cookie": "vcode=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0"
    }
  });
}

/** Utilities **/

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

function getCookie(cookieHeader, name) {
  const m = cookieHeader.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
  return m ? decodeURIComponent(m[1]) : null;
}

// Phone normalization:
// - If starts with "+": keep + and digits only, validate 10–15 digits after +
// - Else: strip to digits; if 10 digits -> assume US +1; if 11 and starts with 1 -> +<digits>
// - Otherwise invalid -> ""
function normalizePhone(phoneRaw) {
  if (!phoneRaw) return "";

  const raw = phoneRaw.toString().trim();

  if (raw.startsWith("+")) {
    const digits = raw.slice(1).replace(/[^\d]/g, "");
    const normalized = "+" + digits;
    if (/^\+\d{10,15}$/.test(normalized)) return normalized;
    return "";
  }

  const digitsOnly = raw.replace(/[^\d]/g, "");

  if (digitsOnly.length === 10) return "+1" + digitsOnly;
  if (digitsOnly.length === 11 && digitsOnly.startsWith("1")) return "+" + digitsOnly;

  return "";
}

async function sha256(text) {
  const enc = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest("SHA-256", enc);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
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

async function verifyCookie(cookieValue, secret) {
  const parts = cookieValue.split(".");
  if (parts.length !== 2) return null;
  const [payloadB64, sig] = parts;

  const expected = await hmacSha256(secret, payloadB64);
  if (sig !== expected) return null;

  try {
    const jsonStr = atob(payloadB64);
    return JSON.parse(jsonStr);
  } catch {
    return null;
  }
}
