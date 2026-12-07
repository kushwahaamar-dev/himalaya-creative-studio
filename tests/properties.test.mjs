import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { test } from "node:test";

const require = createRequire(import.meta.url);
const app = require("../app.js");

const ROOT = path.resolve(import.meta.dirname, "..");
const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
const css = fs.readFileSync(path.join(ROOT, "styles.css"), "utf8");
const appJs = fs.readFileSync(path.join(ROOT, "app.js"), "utf8");
const deployJs = fs.readFileSync(path.join(ROOT, "scripts", "verify-deployments.mjs"), "utf8");

// Deterministic Mulberry32 PRNG for reproducible property-based fuzzing
function createRng(seed = 0x517cc1b7) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randInt(rng, min, max) {
  return min + Math.floor(rng() * (max - min + 1));
}

function randString(rng, alphabet, minLen, maxLen) {
  const len = randInt(rng, minLen, maxLen);
  let out = "";
  for (let i = 0; i < len; i++) out += alphabet[Math.floor(rng() * alphabet.length)];
  return out;
}

const VALID_SERVICES = [...app.SERVICE_TITLES];
const FUZZ_ALPHA = "abcXYZ01239 .-_,@:/&<>\"'\r\n\t\x00\x07\x1b\x7f£—é";
const CLEAN_ALPHA = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 ";

// ---------------------------------------------------------------------------
// 1. Regression invariants for commit 0d8b8ea
//    "fix(responsive): eliminate 320px/1024px header clipping, add
//     scroll-margin-top, touch targets, and modal scroll lock"
// ---------------------------------------------------------------------------

test("commit 0d8b8ea: responsive CSS preserves scroll-margin-top, 44px touch targets, 16px mobile inputs, and 320px header rules", () => {
  assert.match(css, /section\[id\]\s*\{[^}]*scroll-margin-top:\s*96px/s);
  assert.match(css, /\.btn\s*\{[^}]*min-height:\s*44px/s);
  assert.match(css, /@media\s*\(max-width:\s*760px\)[\s\S]*font-size:\s*16px/);
  assert.match(css, /@media\s*\(max-width:\s*400px\)[\s\S]*\.dock__brand[\s\S]*\.dock__cta/);
  assert.match(css, /body\s*\{[^}]*overflow-x:\s*clip/s);
});

test("commit 0d8b8ea: randomized overlay & scroll-lock state machine maintains lock invariant across 2,000 transitions", () => {
  const rng = createRng(0x0d8b8ea);
  let uiMobile = false;
  let uiModal = false;
  let scrollLocked = false;

  const ctrl = app.createOverlayController({
    setMobileUI(open) { uiMobile = open; },
    setModalUI(open) { uiModal = open; },
    setScrollLocked(locked) { scrollLocked = locked; }
  });

  const actions = ["toggleMobile", "closeMobile", "openModal", "closeModal", "escape"];
  for (let step = 0; step < 2000; step++) {
    const act = actions[Math.floor(rng() * actions.length)];
    if (act === "toggleMobile") ctrl.setMobile(!ctrl.state.mobileOpen);
    else if (act === "closeMobile") ctrl.setMobile(false);
    else if (act === "openModal") ctrl.openModal();
    else if (act === "closeModal") ctrl.closeModal();
    else if (act === "escape") ctrl.closeAll();

    // Core scroll-lock invariant: locked iff any overlay is open
    assert.equal(scrollLocked, ctrl.state.mobileOpen || ctrl.state.modalOpen, `step ${step} (${act})`);
    // Mutual exclusion: mobile drawer and service modal never simultaneously open
    assert.ok(!(ctrl.state.mobileOpen && ctrl.state.modalOpen), `step ${step}: both overlays open`);
    // UI state mirrors controller state
    assert.equal(uiMobile, ctrl.state.mobileOpen);
    assert.equal(uiModal, ctrl.state.modalOpen);
    // Escape always leaves everything closed and scroll unlocked
    if (act === "escape") {
      assert.equal(ctrl.state.mobileOpen, false);
      assert.equal(ctrl.state.modalOpen, false);
      assert.equal(scrollLocked, false);
    }
  }
});

// ---------------------------------------------------------------------------
// 2. Regression invariants for commit 5ad34e1
//    "fix(site): resolve interrogate accessibility findings and add deployment verifier"
// ---------------------------------------------------------------------------

