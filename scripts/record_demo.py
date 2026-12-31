"""Human-paced Playwright UI tutorial recorder for BurnBrake (live Railway + Vercel).

Run from repo root (using global Python with Playwright installed):
    python scripts/record_demo.py

Targets:
- Backend API / Proxy: https://burnbrake-production.up.railway.app
- Frontend App:        https://burnbrake-coral.vercel.app
- Demo Website:        demo-company/index.html

Produces a 1080p WebM recording in docs/assets/demo_recordings/ with:
- High-contrast custom SVG cursor + click ripple feedback
- Curved Bezier mouse movement interpolation (no teleporting)
- Character-by-character typing with natural jitter (35-70 ms/char)
- Floating bottom-center tutorial caption pill (Step X/7 + title + explanation)
- Deliberate 2.0-3.5 s dwell pauses for ~2:45-3:15 total tutorial pacing
"""

from __future__ import annotations

import json
import os
import random
import time
import urllib.error
import urllib.request
from pathlib import Path

from playwright.sync_api import sync_playwright

REPO_ROOT = Path(__file__).resolve().parents[1]
BACKEND_URL = os.getenv("BURNBRAKE_BACKEND_URL", "https://burnbrake-production.up.railway.app").rstrip("/")
FRONTEND_URL = os.getenv("BURNBRAKE_FRONTEND_URL", "https://burnbrake-coral.vercel.app").rstrip("/")
OPERATOR_KEY = os.getenv("OPERATOR_API_KEY", "").strip()
DEMO_APP_URL = (REPO_ROOT / "demo-company" / "index.html").as_uri()
OUT_DIR = REPO_ROOT / "docs" / "assets" / "demo_recordings"
OUT_DIR.mkdir(parents=True, exist_ok=True)

CURSOR_INIT_JS = """
(() => {
  try { localStorage.setItem('burnbrake_theme', 'dark'); } catch (_) {}

  const installCursor = () => {
    if (document.getElementById('bb-demo-cursor')) return;

    const style = document.createElement('style');
    style.id = 'bb-demo-cursor-style';
    style.textContent = `
      @keyframes bb-ripple {
        0%   { transform: translate(-50%, -50%) scale(0.35); opacity: 0.9; }
        100% { transform: translate(-50%, -50%) scale(2.4);  opacity: 0; }
      }
      .bb-click-ripple {
        position: fixed;
        width: 28px;
        height: 28px;
        border-radius: 9999px;
        border: 2px solid #ff5c3d;
        background: rgba(255, 92, 61, 0.18);
        pointer-events: none;
        z-index: 2147483646;
        animation: bb-ripple 480ms cubic-bezier(0.16, 1, 0.3, 1) forwards;
      }
    `;
    document.head.appendChild(style);

    const el = document.createElement('div');
    el.id = 'bb-demo-cursor';
    el.style.cssText = [
      'position:fixed',
      'left:960px',
      'top:540px',
      'width:26px',
      'height:26px',
      'pointer-events:none',
      'z-index:2147483647',
      'transform:translate(-4px,-3px)',
      'transition:transform 90ms cubic-bezier(0.22, 1, 0.36, 1)',
      'filter:drop-shadow(0 2px 5px rgba(0,0,0,0.65))'
    ].join(';');
    el.innerHTML = `<svg width="26" height="26" viewBox="0 0 26 26" fill="none" xmlns="http://www.w3.org/2000/svg">
      <circle cx="13" cy="13" r="11" fill="rgba(255,92,61,0.14)" stroke="rgba(255,255,255,0.45)" stroke-width="1"/>
      <path d="M5 4L21 12.2L13.2 14.3L10.3 22L5 4Z" fill="#FFFFFF" stroke="#111111" stroke-width="1.7" stroke-linejoin="round"/>
    </svg>`;
    (document.body || document.documentElement).appendChild(el);

    window.__bbMoveCursor = (x, y) => {
      el.style.left = x + 'px';
      el.style.top = y + 'px';
    };

    window.__bbPulseClick = (x, y) => {
      el.style.transform = 'translate(-4px,-3px) scale(0.82)';
      setTimeout(() => { el.style.transform = 'translate(-4px,-3px) scale(1)'; }, 150);

      const ripple = document.createElement('div');
      ripple.className = 'bb-click-ripple';
      ripple.style.left = x + 'px';
      ripple.style.top = y + 'px';
      (document.body || document.documentElement).appendChild(ripple);
      setTimeout(() => ripple.remove(), 520);
    };

    const caption = document.createElement('div');
    caption.id = 'bb-tutorial-caption';
    caption.style.cssText = [
      'position:fixed',
      'left:50%',
      'bottom:26px',
      'transform:translateX(-50%) translateY(8px)',
      'max-width:800px',
      'width:max-content',
      'padding:11px 18px',
      'border-radius:12px',
      'background:rgba(14,14,18,0.93)',
      'border:1px solid rgba(255,255,255,0.18)',
      'backdrop-filter:blur(10px)',
      'box-shadow:0 12px 32px rgba(0,0,0,0.58)',
      'color:#f4f4f5',
      'font-family:Inter,system-ui,-apple-system,sans-serif',
      'display:flex',
      'align-items:center',
      'gap:12px',
      'pointer-events:none',
      'z-index:2147483645',
      'opacity:0',
      'transition:opacity 240ms ease, transform 240ms ease'
    ].join(';');
    caption.innerHTML = `
      <span id="bb-cap-step" style="font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;font-weight:700;color:#ff5c3d;background:rgba(255,92,61,0.14);border:1px solid rgba(255,92,61,0.35);padding:3px 9px;border-radius:999px;white-space:nowrap;"></span>
      <div style="display:flex;flex-direction:column;gap:2px;">
        <div id="bb-cap-title" style="font-size:14px;font-weight:600;color:#ffffff;line-height:1.25;"></div>
        <div id="bb-cap-detail" style="font-size:12.5px;color:#a1a1aa;line-height:1.3;"></div>
      </div>
    `;
    (document.body || document.documentElement).appendChild(caption);

    window.__bbSetCaption = (step, title, detail) => {
      const s = document.getElementById('bb-cap-step');
      const t = document.getElementById('bb-cap-title');
      const d = document.getElementById('bb-cap-detail');
      if (s) s.textContent = step;
      if (t) t.textContent = title;
      if (d) d.textContent = detail;
      caption.style.opacity = '1';
      caption.style.transform = 'translateX(-50%) translateY(0)';
    };

    window.__bbHideCaption = () => {
      caption.style.opacity = '0';
      caption.style.transform = 'translateX(-50%) translateY(8px)';
    };
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', installCursor);
  } else {
    installCursor();
  }
})();
"""


