const STUDIO_EMAIL = "Himalayacreativestudio@gmail.com";
const STUDIO_WHATSAPP = "447467604323";

const LIMITS = Object.freeze({
  nameMin: 2, nameMax: 100, companyMax: 120, emailMax: 254, phoneMax: 32,
  serviceMax: 64, messageMin: 8, messageMax: 1200,
  mailtoMaxUrl: 1950, waMaxUrl: 3900, submitCooldownMs: 1500
});

const SERVICES = {
  consultancy: {
    title: "Business Development & Consultancy",
    desc: "We work directly with founders and directors to identify untapped revenue streams, structure strategic partnerships, and build repeatable commercial pipelines.",
    deliverables: [
      "Market entry and commercial opportunity assessment",
      "B2B partnership and client acquisition strategy",
      "Proposal, pricing, and deal-closing frameworks",
      "Executive advisory and pipeline reviews"
    ]
  },
  strategic: {
    title: "Strategic Planning",
    desc: "Practical multi-year strategic plans backed by clear financial milestones, competitive differentiation, and leadership accountability.",
    deliverables: [
      "1-to-3 year strategic growth roadmap",
      "Competitive positioning and differentiation",
      "Quarterly OKR and KPI scorecards",
      "Scenario planning and risk mitigation"
    ]
  },
  management: {
    title: "Business Management Solutions",
    desc: "Dependable management rhythms, governance structures, and team accountability systems so leadership can scale with clarity.",
    deliverables: [
      "Organisational structure and role clarity",
      "Executive reporting and meeting cadences",
      "Vendor and contract management systems",
      "Leadership alignment and operational oversight"
    ]
  },
  operations: {
    title: "Operational Improvement",
    desc: "End-to-end workflow audits that remove costly bottlenecks, reduce rework, and protect profit margins as volume grows.",
    deliverables: [
      "Workflow and process bottleneck audit",
      "Standard Operating Procedures (SOPs)",
      "Cost-structure and resource utilisation review",
      "Delivery quality and SLA frameworks"
    ]
  },
  growth: {
    title: "Business Growth & Development",
    desc: "Structured commercial expansion designed for ambitious UK and international businesses ready to scale client retention and market share.",
    deliverables: [
      "Customer acquisition and retention architecture",
      "Service-line expansion and packaging",
      "Account growth and referral systems",
      "Quarterly growth sprint tracking"
    ]
  },
  creative: {
    title: "Creative and Professional Solutions",
    desc: "Investor-ready pitch decks, corporate brand alignment, and client-facing materials built to command trust in every room.",
    deliverables: [
      "Executive pitch decks and capability profiles",
      "Corporate brand and visual identity alignment",
      "Digital presence and web strategy",
      "Client-facing business collateral"
    ]
  }
};

const SERVICE_TITLES = new Set(Object.values(SERVICES).map((s) => s.title));
const DEFAULT_SERVICE = SERVICES.consultancy.title;
const MAILTO_PREFIX = `mailto:${STUDIO_EMAIL}?subject=`;
const WA_PREFIX = `https://wa.me/${STUDIO_WHATSAPP}?text=`;

const UNSAFE_SINGLE_RE = /[\u0000-\u001f\u007f]|\s{2,}/;
const UNSAFE_SINGLE_ALL_RE = /[\u0000-\u001f\u007f\s]+/g;
const UNSAFE_MULTI_RE = /[\u0000-\u0009\u000b-\u001f\u007f]/;
const CTRL_MULTI_ALL_RE = /[\u0000-\u0009\u000b\u000c\u000e-\u001f\u007f]+/g;
const CRLF_RE = /\r\n?/g;
const EMAIL_RE = /^[^\s@.]+(?:\.[^\s@.]+)*@[^\s@.]+(?:\.[^\s@.]+)+$/;

function sanitizeSingleLine(raw, maxLen) {
  if (typeof raw !== "string") return "";
  let s = raw.trim();
  if (UNSAFE_SINGLE_RE.test(s)) s = s.replace(UNSAFE_SINGLE_ALL_RE, " ").trim();
  return s.length > maxLen ? s.slice(0, maxLen).trimEnd() : s;
}

function sanitizeMultiline(raw, maxLen) {
  if (typeof raw !== "string") return "";
  let s = raw.trim();
  if (UNSAFE_MULTI_RE.test(s)) s = s.replace(CRLF_RE, "\n").replace(CTRL_MULTI_ALL_RE, "").trim();
  return s.length > maxLen ? s.slice(0, maxLen).trimEnd() : s;
}

function isValidEmail(email) {
  return email.length <= LIMITS.emailMax && EMAIL_RE.test(email);
}

