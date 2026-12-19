# Northstar Desk AI (Sample External Company App)

A standalone external customer-support app that routes its LLM calls through **BurnBrake** (`/proxy/v1/chat/completions`) so you can demonstrate live circuit breaking, purpose enforcement (`403 OFF_SCOPE`), auto-downgrade, and real-time BurnBrake Console telemetry side-by-side.

## How to Run Side-by-Side

1. Start BurnBrake backend + frontend (`..\start.bat`) or open your deployed Vercel + Render URLs.
2. In **BurnBrake Console** (`/console`):
   - Store a provider key (Step 1)
   - Register an agent (e.g. `support-bot`) with `Allowed purpose: Customer support ticket triage` (Step 2)
   - Issue a `bb_live_...` virtual key (Step 3)
3. Serve this folder (or open `index.html` directly in your browser):
   ```powershell
   cd demo-company
   python -m http.server 4000
   ```
   Open `http://localhost:4000`, paste your BurnBrake Proxy URL and `bb_live_...` key, and trigger **Normal Triage**, **5x Retry Loop (429)**, and **Off-Scope Misuse (403)** while watching BurnBrake Console update live.
