// app.js — Multi-step lead wizard (Phase 1)
// Changes included:
// - Auto-advance on radio steps (1,3,5)
// - Continue button on slider steps (2,4) and locations step (6)
// - Back button always available (disabled on step 1)
// - UTM capture + landing_path + referrer
// - Phone normalization: default US +1 when country code not provided, supports international +countrycode
// - Always submits normalized Phone in payload

const TOTAL_STEPS = 7;

const state = {
  // Lead fields
  HomeType: null,
  Bedrooms: 1,
  Bathrooms: 1,
  BuyTimeline: null,
  Budget: 150000,
  PreQualified: null,
  Neighborhood_Brooklyn: "",
  Neighborhood_Queens: "",
  Neighborhood_Manhattan: "",
  FullName: "",
  Phone: "",
  Email: "",

  // UTM + attribution
  utm_source: "",
  utm_medium: "",
  utm_campaign: "",
  utm_term: "",
  utm_content: "",
  landing_path: "",
  referrer: ""
};

const $ = (id) => document.getElementById(id);

let currentStep = 1;

function formatMoney(n) {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0
  }).format(n);
}

function setProgress() {
  const pct = Math.round(((currentStep - 1) / (TOTAL_STEPS - 1)) * 100);
  $("progressBar").style.width = `${pct}%`;
  $("stepLabel").textContent = `Step ${currentStep} of ${TOTAL_STEPS}`;
}

function showStep(step) {
  currentStep = Math.min(Math.max(step, 1), TOTAL_STEPS);

  document.querySelectorAll(".step").forEach((el) => el.classList.remove("active"));
  const active = document.querySelector(`.step[data-step="${currentStep}"]`);
  if (active) active.classList.add("active");

  setProgress();

  // Back button behavior
  if ($("backBtn")) {
    $("backBtn").disabled = currentStep === 1;
  }

  window.scrollTo({ top: 0, behavior: "smooth" });
}

function nextStep() {
  showStep(currentStep + 1);
}
function prevStep() {
  showStep(currentStep - 1);
}

function restoreDraft() {
  const saved = localStorage.getItem("leadDraftV1");
  if (!saved) return;
  try {
    const parsed = JSON.parse(saved);
    Object.assign(state, parsed);
  } catch {
    // ignore
  }
}

function persistDraft() {
  localStorage.setItem("leadDraftV1", JSON.stringify(state));
}

function captureUtm() {
  const params = new URLSearchParams(window.location.search);

  state.utm_source = params.get("utm_source") || state.utm_source || "";
  state.utm_medium = params.get("utm_medium") || state.utm_medium || "";
  state.utm_campaign = params.get("utm_campaign") || state.utm_campaign || "";
  state.utm_term = params.get("utm_term") || state.utm_term || "";
  state.utm_content = params.get("utm_content") || state.utm_content || "";

  state.landing_path = window.location.pathname + window.location.search;
  state.referrer = document.referrer || "";

  persistDraft();
}

// Phone normalization:
// - If starts with "+": keep + and digits only, validate 10–15 digits after +
// - Else: strip to digits; if 10 digits -> assume US +1; if 11 and starts with 1 -> +<digits>
// - Otherwise invalid -> ""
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

function validateContactBasics() {
  if (!state.FullName || state.FullName.trim().length < 2) {
    return "Please enter your full name.";
  }

  if (!state.Email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(state.Email)) {
    return "Please enter a valid email.";
  }

  const normalized = normalizePhone(state.Phone);
  if (!normalized) {
    return "Please enter a valid phone number. US users can enter 10 digits. International users must include +countrycode.";
  }

  return null;
}

function getTurnstileToken() {
  // Turnstile injects a hidden input named "cf-turnstile-response"
  const el = document.querySelector('input[name="cf-turnstile-response"]');
  return el?.value || "";
}

async function postJSON(url, body) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data?.error || `Request failed (${res.status})`;
    throw new Error(msg);
  }
  return data;
}

// Step 1 — HomeType (radio, auto-advance)
function bindStep1() {
  document.querySelectorAll('input[name="HomeType"]').forEach((r) => {
    // Restore selection if present
    if (state.HomeType && r.value === state.HomeType) r.checked = true;

    r.addEventListener("change", () => {
      state.HomeType = r.value;
      persistDraft();
      nextStep();
    });
  });
}

// Step 2 — Bedrooms/Bathrooms sliders + Continue (no auto-advance)
function bindStep2() {
  const bed = $("Bedrooms");
  const bath = $("Bathrooms");
  const bedVal = $("bedroomsValue");
  const bathVal = $("bathroomsValue");

  bed.value = state.Bedrooms ?? 1;
  bath.value = state.Bathrooms ?? 1;
  bedVal.textContent = bed.value;
  bathVal.textContent = bath.value;

  bed.addEventListener("input", () => {
    state.Bedrooms = Number(bed.value);
    bedVal.textContent = bed.value;
    persistDraft();
  });

  bath.addEventListener("input", () => {
    state.Bathrooms = Number(bath.value);
    bathVal.textContent = bath.value;
    persistDraft();
  });

  $("step2Next").addEventListener("click", () => nextStep());
}