function clampEncodedUrl(prefix, encoded, maxLen) {
  const budget = maxLen - prefix.length;
  if (budget <= 0) return prefix;
  if (encoded.length <= budget) return prefix + encoded;
  let cut = budget;
  if (cut >= 1 && encoded.charCodeAt(cut - 1) === 37) cut -= 1;
  else if (cut >= 2 && encoded.charCodeAt(cut - 2) === 37) cut -= 2;
  return prefix + encoded.slice(0, cut);
}

function validateInquiry(raw) {
  const name = sanitizeSingleLine(raw?.name, LIMITS.nameMax);
  const company = sanitizeSingleLine(raw?.company, LIMITS.companyMax) || "Not specified";
  const email = sanitizeSingleLine(raw?.email, LIMITS.emailMax);
  const phone = sanitizeSingleLine(raw?.phone, LIMITS.phoneMax) || "Not specified";
  const rawService = sanitizeSingleLine(raw?.service, LIMITS.serviceMax);
  const service = SERVICE_TITLES.has(rawService) ? rawService : "";
  const message = sanitizeMultiline(raw?.message, LIMITS.messageMax);

  const errors = { name: "", email: "", message: "", service: "" };
  let ok = true;
  if (name.length < LIMITS.nameMin) {
    errors.name = "Please enter your name.";
    ok = false;
  }
  if (!isValidEmail(email)) {
    errors.email = "Please enter a valid email address.";
    ok = false;
  }
  if (message.length < LIMITS.messageMin) {
    errors.message = "Please share a short note about your goals.";
    ok = false;
  }
  if (!service) {
    errors.service = "Please select a valid service.";
    ok = false;
  }
  return { ok, errors, data: { name, company, email, phone, service: service || DEFAULT_SERVICE, message } };
}

function buildInquiryDispatch(data) {
  const briefText =
    `Inquiry — Himalaya Creative Studio Ltd\nName: ${data.name}\nCompany: ${data.company}\n` +
    `Email: ${data.email}\nPhone: ${data.phone}\nService: ${data.service}\n\n${data.message}`;
  const label = data.company !== "Not specified" ? data.company : data.name;
  const subject = encodeURIComponent(`Consultation: ${data.service} (${label})`);
  const body = encodeURIComponent(briefText);
  return {
    briefText,
    mailtoHref: clampEncodedUrl(`${MAILTO_PREFIX}${subject}&body=`, body, LIMITS.mailtoMaxUrl),
    waHref: clampEncodedUrl(WA_PREFIX, body, LIMITS.waMaxUrl)
  };
}

function createRateLimiter(cooldownMs = LIMITS.submitCooldownMs) {
  let lastAcceptedAt = -Infinity;
  return {
    allow(now = Date.now()) {
      if (now - lastAcceptedAt < cooldownMs) return false;
      lastAcceptedAt = now;
      return true;
    },
    reset() {
      lastAcceptedAt = -Infinity;
    }
  };
}

function createOverlayController({ setMobileUI, setModalUI, setScrollLocked }) {
  const state = { mobileOpen: false, modalOpen: false };
  const sync = () => {
    setMobileUI(state.mobileOpen);
    setModalUI(state.modalOpen);
    setScrollLocked(state.mobileOpen || state.modalOpen);
  };
  return {
    state,
    setMobile(open) {
      state.mobileOpen = Boolean(open);
      if (state.mobileOpen) state.modalOpen = false;
      sync();
    },
    openModal() {
      state.mobileOpen = false;
      state.modalOpen = true;
      sync();
    },
    closeModal() {
      state.modalOpen = false;
      sync();
    },
    closeAll() {
      state.mobileOpen = false;
      state.modalOpen = false;
      sync();
    }
  };
}

const copyTimers = new WeakMap();

async function copyTextWithFeedback(text, btn, defaultLabel) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand("copy");
    ta.remove();
  }
  btn.textContent = "Copied";
  clearTimeout(copyTimers.get(btn));
  copyTimers.set(btn, setTimeout(() => { btn.textContent = defaultLabel; }, 2000));
}