class HumanCursor:
    """Curved Bezier cursor interpolation with click ripple and human-like typing."""

    def __init__(self) -> None:
        self.x = 960.0
        self.y = 540.0

    def move_to(self, page, tx: float, ty: float, duration_s: float = 0.65) -> None:
        steps = max(18, int(duration_s * 60))
        sx, sy = self.x, self.y
        dx, dy = tx - sx, ty - sy
        ctrl_x = sx + dx * 0.5 - dy * 0.12
        ctrl_y = sy + dy * 0.5 + dx * 0.12

        for i in range(1, steps + 1):
            t = i / steps
            e = t * t * (3.0 - 2.0 * t)
            inv = 1.0 - e
            cx = (inv * inv * sx) + (2.0 * inv * e * ctrl_x) + (e * e * tx)
            cy = (inv * inv * sy) + (2.0 * inv * e * ctrl_y) + (e * e * ty)
            page.mouse.move(cx, cy)
            page.evaluate(f"window.__bbMoveCursor && window.__bbMoveCursor({cx:.1f}, {cy:.1f})")
            time.sleep(duration_s / steps)
        self.x, self.y = tx, ty

    def hover(self, page, locator, duration_s: float = 0.55) -> None:
        locator.scroll_into_view_if_needed()
        box = locator.bounding_box()
        if not box:
            raise RuntimeError(f"Locator has no bounding box: {locator}")
        self.move_to(page, box["x"] + box["width"] / 2, box["y"] + box["height"] / 2, duration_s=duration_s)

    def click(self, page, locator, duration_s: float = 0.58, post_delay_s: float = 1.1) -> None:
        locator.scroll_into_view_if_needed()
        time.sleep(0.20)
        box = locator.bounding_box()
        if not box:
            raise RuntimeError(f"Locator has no bounding box: {locator}")
        tx = box["x"] + box["width"] / 2
        ty = box["y"] + box["height"] / 2
        self.move_to(page, tx, ty, duration_s=duration_s)
        page.evaluate(f"window.__bbPulseClick && window.__bbPulseClick({tx:.1f}, {ty:.1f})")
        page.mouse.click(tx, ty)
        time.sleep(post_delay_s)

    def type_slowly(self, page, locator, text: str) -> None:
        self.click(page, locator, duration_s=0.50, post_delay_s=0.30)
        locator.fill("")
        for ch in text:
            locator.press_sequentially(ch, delay=0)
            time.sleep(random.uniform(0.035, 0.070))