test("commit 5ad34e1: accessibility & security attributes on index.html and styles.css", () => {
  assert.match(css, /:focus-visible\s*\{[^}]*outline:/s);
  assert.match(html, /id="service-modal"[^>]*role="dialog"[^>]*aria-modal="true"[^>]*aria-labelledby="modal-title"/);
  assert.match(html, /id="menu-toggle"[^>]*aria-expanded="false"[^>]*aria-controls="mobile-drawer"/);
  assert.match(html, /id="form-confirmation"[^>]*aria-live="polite"/);

  // Every target="_blank" link must include rel="noopener noreferrer"
  const blankLinks = [...html.matchAll(/<a\b[^>]*target="_blank"[^>]*>/g)];
  assert.ok(blankLinks.length > 0);
  for (const [tag] of blankLinks) {
    assert.match(tag, /rel="noopener noreferrer"/, `missing noopener noreferrer on: ${tag}`);
  }

  // Every required form error element has role="alert"
  for (const errId of ["err-name", "err-email", "err-message"]) {
    assert.match(html, new RegExp(`id="${errId}"[^>]*role="alert"`));
  }

  // No innerHTML usage in app.js (prevents XSS sink)
  assert.equal(/\binnerHTML\b/.test(appJs), false, "app.js must not use innerHTML");
});

