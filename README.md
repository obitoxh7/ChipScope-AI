# ChipScope AI

ChipScope AI is a report-evidence application for physical-design investigation. It parses supported text-report summaries locally, preserves source provenance, exposes an evidence graph/digital twin, and clearly separates observed facts, deterministic derivations, AI interpretation, and unavailable external execution.

## Local validation

```powershell
npm ci
npm test
npm run lint
npm run build
$env:AUTH_MODE = 'local'; $env:HOST = '127.0.0.1'; npm run dev
```

Open `http://localhost:3000`. Local mode is loopback-only and does not enable external AI or EDA execution.

## Safety boundaries

- Missing metrics remain unknown; displayed timing paths do not supply global WNS/TNS/signoff values.
- External AI is disabled by default and needs authenticated authorization plus explicit per-tab consent.
- EDA execution routes are intentionally unavailable until an authorized isolated adapter is deployed.
- This repository has no bundled licensed EDA tools, PDK, design database, or signoff validation.

See `CHIPSCOPE_COMPLETION_PLAN.md` for the delivery plan and `CHIPSCOPE_FINAL_STATUS.md` for verified status and limitations.