def smooth_scroll(page, y_px: int, dwell_s: float = 1.6) -> None:
    page.evaluate(f"window.scrollTo({{ top: {int(y_px)}, behavior: 'smooth' }})")
    time.sleep(dwell_s)


def _api_post(path: str) -> dict:
    headers = {"Content-Type": "application/json"}
    if OPERATOR_KEY:
        headers["X-Operator-Key"] = OPERATOR_KEY
    req = urllib.request.Request(f"{BACKEND_URL}{path}", method="POST", headers=headers, data=b"{}")
    with urllib.request.urlopen(req, timeout=30) as resp:
        return json.loads(resp.read().decode("utf-8"))


def _preflight_live_backend() -> None:
    with urllib.request.urlopen(f"{BACKEND_URL}/ready", timeout=10) as resp:
        ready = json.loads(resp.read().decode("utf-8"))
        if ready.get("status") != "ready":
            raise RuntimeError(f"Backend not ready: {ready}")
    with urllib.request.urlopen(f"{BACKEND_URL}/openapi.json", timeout=10) as resp:
        spec = resp.read().decode("utf-8")
        if "/api/demo/seed-northstar" not in spec:
            raise RuntimeError(
                f"Live backend at {BACKEND_URL} does not expose /api/demo/seed-northstar yet. "
                "Push the latest backend commit to deploy on Railway before recording."
            )


def _create_agent_via_wizard(page, cur: HumanCursor, agent_id: str, cap: str, purpose: str) -> str:
    """Create an agent step-by-step through the + New Agent modal and return its issued virtual key."""
    cur.click(page, page.locator("button:has-text('+ New Agent')").first, post_delay_s=1.0)
    page.wait_for_selector("div[role='dialog'][aria-label='New Agent Wizard']", timeout=25000)

    # Step 1: Credential
    if page.locator("#wizard-cred-select").is_visible():
        cur.click(page, page.locator("div[role='dialog'] button:has-text('Continue →')").first, post_delay_s=1.0)
    else:
        cur.type_slowly(page, page.locator("#wizard-cred-label"), "Northstar Demo Provider")
        cur.type_slowly(page, page.locator("#wizard-api-key"), "sk-demo-placeholder-key")
        cur.click(page, page.locator("div[role='dialog'] button:has-text('Continue →')").first, post_delay_s=1.2)

    # Step 2: Policy rules
    page.wait_for_selector("#wizard-agent-id", timeout=25000)
    cur.type_slowly(page, page.locator("#wizard-agent-id"), agent_id)
    cur.type_slowly(page, page.locator("#wizard-budget"), cap)
    cur.type_slowly(page, page.locator("#wizard-purpose"), purpose)
    cur.click(page, page.locator("div[role='dialog'] button:has-text('Save rules →')").first, post_delay_s=1.2)

    # Step 3: Issue virtual key
    page.wait_for_selector("div[role='dialog'] button:has-text('Issue virtual key')", timeout=25000)
    cur.click(page, page.locator("div[role='dialog'] button:has-text('Issue virtual key')").first, post_delay_s=0.6)
    page.wait_for_selector("div[role='dialog'] .code-block", timeout=15000)
    key_box = page.locator("div[role='dialog'] .code-block").first
    issued_key = key_box.inner_text().strip()
    close_dlg = page.locator("div[role='dialog'][aria-label='New Agent Wizard'] button:has-text('Close')").first
    cur.click(page, close_dlg, post_delay_s=0.6)
    if page.locator("div[role='dialog'][aria-label='New Agent Wizard']").is_visible():
        close_dlg.click(force=True)
    page.wait_for_selector("div[role='dialog'][aria-label='New Agent Wizard']", state="hidden", timeout=8000)
    time.sleep(0.4)
    return issued_key