test("commit 5ad34e1: cross-reference completeness across index.html, app.js, and scripts/verify-deployments.mjs", () => {
  const htmlIds = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));

  // Every getElementById / $("...") in app.js must exist in index.html
  const appIds = [...appJs.matchAll(/\$\("([^"]+)"\)/g)].map((m) => m[1]);
  assert.ok(appIds.length >= 15);
  for (const id of appIds) {
    assert.ok(htmlIds.has(id), `app.js references missing HTML id #${id}`);
  }

  // Every literal getElementById in scripts/verify-deployments.mjs must exist in index.html
  const deployIds = [...deployJs.matchAll(/getElementById\(['"]([a-zA-Z0-9_-]+)['"]\)/g)].map((m) => m[1]);
  assert.ok(deployIds.length >= 10);
  for (const id of deployIds) {
    assert.ok(htmlIds.has(id), `verify-deployments.mjs references missing HTML id #${id}`);
  }

  // Every data-service-key in index.html exists in SERVICES and matches a <select> option
  const keys = [...html.matchAll(/data-service-key="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(keys.length, Object.keys(app.SERVICES).length);
  for (const key of keys) {
    assert.ok(Object.hasOwn(app.SERVICES, key), `unknown data-service-key="${key}"`);
    const title = app.SERVICES[key].title;
    assert.ok(html.includes(`value="${title}"`), `missing <option value="${title}"> in #client-service`);
  }
});

// ---------------------------------------------------------------------------
// 3. Property-based tests for sanitization, validation, dispatch URLs, rate limit
// ---------------------------------------------------------------------------

test("property: sanitizeSingleLine strips all C0/DEL control chars, collapses whitespace, and respects maxLen (500 cases)", () => {
  const rng = createRng(1001);
  for (let i = 0; i < 500; i++) {
    const maxLen = randInt(rng, 1, 150);
    const raw = randString(rng, FUZZ_ALPHA, 0, 250);
    const out = app.sanitizeSingleLine(raw, maxLen);
    assert.ok(out.length <= maxLen, `length ${out.length} > ${maxLen}`);
    assert.equal(/[\u0000-\u001f\u007f]/.test(out), false, `control char leaked: ${JSON.stringify(out)}`);
    assert.equal(/\s{2,}/.test(out), false, `double whitespace leaked: ${JSON.stringify(out)}`);
    assert.equal(out, out.trim(), `untrimmed result: ${JSON.stringify(out)}`);
  }
});

test("property: sanitizeMultiline strips C0/DEL except LF, normalizes CR/CRLF, and respects maxLen (500 cases)", () => {
  const rng = createRng(1002);
  for (let i = 0; i < 500; i++) {
    const maxLen = randInt(rng, 1, 400);
    const raw = randString(rng, FUZZ_ALPHA, 0, 600);
    const out = app.sanitizeMultiline(raw, maxLen);
    assert.ok(out.length <= maxLen);
    assert.equal(/[\u0000-\u0009\u000b-\u001f\u007f]/.test(out), false, `unsafe control char leaked: ${JSON.stringify(out)}`);
    assert.equal(out.includes("\r"), false, "CR leaked");
    assert.equal(out, out.trim());
  }
});

test("property: isValidEmail accepts well-formed addresses and rejects malformed/oversized inputs (600 cases)", () => {
  const rng = createRng(1003);
  const labelAlpha = "abcdefghijklmnopqrstuvwxyz0123456789";

  for (let i = 0; i < 300; i++) {
    const local = randString(rng, labelAlpha, 1, 12) + (rng() > 0.5 ? "." + randString(rng, labelAlpha, 1, 8) : "");
    const dom = randString(rng, labelAlpha, 1, 10) + "." + randString(rng, labelAlpha, 2, 5);
    assert.equal(app.isValidEmail(`${local}@${dom}`), true, `rejected valid: ${local}@${dom}`);
  }

  const invalidCases = [
    "", "plain", "a@b", "@example.com", "a@.com", "a@b.", ".a@b.com", "a.@b.com",
    "a..b@c.com", "a@b..com", "a b@c.com", "a@b@c.com", "a\n@b.com",
    `${"a".repeat(245)}@example.com` // > 254 chars
  ];
  for (const bad of invalidCases) {
    assert.equal(app.isValidEmail(bad), false, `accepted invalid email: ${JSON.stringify(bad)}`);
  }
});

test("property: validateInquiry & buildInquiryDispatch prevent header injection and enforce URL bounds (500 cases)", () => {
  const rng = createRng(1004);
  for (let i = 0; i < 500; i++) {
    const raw = {
      name: randString(rng, FUZZ_ALPHA, 0, 180),
      company: randString(rng, FUZZ_ALPHA, 0, 200),
      email: rng() > 0.25
        ? `${randString(rng, "abcdef123", 2, 10)}@${randString(rng, "xyzcorp", 2, 10)}.co.uk`
        : randString(rng, FUZZ_ALPHA, 0, 40),
      phone: randString(rng, FUZZ_ALPHA, 0, 60),
      service: rng() > 0.15 ? VALID_SERVICES[Math.floor(rng() * VALID_SERVICES.length)] : "Injected\nService",
      message: randString(rng, FUZZ_ALPHA, 0, 2000)
    };

    const res = app.validateInquiry(raw);
    if (!res.ok) {
      // No silent rejection: at least one error message must be non-empty
      const hasErr = Boolean(res.errors.name || res.errors.email || res.errors.message || res.errors.service);
      assert.equal(hasErr, true, "validation failed without any error message");
      continue;
    }

    // Validated invariants
    assert.ok(res.data.name.length >= app.LIMITS.nameMin && res.data.name.length <= app.LIMITS.nameMax);
    assert.ok(res.data.message.length >= app.LIMITS.messageMin && res.data.message.length <= app.LIMITS.messageMax);
    assert.ok(app.SERVICE_TITLES.has(res.data.service));

    const dispatch = app.buildInquiryDispatch(res.data);

    // Header-injection check: first 6 lines must be exact fixed keys with zero injected lines
    const lines = dispatch.briefText.split("\n");
    assert.equal(lines[0], "Inquiry — Himalaya Creative Studio Ltd");
    assert.ok(lines[1].startsWith("Name: "));
    assert.ok(lines[2].startsWith("Company: "));
    assert.ok(lines[3].startsWith("Email: "));
    assert.ok(lines[4].startsWith("Phone: "));
    assert.ok(lines[5].startsWith("Service: "));
    assert.equal(lines[6], "");

    // URL prefix, length bounds, and intact percent-encoding (no trailing % or %X)
    assert.ok(dispatch.mailtoHref.startsWith(`mailto:${app.STUDIO_EMAIL}?subject=`));
    assert.ok(dispatch.waHref.startsWith(`https://wa.me/${app.STUDIO_WHATSAPP}?text=`));
    assert.ok(dispatch.mailtoHref.length <= app.LIMITS.mailtoMaxUrl, `mailto len ${dispatch.mailtoHref.length}`);
    assert.ok(dispatch.waHref.length <= app.LIMITS.waMaxUrl, `wa len ${dispatch.waHref.length}`);
    assert.equal(/%[0-9A-Fa-f]?$/.test(dispatch.mailtoHref), false, `truncated percent escape in mailto`);
    assert.equal(/%[0-9A-Fa-f]?$/.test(dispatch.waHref), false, `truncated percent escape in wa`);
  }
});

test("property: createRateLimiter enforces cooldown window monotonically (500 sequences)", () => {
  const rng = createRng(1005);
  const cooldown = app.LIMITS.submitCooldownMs;
  const limiter = app.createRateLimiter(cooldown);

  let now = 10_000;
  let lastAccepted = -Infinity;
  for (let i = 0; i < 500; i++) {
    now += randInt(rng, 0, cooldown * 2);
    const expected = (now - lastAccepted) >= cooldown;
    const actual = limiter.allow(now);
    assert.equal(actual, expected, `at t=${now}, last=${lastAccepted}`);
    if (actual) lastAccepted = now;
  }
});

test("property: clampEncodedUrl never exceeds maxLen and never leaves a dangling percent-escape (300 cases)", () => {
  const rng = createRng(1006);
  for (let i = 0; i < 300; i++) {
    const prefix = "https://wa.me/447467604323?text=";
    const raw = randString(rng, CLEAN_ALPHA + "£—\n&=?%", 20, 400);
    const encoded = encodeURIComponent(raw);
    const maxLen = randInt(rng, prefix.length, prefix.length + encoded.length + 10);
    const out = app.clampEncodedUrl(prefix, encoded, maxLen);
    assert.ok(out.length <= maxLen, `${out.length} > ${maxLen}`);
    assert.ok(out.startsWith(prefix));
    assert.equal(/%[0-9A-Fa-f]?$/.test(out), false, `dangling escape in ${out.slice(-6)}`);
  }
});
