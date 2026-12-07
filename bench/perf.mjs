#!/usr/bin/env node
import { createRequire } from "node:module";
import { performance } from "node:perf_hooks";

const require = createRequire(import.meta.url);
const { STUDIO_EMAIL, STUDIO_WHATSAPP, validateInquiry, buildInquiryDispatch } = require("../app.js");

// Pre-overhaul baseline logic (verbatim from original app.js lines 193-238)
function baselineInquiry(input) {
  const name = input.name.trim();
  const company = input.company.trim() || "Not specified";
  const email = input.email.trim();
  const phone = input.phone.trim() || "Not specified";
  const service = input.service;
  const message = input.message.trim();

  let ok = true;
  if (name.length < 2) ok = false;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) ok = false;
  if (message.length < 8) ok = false;
  if (!ok) return null;

  const briefText = [
    `Inquiry — Himalaya Creative Studio Ltd`,
    `Name: ${name}`,
    `Company: ${company}`,
    `Email: ${email}`,
    `Phone: ${phone}`,
    `Service: ${service}`,
    ``,
    message
  ].join("\n");

  const subject = encodeURIComponent(`Consultation: ${service} (${company !== "Not specified" ? company : name})`);
  const body = encodeURIComponent(briefText);
  return {
    briefText,
    mailtoHref: `mailto:${STUDIO_EMAIL}?subject=${subject}&body=${body}`,
    waHref: `https://wa.me/${STUDIO_WHATSAPP}?text=${body}`
  };
}

function optimizedInquiry(input) {
  const res = validateInquiry(input);
  if (!res.ok) return null;
  return buildInquiryDispatch(res.data);
}

function measure(fn, input, runs, iters) {
  for (let i = 0; i < Math.min(2000, iters); i++) fn(input); // warmup
  const times = [];
  for (let r = 0; r < runs; r++) {
    const t0 = performance.now();
    let sink = 0;
    for (let i = 0; i < iters; i++) {
      const out = fn(input);
      sink += out ? out.mailtoHref.length : 0;
    }
    times.push(performance.now() - t0);
    if (sink === 0) throw new Error("unexpected null dispatch");
  }
  times.sort((a, b) => a - b);
  const median = times[Math.floor(runs / 2)];
  const p25 = times[Math.floor(runs * 0.25)];
  const p75 = times[Math.floor(runs * 0.75)];
  return {
    runs,
    iters,
    medianMs: +median.toFixed(3),
    iqrMs: +(p75 - p25).toFixed(3),
    minMs: +times[0].toFixed(3),
    maxMs: +times[runs - 1].toFixed(3),
    usPerOp: +((median * 1000) / iters).toFixed(3)
  };
}

const standardPayload = {
  name: "  Amar Kushwaha  ",
  company: "London Holdings Ltd",
  email: "client@londonholdings.co.uk",
  phone: "+44 7467 604323",
  service: "Operational Improvement",
  message: "Looking for operational and growth advisory in Q3 across our UK commercial operations."
};

const largePayload = {
  ...standardPayload,
  message: "We are restructuring our London commercial operations & B2B pipeline. ".repeat(150) // ~10.2 KB
};

const RUNS = 25;
const stdBase = measure(baselineInquiry, standardPayload, RUNS, 20000);
const stdOpt = measure(optimizedInquiry, standardPayload, RUNS, 20000);
const lgBase = measure(baselineInquiry, largePayload, RUNS, 2000);
const lgOpt = measure(optimizedInquiry, largePayload, RUNS, 2000);

console.log(JSON.stringify({
  note: "Static landing page: real-world page-load latency is dominated by hero media network fetch (880KB JPG + 2.3MB WebM) and browser paint; JS inquiry processing is sub-millisecond.",
  limiter: "encodeURIComponent() on UTF-8 body string dominates CPU time (~80%+); pre-encode length bounding caps worst-case work.",
  standardPayload: {
    baseline: stdBase,
    optimized: stdOpt,
    speedupRatio: +(stdBase.medianMs / stdOpt.medianMs).toFixed(2)
  },
  largePayload10KB: {
    baseline: lgBase,
    optimized: lgOpt,
    speedupRatio: +(lgBase.medianMs / lgOpt.medianMs).toFixed(2),
    baselineMailtoLen: baselineInquiry(largePayload).mailtoHref.length,
    optimizedMailtoLen: optimizedInquiry(largePayload).mailtoHref.length
  }
}, null, 2));
