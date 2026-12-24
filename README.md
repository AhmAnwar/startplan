# StartPlan

**Planning and Delay Analysis Software** · *برنامج التخطيط وتحليل التأخيرات*

An offline-first, single-user Construction Project Planning, Scheduling, Cost Control, and Delay Analysis web application inspired by **Primavera P6** and **Microsoft Project**. Built with **React 19, TypeScript (Strict), Vite, Tailwind CSS v4, Zustand, Dexie.js (IndexedDB), and Recharts**.

---

## Key Features

- **CPM Scheduling Engine:** Multi-level WBS with auto-rollups, `FS / SS / FF / SF` dependencies with positive Lag and negative Lead, Forward/Backward pass (`ES/EF/LS/LF/TF/FF`), Critical Path highlighting, and cycle detection.
- **Custom Work Calendars:** Configurable workweeks (MENA Fri–Sat, Sat–Sun, 6-day, 7-day), daily working hours, public holidays, and per-activity calendar overrides.
- **Synchronized WBS Grid & RTL-Aware SVG Gantt Chart:** Inline editing, drag-to-move/resize bars, orthogonal dependency arrows, baseline comparison bars, Data Date line, and Day/Week/Month/Quarter zoom.
- **Cost Control, Multi-Currency & EVM:** Labor, Equipment, Material, and Fixed Cost resources, editable FX rates converted to Base Currency, named Baselines, full EVM KPIs (`BAC, PV, EV, AC, SV, CV, SPI, CPI, EAC, ETC, VAC, TCPI`), S-Curve, and Cash Flow Histogram.
- **Schedule Comparison & Update Audit:** Compare Current vs. Active Baseline or upload two Primavera P6 `.xer` files side-by-side to audit date slips, critical flips, logic changes, and cost deltas (`.xlsx` & AR/EN PDF export).
- **Resource Leveling & Over-Allocation Histogram:** Daily demand analysis for Labor, Equipment, and Material with deterministic `within_float` and `allow_slip` modes, non-destructive preview, and Undo/Redo apply.
- **Time Impact Analysis (TIA) & Delay Claims:** Non-destructive fragnet injection, sequential window cumulative EOT attribution, delay responsibility breakdown, and `.xlsx` / AR/EN PDF claim reports.
- **Interoperability:** Pure TypeScript Primavera P6 (`.xer`) and Microsoft Project (`MSPDI .xml`) import/export, multi-sheet Excel (`.xlsx`), offline Arabic PDF reports (`NotoSansArabic-Regular.ttf`), and versioned JSON Backup/Restore (v1/v2).
- **Bilingual & Themeable:** Instant **Arabic (RTL)** / **English (LTR)** switcher and **Light / Dark** modes with Undo/Redo (`Ctrl+Z` / `Ctrl+Y`).

---

## Local Development

```bash
npm install
npm run dev      # Start local dev server (http://127.0.0.1:5173)
npm test         # Run Vitest unit & integration test suite (45 tests)
npm run build    # TypeScript strict check + production bundle
npm run preview  # Preview production build locally
```

## Privacy

All project data is stored locally inside your browser's **IndexedDB (`StartPlanDB`)**. Nothing is sent to any external server.
