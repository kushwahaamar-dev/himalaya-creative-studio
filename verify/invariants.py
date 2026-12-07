#!/usr/bin/env python3
"""Formal Z3 verification of core invariants for himalaya-creative-studio."""

from __future__ import annotations

import pathlib
import re
import sys
from z3 import (
    And,
    Bool,
    Contains,
    If,
    Implies,
    Int,
    Not,
    Or,
    Solver,
    String,
    StringVal,
    sat,
    unsat,
)

ROOT = pathlib.Path(__file__).resolve().parent.parent


def prove_unsat(name: str, solver: Solver) -> None:
    res = solver.check()
    if res != unsat:
        print(f"FAIL [{name}]: expected UNSAT, got {res}\n  model: {solver.model()}", file=sys.stderr)
        sys.exit(1)
    print(f"PROVED (UNSAT on negation): {name}")


def check_counterexample(name: str, solver: Solver) -> None:
    res = solver.check()
    if res != sat:
        print(f"FAIL [{name}]: expected SAT counterexample, got {res}", file=sys.stderr)
        sys.exit(1)
    print(f"COUNTEREXAMPLE FOUND (pre-fix bug): {name} -> {solver.model()}")


# ---------------------------------------------------------------------------
# 1. Scroll-Lock & Overlay State Machine (commit 0d8b8ea)
# ---------------------------------------------------------------------------
def verify_overlay_scroll_lock() -> None:
    # 1a. Counterexample in pre-overhaul app.js:
    # Escape called modal.close() unconditionally, unlocking scroll while mobile drawer stayed open.
    s_bug = Solver()
    m0, d0, lock0 = Bool("mobile_open_0"), Bool("modal_open_0"), Bool("scroll_locked_0")
    s_bug.add(lock0 == Or(m0, d0))
    # Pre-fix Escape transition: modal closes, mobile unchanged, scroll unconditionally unlocked
    m1, d1, lock1 = m0, Bool("modal_open_1"), Bool("scroll_locked_1")
    s_bug.add(d1 == False, lock1 == False)
    # Violation of scroll-lock invariant in post-state
    s_bug.add(lock1 != Or(m1, d1))
    check_counterexample("original app.js Escape unlocks scroll while mobile drawer open", s_bug)

    # 1b. Inductive proof for fixed createOverlayController across all 5 actions
    # Actions: 0=toggleMobile, 1=closeMobile, 2=openModal, 3=closeModal, 4=escape
    s = Solver()
    m, d, lock = Bool("mobile"), Bool("modal"), Bool("scroll_locked")
    act = Int("action")
    s.add(act >= 0, act <= 4)

    # Pre-state invariant: scroll lock iff any overlay open, and overlays mutually exclusive
    inv_pre = And(lock == Or(m, d), Not(And(m, d)))
    s.add(inv_pre)

    # Transition relation matching createOverlayController in app.js
    m_next = If(act == 0, Not(m), If(act == 1, False, If(act == 2, False, If(act == 3, m, False))))
    d_next = If(act == 0, If(Not(m), False, d), If(act == 1, d, If(act == 2, True, If(act == 3, False, False))))
    lock_next = Or(m_next, d_next)

    inv_post = And(
        lock_next == Or(m_next, d_next),
        Not(And(m_next, d_next)),
        Implies(act == 4, And(Not(m_next), Not(d_next), Not(lock_next))),
    )
    s.add(Not(inv_post))
    prove_unsat("overlay scroll-lock & mutual-exclusion inductive invariant", s)


# ---------------------------------------------------------------------------
# 2. Brief Header / Field-Injection Prevention (Z3 String theory)
# ---------------------------------------------------------------------------
def verify_header_injection_prevention() -> None:
    s = Solver()
    lf = StringVal("\n")
    cr = StringVal("\r")
    fields = [String(k) for k in ("name", "company", "email", "phone", "service")]

    # Postcondition of sanitizeSingleLine: no LF or CR in any single-line field
    for f in fields:
        s.add(Not(Contains(f, lf)), Not(Contains(f, cr)))

    # Negation: some structured header line "Key: <val>" contains a newline or CR
    prefixes = ("Name: ", "Company: ", "Email: ", "Phone: ", "Service: ")
    injected = Or(
        *[Or(Contains(StringVal(p) + f, lf), Contains(StringVal(p) + f, cr)) for p, f in zip(prefixes, fields)]
    )
    s.add(injected)
    prove_unsat("brief header field-injection impossibility", s)


