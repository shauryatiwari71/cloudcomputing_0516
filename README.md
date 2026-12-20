# ☁️ CloudWise — Cloud Recommendation, Cost Optimization & Auto-Scaling Simulator

> **Cloud Hackathon 2026** — Model real 24-hour workload traffic, compare cloud pricing models in INR, simulate **Fixed Peak vs. Reactive vs. Predictive** auto-scaling, and share live scenario reports.

---

## ✨ Key Features

1. **Workload Modeler & Presets**
   - Configure active users, storage (GB), monthly data transfer (GB), target CPU utilization (`50%–90%`), OS-level control, and on-campus residency.
   - Instant presets: **College ERP**, **Food Delivery**, **Exam Results Spike**, **Steady B2B SaaS**, or custom 24-hour comma-separated RPS traffic with a live SVG sparkline preview.

2. **Cloud Recommendation & FinOps Insights**
   - Recommends **Service Model** (`IaaS` / `PaaS`), **Deployment Model** (`Public Cloud` / `Private Cloud` with Hybrid Bursting advice), and right-sized instance tier (`Small` / `Medium` / `Large`).
   - Generates dynamic **FinOps recommendations** (Reserved Instances, Predictive Auto-Scaling, CDN egress reduction, Cold Storage tiering) and **Green Cloud CO₂ savings** estimates.

3. **Monthly Cost Comparison & 36-Month Break-Even**
   - Transparent INR comparison across **IaaS On-Demand**, **IaaS Reserved (1-Yr)**, **IaaS Auto-Scaled**, **PaaS**, **SaaS**, and **On-Premise** (compute + storage `₹2/GB` + transfer `₹5/GB`).
   - Includes a **36-month Cloud vs. On-Premise break-even chart** and a **Multi-Cloud Provider Lens** (AWS, Azure, GCP, Indian Sovereign Cloud).

4. **24-Hour Auto-Scaling Simulator**
   - Side-by-side policy simulator comparing:
     - **Fixed Peak** (0 breaches, highest cost & waste)
     - **Reactive** (1-hour scaling lag — reveals realistic SLA breach risk)
     - **Predictive** (look-ahead scaling — eliminates SLA breaches while retaining elastic savings)
   - Interactive SVG chart with hover tooltips, hourly table highlighting breaches, and **CSV export**.

5. **Saved Scenarios, Shareable Links & Comparison**
   - Save, load, delete, and compare any two scenarios side by side with cost delta and SLA reliability metrics.
   - Generates shareable report pages at `/scenario.html?id=<id>` (and `/scenario/<id>`).
   - **One-click Demo Seed** button populates 3 ready-to-pitch scenarios for hackathon judges.
   - Built-in **Print PDF** stylesheet and **JSON Report Export**.

6. **Zero-Fragility Persistence**
   - Runs **zero-dependency** out of the box using Node.js built-ins and automatic local JSON storage (`data/scenarios.json`).
   - Automatically connects to **Supabase Postgres** when `.env` contains `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` (or `SUPABASE_ANON_KEY` / `SUPABASE_KEY`).

---

## 🗂 Project Structure

```text
CloudWise/
├── server.js              # Node HTTP server (static files, REST API, Supabase + local fallback)
├── package.json           # Scripts (start, dev) and optional Supabase/dotenv dependencies
├── .env.example           # Environment template for PORT & Supabase keys
├── supabase-schema.sql    # SQL to initialize the scenarios table in Supabase
├── README.md              # Hackathon setup, API docs, and demo script
└── public/
    ├── index.html         # Main interactive CloudWise dashboard
    ├── scenario.html      # Shareable scenario report viewer
    ├── optimizer.js       # Shared UMD optimization engine (used by both Node & browser)
    ├── app.js             # Frontend controller, SVG charts, tooltips, exports
    └── styles.css         # Responsive light/dark theme + print report stylesheet
```

---

## 🚀 Quick Start

```bash
cd C:\Users\tshau\.gemini\antigravity\scratch\CloudWise
npm start
```

Open **http://localhost:3000** in your browser.

*(Optional: enable Supabase cloud persistence)*
1. Run `supabase-schema.sql` in your Supabase SQL Editor.
2. Install packages: `npm install`
3. Copy `.env.example` to `.env` and fill in `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` (or `SUPABASE_ANON_KEY`).
4. Restart with `npm start` — the navbar status pill switches automatically from **Live · Local Store** to **Live · Supabase**.

---

## 🔌 REST API Endpoints

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/health` | Returns server status, active storage mode (`supabase` / `local-file`), and scenario count |
| `POST` | `/api/estimate` | Validates workload payload and returns full cost, recommendation, break-even, and scaling simulation JSON |
| `GET` | `/api/scenarios` | Lists all saved scenarios (newest first) |
| `POST` | `/api/scenarios` | Saves a scenario and returns `scenario` + `shareUrl` |
| `GET` | `/api/scenarios/:id` | Fetches a single scenario enriched with full `analysis` payload |
| `DELETE` | `/api/scenarios/:id` | Deletes a scenario by ID |
| `POST` | `/api/demo/seed` | Seeds 3 demo scenarios (skips duplicates by name) |

---

## 🎤 2-Minute Hackathon Demo Script

1. **Hook (15s):** Show the hero KPIs and explain why static peak provisioning wastes cloud budget while naive reactive autoscaling causes SLA breaches.
2. **Workload Preset (25s):** Click **📈 Exam Results Spike** — watch all charts, FinOps insights, and the 36-month break-even curve update instantly.
3. **Reactive vs. Predictive (40s):** In Section 4, click **Reactive** (point out red SLA breach bars & breach hours) → switch to **Predictive** (breaches drop to `0 hrs` while keeping big monthly savings & CO₂ reduction). Hover bars to show the live tooltip.
4. **Save, Share & Compare (40s):** Click **Load Demo Scenarios**, open a **Shareable View** (`scenario.html?id=...`) in a new tab, then jump to **Compare** to benchmark cost & SLA delta side by side. Finish by clicking **Print PDF** to show export readiness.
