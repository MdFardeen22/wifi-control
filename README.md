# Wi-Fi Admin Panel

A full-stack, real-data-only Wi-Fi admin dashboard built with **React + Vite + TypeScript + Tailwind CSS + Framer Motion + Lucide React** and a local **Python Flask** backend (`http://127.0.0.1:5000`).

It connects directly to your router admin panel (`http://192.168.1.1/cgi-bin/login_advance.cgi`) with automatic **MD5 challenge-response login** (`requests`) and an optional **Playwright** headless browser fallback for JS-rendered firmware pages. If router scraping fails or credentials aren't configured yet, it falls back to a real **local subnet ARP scan** (`scapy` active sweep, then OS `arp -a` cache) and clearly labels `"source": "arp"`.

> **No mock or demo data:** If the backend is offline or router authentication fails, the UI displays an explicit empty/error state with actionable recovery instructions.

---

## Project Structure

```text
wifi-tracking/
├── backend/
│   ├── app.py              # Flask API server on http://127.0.0.1:5000
│   ├── router_scraper.py   # Router login_advance.cgi scraper (requests + Playwright)
│   ├── arp_scanner.py      # Scapy ARP sweep + OS ARP cache + OUI vendor lookup
│   ├── requirements.txt    # Python dependencies
│   └── .env.example        # Environment template (copy to backend/.env)
├── src/
│   ├── components/         # Header, KpiCards, DeviceTable, ActivityLog, Modals, etc.
│   ├── hooks/
│   │   └── useNetworkData.ts
│   ├── types/
│   │   └── network.ts
│   ├── utils/              # localStorage nicknames/theme + CSV export
│   ├── App.tsx
│   ├── index.css
│   └── main.tsx
├── vite.config.ts          # Proxies /api -> http://127.0.0.1:5000 (no CORS issues)
└── package.json
```

---

## 1. Backend Setup (Python Flask)

Create a virtual environment and install all backend dependencies:

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate   # On Windows PowerShell: .venv\Scripts\Activate.ps1

pip install flask flask-cors requests beautifulsoup4 lxml python-dotenv scapy mac-vendor-lookup playwright
```

*(Or install from the requirements file: `pip install -r requirements.txt`)*

### Optional: Install Chromium for Playwright fallback

If your specific router ONT model renders its connected-device table via JavaScript or iframes, install Playwright's Chromium binary:

```bash
playwright install chromium
```

### Optional: Configure Router Credentials via `.env`

```bash
cp .env.example .env
```

Edit `backend/.env` with your router sticker credentials (this file is ignored by `.gitignore` — **never commit passwords**):

```env
ROUTER_IP=192.168.1.1
ROUTER_LOGIN_PATH=/cgi-bin/login_advance.cgi
ROUTER_USERNAME=admin
ROUTER_PASSWORD=your_router_password
ROUTER_SUBNET=192.168.1.1/24
ROUTER_TIMEOUT=8
ENABLE_PLAYWRIGHT_FALLBACK=true
```

You can also skip editing `.env` and enter credentials in the UI's **Settings** modal — they are stored strictly in backend RAM for the current session.

---

## 2. Frontend Setup (React + Vite)

From the project root:

```bash
npm install
```

---

## 3. Running Both Servers Concurrently

### Option A: Two terminal tabs (recommended)

**Terminal 1 — Backend API (`http://127.0.0.1:5000`):**

```bash
source backend/.venv/bin/activate
python3 backend/app.py
```

> **Note on Scapy active ARP sweeps:** Raw socket ARP broadcasts require elevated privileges. If you want active `scapy` sweeps (instead of the OS `arp -a` fallback), run the backend with `sudo backend/.venv/bin/python backend/app.py` (macOS/Linux) or from an Administrator terminal (Windows).

**Terminal 2 — Frontend Dev Server (`http://localhost:5173`):**

```bash
npm run dev
```

### Option B: Single shell command (macOS / Linux)

```bash
(backend/.venv/bin/python backend/app.py & npm run dev)
```

Then open **http://localhost:5173** in your browser. Vite automatically proxies every `/api/*` request to `http://127.0.0.1:5000`.

---

## Backend API Endpoints

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/api/health` | Backend health, last scan timestamp, credentials status, and installed capabilities (`scapy`, `playwright`, `mac-vendor-lookup`). |
| `GET` | `/api/config` | Returns non-secret router settings (never returns the password). |
| `POST` | `/api/config` | Saves router IP, login path, username, password, subnet, and timeout in RAM. Set `"testConnection": true` to verify login immediately. |
| `GET` | `/api/devices` | Scrapes connected devices directly from the router (`"source": "router"`). Falls back to local subnet ARP (`"source": "arp"`) if router scraping fails or returns no clients. |
| `POST` | `/api/devices/block` | Hook to toggle MAC `block` / `unblock` / `pause` / `resume`. Returns an honest `501` response with `detectedForms` when your router firmware requires model-specific form fields or CSRF tokens. |

---

## Features & Behavior Notes

- **Live Auto-Refresh:** Automatically rescans every 15 seconds with a live countdown and progress bar, plus a manual **Scan Now** button with rotating pulse animation.
- **Real-Time Join / Leave Activity Log:** Diffs MAC addresses between consecutive scans to record when devices join or disconnect.
- **Editable Nicknames:** Click any device name (or edit inside **Details**) to save a friendly nickname in `localStorage`.
- **Band & Signal Transparency:** When connected via ARP fallback, band shows as `Unknown` and signal shows as `N/A` because ARP cannot measure Wi-Fi band or RSSI. Log in to the router in **Settings** for full `5GHz` / `2.4GHz` / `LAN` and `dBm` reporting (depending on your router firmware).
- **MAC Block / Pause Hook:** Clicking **Block** or **Pause** calls `POST /api/devices/block` without fabricating local block states. If your router model uses a custom MAC-filter form, any detected form endpoints and field names appear in **Details** so you can wire them into `toggle_mac_block_on_router()` inside `backend/router_scraper.py`.
- **CSV Export:** Exports the currently displayed/filtered device list with timestamps.
