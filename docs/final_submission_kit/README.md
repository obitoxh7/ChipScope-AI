# ChipScope AI offline submission kit

Read this index first. The four substantive numbered documents teach the actual code/VLSI concepts, provide a defensible report draft, outline 15 viva slides and a three-minute demonstration, and supply exactly 50 interview Q&As. Build 7 source gates for QoR, read-only candidates, typed TCL refusal and measured minimap caching have passed. Final release/launcher/regression evidence is recorded in VERIFICATION.md; a source-gate pass alone is not packaged-release acceptance.

Recommended reading order:

1. [Code and VLSI walkthrough](1_COMPLETE_CODE_AND_VLSI_WALKTHROUGH.md): learn actual modules, evidence flow and debugging.
2. [B.Tech report draft](2_BTECH_FINAL_PROJECT_REPORT.md): adapt institution/title/signature details while preserving evidence limits.
3. [15 slides and three-minute demo](3_VIVA_PPT_SLIDES_AND_DEMO_SCRIPT.md): rehearse genuine screens and the backup plan.
4. [50 interview Q&As](4_TOP_50_VLSI_INTERVIEW_QA.md): defend the engineering concepts and limitations.
5. [Final verification](VERIFICATION.md): actual source/release commits, tests, manifest, performance and launcher/recovery evidence.

Verified starting point on 22 October 2026: repository `C:\Users\Sai Naveen\OneDrive\Desktop\New folder\chipscopeai`; source commit `4a07e05d51bd0d97e4208c903f71d167ee11a1d2`, originally on `build6-integration-20261018`; isolated current branch `build7-bottleneck-qor`.

Frozen releases: `release/offline-local-20261019/build-6` (manifest SHA-256 `f5e54657e7f8eb7bb06d3d9bc8cae63d101b778118d69c295a71692a5966b2d3`) and `release/offline-local-20261016/build-5`. Requested Build 7 destination is `release/offline-local-20261022/build-7`. Gate 0 independently rechecked the original 1,803 files, both release manifests/payloads, and recorded 2,538 existing protected files / 1,404,534,173 bytes. Git was clean at the starting commit. Build 6's retained verification reports 895 tests, 40 foundation checks, 46 post-remediation checks, TypeScript/build and actual packaged CMD/Chromium acceptance; these are historical results until rerun for Build 7.

Accepted Build 6 features: authenticated capture ingestion/retrieval; source-bound investigation previews and Markdown; deterministic Evidence Graph; durable authenticated Engineering Memory with historical export; verified rectangular DEF DIEAREA; full placement-origin Canvas; source master/orientation/naming evidence; reported instance-origin Manhattan span and explicit coverage matrix.

Actual flow and entry points: `server.ts` → `server/security.ts` → `server/ingestion.ts` / `server/registeredReportCapture.ts` → `src/lib/parser.ts` / `src/lib/reportAdapters.ts` / `src/lib/spatialEvidence.ts` → `server/fileReportRepository.ts` → `src/lib/reportIngestionClient.ts` → `src/components/ImportedCaptureView.tsx`. Graph: `src/lib/engineering/captureGraph.ts`. Preview: `server/phase5Evidence.ts`, `src/components/HistoricalInvestigationPreview.tsx`. Memory: `server/investigationMemory.ts`, `server/investigationStore.ts`, `src/components/InvestigationMemory.tsx`. Physical metadata: `server/physicalSnapshot.ts`, `src/lib/defPhysicalSnapshot.ts`, `src/lib/defCellMasters.ts`. Viewer: `src/components/PhysicalExplorer.tsx`. Export: `src/lib/evidenceMarkdown.ts`, `src/lib/investigationMarkdown.ts`.

Recovery/demo fallback: keep the existing Node 24 installation, matching dependencies/lockfile, registered input files and intact private profile. Double-click the frozen Build 6 `launch_chipscope_demo.cmd`, open `http://127.0.0.1:3000`, then Report Explorer → Load saved capture. Type `STOP` and Enter in its owning terminal to shut down. Do not replace a missing integrity key, edit saved JSON, regenerate original reports, or overwrite a release. Use `.verification/build6-20261018/REPORT.md` for the accepted Build 6 handover. Build 7 progress/evidence is recorded in `.verification/build7-20261022/`.

Engineering limits: placement markers are origins, not cell footprints. Dashed paths and origin spans are not routed wires or pin distances. Clock/data traversal is not fully classified. Congestion associations are geometric and non-causal. Core, footprints, routed geometry, SPEF, cell/net delay split, characterized drive and validated ECO outcomes are unavailable. Diagnostic TCL is `BLOCKED_COMPATIBILITY_VALIDATION`; external AI and native EDA execution remain disabled in the offline release.