def main() -> None:
    _preflight_live_backend()
    _api_post("/api/demo/reset")

    t_start = time.monotonic()
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        ctx = browser.new_context(
            viewport={"width": 1920, "height": 1080},
            record_video_dir=str(OUT_DIR),
            record_video_size={"width": 1920, "height": 1080},
        )
        ctx.add_init_script(CURSOR_INIT_JS)

        page = ctx.new_page()
        console_errors: list[str] = []
        page.on("pageerror", lambda err: console_errors.append(f"pageerror: {err}"))
        cur = HumanCursor()

        def set_caption(step: str, title: str, detail: str) -> None:
            page.evaluate(
                "([s, t, d]) => window.__bbSetCaption && window.__bbSetCaption(s, t, d)",
                [step, title, detail],
            )

        # Step 1/7 — Blank Slate Dashboard (~15s)
        page.goto(FRONTEND_URL, wait_until="networkidle", timeout=30000)
        page.wait_for_selector("h1:has-text('Your agents')", timeout=15000)
        set_caption(
            "Step 1/7",
            "Blank Slate BurnBrake Workspace",
            "Starting from $0.00 spend and zero active incidents before onboarding company AI agents.",
        )
        time.sleep(3.2)
        for kpi_label in ["Active Agents", "Total Spend", "Blocked Inline"]:
            kpi = page.locator(f"section[aria-label='Fleet summary'] :has-text('{kpi_label}')").first
            if kpi.is_visible():
                cur.hover(page, kpi, duration_s=0.6)
                time.sleep(1.2)

        # Step 2/7 — Add Agents Live (~30s)
        set_caption(
            "Step 2/7",
            "Onboard Northstar Desk & Billing Copilot",
            "Creating northstar-support with a loose $1,000 cap plus a second workspace agent.",
        )
        northstar_key = _create_agent_via_wizard(
            page,
            cur,
            "northstar-support",
            "1000.00",
            "Answer customer support tickets, billing inquiries, refunds, and order status updates",
        )
        _create_agent_via_wizard(
            page,
            cur,
            "sql-analyst",
            "250.00",
            "Generate read-only PostgreSQL analytics and revenue reporting queries",
        )
        time.sleep(2.2)

        # Step 3/7 — Trigger Real Company-Scale Billing & Loops (~35s)
        page.goto(DEMO_APP_URL, wait_until="domcontentloaded", timeout=15000)
        page.wait_for_selector("#runLoopSimBtn", timeout=10000)
        set_caption(
            "Step 3/7",
            "Trigger Live Loop Simulation & Overnight Incident",
            "Streaming repeated support-ticket calls through Railway, then seeding the 1,964-call overnight storm.",
        )
        cur.type_slowly(page, page.locator("#virtualKey"), northstar_key)
        time.sleep(1.0)
        cur.click(page, page.locator("#runLoopSimBtn"), post_delay_s=3.5)
        time.sleep(3.5)

        seed_summary = _api_post("/api/demo/seed-northstar")
        print("SEEDED_NORTHSTAR:", json.dumps(seed_summary), flush=True)
        time.sleep(2.5)

        # Step 4/7 — Return to Dashboard & Inspect Pipeline (~20s)
        page.goto(FRONTEND_URL, wait_until="networkidle", timeout=30000)
        page.wait_for_selector("a:has-text('northstar-support')", timeout=15000)
        set_caption(
            "Step 4/7",
            "Dashboard Jump — $851.91 Spend / $839.99 Recoverable",
            "Inspecting northstar-support's 7-node inline policy pipeline after the overnight storm.",
        )
        time.sleep(3.0)
        cur.click(page, page.locator("a:has-text('northstar-support')").first, post_delay_s=2.4)
        page.wait_for_selector("text=Purpose Guard (403)", timeout=15000)
        for title in [
            "Your Agent",
            "Kill Switch",
            "Purpose Guard (403)",
            "Loop Breaker (429)",
            "Budget & RPM Cap",
            "Fast-Path Downgrade",
            "LLM Provider",
        ]:
            node_el = page.locator(f".react-flow__node:has-text('{title}')").first
            if node_el.is_visible():
                cur.hover(page, node_el, duration_s=0.50)
                time.sleep(0.5)

        # Step 5/7 — Run Closed-Loop Audit & LangGraph Canvas (/audit) (~35s)
        cur.click(page, page.locator("aside a:has-text('Cost Audit')").first, post_delay_s=1.8)
        page.wait_for_selector("h1:has-text('Closed-Loop Cost Audit')", timeout=15000)
        set_caption(
            "Step 5/7",
            "Run Closed-Loop Audit & LangGraph Canvas",
            "Detecting ~$840 in recoverable waste across duplicate loops and overprovisioned frontier calls.",
        )
        agent_select = page.locator("select").first
        if agent_select.is_visible():
            agent_select.select_option("northstar-support")
            time.sleep(1.4)
        cur.click(page, page.locator("button:has-text('Run Audit & Investigate')"), post_delay_s=3.0)
        page.wait_for_selector("text=Human-in-the-Loop Approval Required", timeout=65000)
        time.sleep(3.5)

        # Step 6/7 — Inspect Evidence & Approve Patch (~30s)
        set_caption(
            "Step 6/7",
            "Inspect Evidence & Approve $50.00 Cap Patch",
            "Opening Forensics Agent & Policy Simulator tool outputs, then approving the $1,000 -> $50 diff.",
        )
        cur.click(page, page.locator(".react-flow__node:has-text('Forensics Agent')").first, post_delay_s=2.6)
        cur.click(page, page.locator(".react-flow__node:has-text('Policy Simulator')").first, post_delay_s=2.8)
        close_btn = page.locator("aside[aria-label='Governance node inspector'] button:has-text('Close')")
        if close_btn.is_visible():
            cur.click(page, close_btn, post_delay_s=1.2)

        approve_btn = page.locator("button:has-text('Approve')").first
        cur.hover(page, approve_btn, duration_s=0.65)
        time.sleep(2.4)
        cur.click(page, approve_btn, post_delay_s=2.5)
        page.wait_for_selector("text=Status: approved", timeout=15000)
        time.sleep(2.4)

        # Step 7/7 — Incident Brief & Live Policy Proof (~25s)
        set_caption(
            "Step 7/7",
            "Incident Brief & Live Railway Policy Proof",
            "Reviewing $679.99 loop + $160.00 overprovisioned totals and verifying the updated $50.00 policy.",
        )
        smooth_scroll(page, 650, dwell_s=2.6)
        raw_toggle = page.locator("summary:has-text('View Raw Brief')")
        if raw_toggle.is_visible():
            cur.click(page, raw_toggle, post_delay_s=2.2)
            smooth_scroll(page, 950, dwell_s=2.2)

        smooth_scroll(page, 420, dwell_s=1.4)
        cur.click(page, page.locator("a:has-text('View Updated Policy')").first, post_delay_s=2.8)
        page.wait_for_selector("text=Budget & RPM Cap", timeout=15000)
        time.sleep(2.4)

        # Arm Loop Breaker live on northstar-support so inline 429/403 blocks record saved_usd
        cur.click(page, page.locator(".react-flow__node:has-text('Loop Breaker (429)')").first, post_delay_s=1.2)
        breaker_cb = page.locator("input[type='checkbox']").first
        if breaker_cb.is_visible() and not breaker_cb.is_checked():
            cur.click(page, breaker_cb, post_delay_s=0.7)
            cur.click(page, page.locator("button:has-text('Save Node')").first, post_delay_s=1.4)
        close_node_btn = page.locator("button:has-text('Close')").first
        if close_node_btn.is_visible():
            cur.click(page, close_node_btn, post_delay_s=0.8)

        # Final Proof — Trigger Protected Burst & Verify Blocked Inline Savings > $0
        page.goto(DEMO_APP_URL, wait_until="domcontentloaded", timeout=15000)
        page.wait_for_selector("#runLoopSimBtn", timeout=10000)
        set_caption(
            "Live Proof",
            "Verify Inline Blocks & Real Savings",
            "With Loop Breaker armed, retries #4-#5 block (429) and off-scope prompts block (403), recording saved USD.",
        )
        cur.type_slowly(page, page.locator("#virtualKey"), northstar_key)
        cur.click(page, page.locator("#runLoopSimBtn"), post_delay_s=3.5)
        cur.click(page, page.locator("button:has-text('Send Off-Scope Prompt')").first, post_delay_s=2.5)
        time.sleep(2.0)

        page.goto(FRONTEND_URL, wait_until="networkidle", timeout=30000)
        page.wait_for_selector("h1:has-text('Your agents')", timeout=15000)
        set_caption(
            "Verified",
            "Inline Savings Confirmed on Dashboard",
            "Blocked Inline (24h) now reflects live 429/403 savings alongside the $851.91 fleet total.",
        )
        blocked_kpi = page.locator("section[aria-label='Fleet summary'] :has-text('Blocked Inline')").first
        if blocked_kpi.is_visible():
            cur.hover(page, blocked_kpi, duration_s=0.7)
        time.sleep(3.5)
        page.evaluate("() => window.__bbHideCaption && window.__bbHideCaption()")
        time.sleep(0.5)

        elapsed_s = time.monotonic() - t_start
        video_path = page.video.path()
        ctx.close()
        browser.close()
        print(f"CONSOLE_ERRORS: {len(console_errors)} {console_errors}", flush=True)
        print(f"DEMO_RECORDED_OK: {video_path} (elapsed={elapsed_s:.1f}s)", flush=True)


if __name__ == "__main__":
    main()