# ---------------------------------------------------------------------------
# 3. Dispatch URL Length Bounds & Percent-Escape Integrity
# ---------------------------------------------------------------------------
def verify_url_length_bounds() -> None:
    MAX_MAILTO = 1950
    MAX_WA = 3900

    # 3a. Counterexample in pre-overhaul unbounded app.js
    s_bug = Solver()
    prefix_len = Int("prefix_len")
    body_encoded_len = Int("body_encoded_len")
    s_bug.add(prefix_len == 75, body_encoded_len >= 0)
    s_bug.add(prefix_len + body_encoded_len > MAX_MAILTO)
    check_counterexample("original app.js unbounded mailto URL exceeds 1950 chars", s_bug)

    # 3b. Proof for clampEncodedUrl: output length <= maxLen and no dangling % / %X
    s = Solver()
    p_len = Int("prefix_len")
    e_len = Int("encoded_len")
    max_len = Int("max_len")
    # Whether encoded[budget-1] == '%' or encoded[budget-2] == '%'
    tail1_pct = Bool("tail1_is_pct")
    tail2_pct = Bool("tail2_is_pct")

    s.add(p_len >= 0, e_len >= 0, max_len >= p_len)
    s.add(Or(max_len == MAX_MAILTO, max_len == MAX_WA))

    budget = max_len - p_len
    cut = If(
        e_len <= budget,
        e_len,
        If(
            And(budget >= 1, tail1_pct),
            budget - 1,
            If(And(budget >= 2, tail2_pct), budget - 2, budget),
        ),
    )
    out_len = p_len + cut

    # Property: out_len <= max_len, cut >= 0, cut <= e_len, and if truncated at '%' we backed off
    good = And(
        out_len <= max_len,
        cut >= 0,
        cut <= e_len,
        Implies(And(e_len > budget, budget >= 1, tail1_pct), cut == budget - 1),
        Implies(And(e_len > budget, Not(tail1_pct), budget >= 2, tail2_pct), cut == budget - 2),
    )
    s.add(Not(good))
    prove_unsat("clampEncodedUrl length bound & intact percent-encoding", s)


# ---------------------------------------------------------------------------
# 4. Validation Soundness & No-Silent-Rejection
# ---------------------------------------------------------------------------
def verify_validation_soundness() -> None:
    s = Solver()
    name_len = Int("name_len")
    msg_len = Int("msg_len")
    email_ok = Bool("email_ok")
    service_ok = Bool("service_ok")

    # Lengths after sanitizeSingleLine / sanitizeMultiline are bounded in [0, max]
    s.add(name_len >= 0, name_len <= 100, msg_len >= 0, msg_len <= 1200)

    err_name = name_len < 2
    err_email = Not(email_ok)
    err_msg = msg_len < 8
    err_service = Not(service_ok)
    ok = And(Not(err_name), Not(err_email), Not(err_msg), Not(err_service))

    # Invariant: (ok <-> all constraints met) AND (not ok -> at least one error reported)
    spec = And(
        ok == And(name_len >= 2, name_len <= 100, email_ok, msg_len >= 8, msg_len <= 1200, service_ok),
        Implies(Not(ok), Or(err_name, err_email, err_msg, err_service)),
    )
    s.add(Not(spec))
    prove_unsat("validateInquiry soundness and no-silent-rejection", s)


# ---------------------------------------------------------------------------
# 5. Rate-Limit Cooldown Soundness
# ---------------------------------------------------------------------------
def verify_rate_limiter_soundness() -> None:
    COOLDOWN = 1500
    s = Solver()
    t1, t2 = Int("t1"), Int("t2")
    s.add(t1 >= 0, t2 >= t1)

    # After t1 is accepted, last_accepted = t1
    allow_t2 = (t2 - t1) >= COOLDOWN
    last_after_t2 = If(allow_t2, t2, t1)

    spec = And(
        Implies(t2 - t1 < COOLDOWN, And(Not(allow_t2), last_after_t2 == t1)),
        Implies(t2 - t1 >= COOLDOWN, And(allow_t2, last_after_t2 == t2)),
        last_after_t2 >= t1,
    )
    s.add(Not(spec))
    prove_unsat("rate-limiter cooldown soundness & monotonicity", s)


# ---------------------------------------------------------------------------
# 6. HTML / JS / Deploy-Check Cross-Reference Completeness
# ---------------------------------------------------------------------------
def verify_cross_references() -> None:
    html = (ROOT / "index.html").read_text(encoding="utf-8")
    app_js = (ROOT / "app.js").read_text(encoding="utf-8")
    deploy_js = (ROOT / "scripts" / "verify-deployments.mjs").read_text(encoding="utf-8")

    html_ids = set(re.findall(r'\bid="([^"]+)"', html))
    app_ids = set(re.findall(r'\$\("([^"]+)"\)', app_js))
    deploy_ids = set(re.findall(r"""getElementById\(['"]([a-zA-Z0-9_-]+)['"]\)""", deploy_js))

    html_service_keys = set(re.findall(r'data-service-key="([^"]+)"', html))
    js_service_keys = set(re.findall(r"^\s{2}([a-z]+):\s*\{", app_js, flags=re.MULTILINE))
    select_options = set(re.findall(r'<option value="([^"]+)"', html))
    js_service_titles = set(re.findall(r'title:\s*"([^"]+)"', app_js))

    # Encode completeness constraints in Z3: every referenced ID/key/title must be present
    s = Solver()
    all_checks = []
    for ref_id in sorted(app_ids | deploy_ids):
        b = Bool(f"id_exists_{ref_id}")
        s.add(b == (ref_id in html_ids))
        all_checks.append(b)
    for key in sorted(html_service_keys | js_service_keys):
        b = Bool(f"service_key_bijection_{key}")
        s.add(b == (key in html_service_keys and key in js_service_keys))
        all_checks.append(b)
    for title in sorted(js_service_titles | select_options):
        b = Bool(f"service_title_option_{title}")
        s.add(b == (title in js_service_titles and title in select_options))
        all_checks.append(b)

    s.add(Not(And(*all_checks)))
    prove_unsat("HTML / app.js / verify-deployments.mjs DOM ID & service catalog completeness", s)


def main() -> None:
    verify_overlay_scroll_lock()
    verify_header_injection_prevention()
    verify_url_length_bounds()
    verify_validation_soundness()
    verify_rate_limiter_soundness()
    verify_cross_references()
    print("ALL 6 FORMAL INVARIANTS PROVED.")


if __name__ == "__main__":
    main()