// Step 3 — BuyTimeline (radio, auto-advance)
function bindStep3() {
  document.querySelectorAll('input[name="BuyTimeline"]').forEach((r) => {
    if (state.BuyTimeline && r.value === state.BuyTimeline) r.checked = true;

    r.addEventListener("change", () => {
      state.BuyTimeline = r.value;
      persistDraft();
      nextStep();
    });
  });
}

// Step 4 — Budget slider + Continue (no auto-advance)
function bindStep4() {
  const budget = $("Budget");
  const budgetVal = $("budgetValue");

  budget.value = state.Budget ?? 150000;
  budgetVal.textContent = formatMoney(Number(budget.value));

  budget.addEventListener("input", () => {
    state.Budget = Number(budget.value);
    budgetVal.textContent = formatMoney(state.Budget);
    persistDraft();
  });

  $("step4Next").addEventListener("click", () => nextStep());
}

// Step 5 — PreQualified (radio, auto-advance)
function bindStep5() {
  document.querySelectorAll('input[name="PreQualified"]').forEach((r) => {
    if (state.PreQualified && r.value === state.PreQualified) r.checked = true;

    r.addEventListener("change", () => {
      state.PreQualified = r.value;
      persistDraft();
      nextStep();
    });
  });
}

// Step 6 — Locations (optional text) + Continue
function bindStep6() {
  $("Neighborhood_Brooklyn").value = state.Neighborhood_Brooklyn || "";
  $("Neighborhood_Queens").value = state.Neighborhood_Queens || "";
  $("Neighborhood_Manhattan").value = state.Neighborhood_Manhattan || "";

  $("Neighborhood_Brooklyn").addEventListener("input", (e) => {
    state.Neighborhood_Brooklyn = e.target.value;
    persistDraft();
  });
  $("Neighborhood_Queens").addEventListener("input", (e) => {
    state.Neighborhood_Queens = e.target.value;
    persistDraft();
  });
  $("Neighborhood_Manhattan").addEventListener("input", (e) => {
    state.Neighborhood_Manhattan = e.target.value;
    persistDraft();
  });

  $("locationsNext").addEventListener("click", () => nextStep());
}

// Step 7 — Contact + Turnstile + Send Code + Verify/Submit
function bindStep7() {
  $("FullName").value = state.FullName || "";
  $("Phone").value = state.Phone || "";
  $("Email").value = state.Email || "";

  $("FullName").addEventListener("input", (e) => {
    state.FullName = e.target.value;
    persistDraft();
  });
  $("Phone").addEventListener("input", (e) => {
    state.Phone = e.target.value;
    persistDraft();
  });
  $("Email").addEventListener("input", (e) => {
    state.Email = e.target.value;
    persistDraft();
  });

  $("sendCodeBtn").addEventListener("click", async () => {
    $("sendStatus").textContent = "";
    $("verifyStatus").textContent = "";

    const err = validateContactBasics();
    if (err) {
      $("sendStatus").textContent = err;
      return;
    }

    const token = getTurnstileToken();
    if (!token) {
      $("sendStatus").textContent = "Please complete the Turnstile check.";
      return;
    }

    const normalizedPhone = normalizePhone(state.Phone);

    try {
      $("sendCodeBtn").disabled = true;
      $("sendStatus").textContent = "Sending code...";

      await postJSON("/api/send-code", {
        phone: normalizedPhone,
        turnstileToken: token
      });

      $("sendStatus").textContent = "Code sent. Check your phone.";
      $("codeBlock").classList.remove("hidden");
      $("Code").focus();
    } catch (e) {
      $("sendStatus").textContent = e.message || "Could not send code.";
      $("sendCodeBtn").disabled = false;
    }
  });

  $("verifyBtn").addEventListener("click", async () => {
    $("verifyStatus").textContent = "";
    const code = ($("Code").value || "").trim();
    if (!/^\d{6}$/.test(code)) {
      $("verifyStatus").textContent = "Enter the 6-digit code.";
      return;
    }

    const token = getTurnstileToken();
    if (!token) {
      $("verifyStatus").textContent = "Please complete the Turnstile check.";
      return;
    }

    try {
      $("verifyBtn").disabled = true;
      $("verifyStatus").textContent = "Verifying & submitting...";

      const payload = {
        ...state,
        // Keep lead field names exactly as requested
        HomeType: state.HomeType,
        Bedrooms: state.Bedrooms,
        Bathrooms: state.Bathrooms,
        Budget: state.Budget
      };

      // Always store normalized E.164 (US defaults to +1)
      payload.Phone = normalizePhone(state.Phone);

      await postJSON("/api/verify-submit", {
        code,
        turnstileToken: token,
        lead: payload
      });

      localStorage.removeItem("leadDraftV1");

      $("verifyStatus").textContent = "Success! We’ll reach out shortly.";
      $("verifyBtn").disabled = true;
      $("sendCodeBtn").disabled = true;
    } catch (e) {
      $("verifyStatus").textContent = e.message || "Verification failed.";
      $("verifyBtn").disabled = false;
    }
  });
}

function bindNav() {
  $("backBtn").addEventListener("click", () => prevStep());
  $("restartBtn").addEventListener("click", () => {
    localStorage.removeItem("leadDraftV1");
    window.location.reload();
  });
}

function init() {
  restoreDraft();
  captureUtm();

  bindStep1();
  bindStep2();
  bindStep3();
  bindStep4();
  bindStep5();
  bindStep6();
  bindStep7();
  bindNav();

  // Start at step 1
  showStep(1);
}

init();