function initApp() {
  const $ = (id) => document.getElementById(id);
  const drawer = $("mobile-drawer");
  const toggle = $("menu-toggle");
  const modal = $("service-modal");
  const closeBtn = $("modal-close");
  const titleEl = $("modal-title");
  const descEl = $("modal-desc");
  const listEl = $("modal-list");
  const inquireBtn = $("modal-inquire-btn");
  const form = $("consultation-form");
  const confirmation = $("form-confirmation");
  const serviceSelect = $("client-service");
  const nameInput = $("client-name");
  const companyInput = $("client-company");
  const emailInput = $("client-email");
  const phoneInput = $("client-phone");
  const messageInput = $("client-message");

  const overlays = createOverlayController({
    setMobileUI(open) {
      if (!drawer || !toggle) return;
      drawer.classList.toggle("is-open", open);
      drawer.setAttribute("aria-hidden", String(!open));
      toggle.setAttribute("aria-expanded", String(open));
    },
    setModalUI(open) {
      if (!modal) return;
      modal.classList.toggle("is-open", open);
      modal.setAttribute("aria-hidden", String(!open));
    },
    setScrollLocked(locked) {
      document.body.style.overflow = locked ? "hidden" : "";
    }
  });

  if (toggle && drawer) {
    toggle.addEventListener("click", () => overlays.setMobile(!overlays.state.mobileOpen));
    drawer.querySelectorAll("[data-drawer-link]").forEach((link) => {
      link.addEventListener("click", () => overlays.setMobile(false));
    });
  }

  const copyEmailBtn = $("copy-email-btn");
  copyEmailBtn?.addEventListener("click", () => copyTextWithFeedback(STUDIO_EMAIL, copyEmailBtn, "Copy email"));

  let activeTitle = "";
  const openService = (key) => {
    const svc = SERVICES[key];
    if (!svc || !modal) return;
    activeTitle = svc.title;
    titleEl.textContent = svc.title;
    descEl.textContent = svc.desc;
    const frag = document.createDocumentFragment();
    for (const item of svc.deliverables) {
      const li = document.createElement("li");
      li.textContent = `— ${item}`;
      frag.appendChild(li);
    }
    listEl.replaceChildren(frag);
    overlays.openModal();
    closeBtn?.focus();
  };

  document.querySelectorAll("[data-service-key]").forEach((btn) => {
    btn.addEventListener("click", () => openService(btn.getAttribute("data-service-key")));
  });

  const showForm = () => {
    confirmation?.classList.remove("is-visible");
    if (form) form.style.display = "block";
  };

  inquireBtn?.addEventListener("click", () => {
    overlays.closeModal();
    showForm();
    if (serviceSelect && SERVICE_TITLES.has(activeTitle)) serviceSelect.value = activeTitle;
    if (messageInput && activeTitle) {
      messageInput.value = `I would like to explore ${activeTitle} for my business.`;
    }
    $("contact")?.scrollIntoView({ behavior: "smooth" });
    setTimeout(() => nameInput?.focus(), 420);
  });

  closeBtn?.addEventListener("click", () => overlays.closeModal());
  modal?.addEventListener("click", (e) => { if (e.target === modal) overlays.closeModal(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") overlays.closeAll(); });

  if (!form || !confirmation) return;
  const previewEl = $("brief-preview");
  const emailLink = $("send-email-link");
  const waLink = $("send-whatsapp-link");
  const copyBriefBtn = $("copy-brief-btn");
  const editBriefBtn = $("edit-brief-btn");
  const errName = $("err-name");
  const errEmail = $("err-email");
  const errMessage = $("err-message");
  const limiter = createRateLimiter();
  let briefText = "";

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const res = validateInquiry({
      name: nameInput.value,
      company: companyInput.value,
      email: emailInput.value,
      phone: phoneInput.value,
      service: serviceSelect.value,
      message: messageInput.value
    });
    errName.textContent = res.errors.name;
    errEmail.textContent = res.errors.email;
    errMessage.textContent = res.errors.message;
    if (!res.ok) return;
    if (!limiter.allow()) {
      errMessage.textContent = "Please wait a moment before submitting again.";
      return;
    }

    const dispatch = buildInquiryDispatch(res.data);
    briefText = dispatch.briefText;
    previewEl.textContent = briefText;
    emailLink.href = dispatch.mailtoHref;
    waLink.href = dispatch.waHref;
    form.style.display = "none";
    confirmation.classList.add("is-visible");
  });

  copyBriefBtn?.addEventListener("click", () => copyTextWithFeedback(briefText, copyBriefBtn, "Copy brief"));
  editBriefBtn?.addEventListener("click", () => { showForm(); limiter.reset(); });
}

if (typeof document !== "undefined") document.addEventListener("DOMContentLoaded", initApp);

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    STUDIO_EMAIL, STUDIO_WHATSAPP, LIMITS, SERVICES, SERVICE_TITLES,
    sanitizeSingleLine, sanitizeMultiline, isValidEmail, clampEncodedUrl,
    validateInquiry, buildInquiryDispatch, createRateLimiter, createOverlayController
  };
}
