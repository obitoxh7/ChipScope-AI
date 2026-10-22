# ChipScope AI offline submission kit

Read this index first. The four numbered documents describe the accepted **Build 7.1** implementation: architecture/VLSI foundations, a B.Tech report draft, exactly 15 viva slide outlines with one three-minute demonstration, and exactly 50 interview Q&As. They include optional source-backed LEF placement boxes, captured QoR and read-only ECO investigation candidates. This is a documentation-only update; no application, frozen release or historical verification record was changed.

Recommended reading order:

1. [Code and VLSI walkthrough](1_COMPLETE_CODE_AND_VLSI_WALKTHROUGH.md): learn actual modules, evidence flow and debugging.
2. [B.Tech report draft](2_BTECH_FINAL_PROJECT_REPORT.md): adapt institution/title/signature details while preserving evidence limits.
3. [15 slides and three-minute demo](3_VIVA_PPT_SLIDES_AND_DEMO_SCRIPT.md): rehearse genuine screens and the backup plan.
4. [50 interview Q&As](4_TOP_50_VLSI_INTERVIEW_QA.md): defend the engineering concepts and limitations.
5. [Build 7.1 documentation verification](#build-71-documentation-verification): current evidence map, corrections, checks and known viewer/export scope limits, below in this index.
6. [Historical Build 7 verification](VERIFICATION.md): preserved unchanged; its older release, test counts and performance experiment are historical.

Current application/package source: `3558355defb5c075a017b231ebfebb04ee7e6448`, branch `build7.1-physical-hardening`; geometry commit `67dac71e4beaa7aec7aa66469c2e31005f6748bf`. Repository: `C:\Users\Sai Naveen\OneDrive\Desktop\New folder\chipscopeai`. The documentation working tree may contain only the intended Markdown changes listed in the new verification note; these do not change the frozen package's source commit.

Latest verified release: [Build 7.1](../../release/offline-local-20261022/build-7.1/README.md), manifest SHA-256 `617349b93227ffe79fc453f1a48558cf0433575108e3e9bcd259098faeea006c`, 15 payloads / 6,652,486 bytes. Its accepted records report 964 passing tests, actual Windows CMD/Chromium acceptance and 3,054 protected files unchanged. Those are historical observations checked against the retained records, not tests rerun during this documentation review. See the [accepted engineering report](../../.verification/build7.1-20261022/REPORT.md).

Protected earlier releases remain `release/offline-local-20261022/build-7`, `release/offline-local-20261019/build-6` and `release/offline-local-20261016/build-5`. Build 6's 895 tests and Build 7's 941 tests belong to their respective historical handovers. Their source commits, manifests and preservation counts are not the latest Build 7.1 results.

Accepted Build 6 features: authenticated capture ingestion/retrieval; source-bound investigation previews and Markdown; deterministic Evidence Graph; durable authenticated Engineering Memory with historical export; verified rectangular DEF DIEAREA; full placement-origin Canvas; source master/orientation/naming evidence; reported instance-origin Manhattan span and explicit coverage matrix.

Actual flow and entry points: `server.ts` → `server/security.ts` → `server/ingestion.ts` / `server/registeredReportCapture.ts` → `src/lib/parser.ts` / `src/lib/reportAdapters.ts` / `src/lib/spatialEvidence.ts` → `server/fileReportRepository.ts` → `src/lib/reportIngestionClient.ts` → `src/components/ImportedCaptureView.tsx`. Graph: `src/lib/engineering/captureGraph.ts`. Preview: `server/phase5Evidence.ts`, `src/components/HistoricalInvestigationPreview.tsx`. Memory: `server/investigationMemory.ts`, `server/investigationStore.ts`, `src/components/InvestigationMemory.tsx`. Physical metadata: `server/physicalSnapshot.ts`, `src/lib/defPhysicalSnapshot.ts`, `src/lib/defCellMasters.ts`. Viewer: `src/components/PhysicalExplorer.tsx`. Export: `src/lib/evidenceMarkdown.ts`, `src/lib/investigationMarkdown.ts`.

Start/recover: keep the existing Node 24 installation, matching dependencies/lockfile, registered inputs and intact private profile. Double-click `release/offline-local-20261022/build-7.1/launch_chipscope_demo.cmd`, open `http://127.0.0.1:3000`, then Report Explorer → Load saved capture. Load verified DEF physical evidence; select “Verified LEF placement boxes + origins” for purple placement rectangles, or “Reported origins” for the original view. Type `STOP` and Enter in the owning terminal to shut down. Never replace an integrity key, edit saved JSON, regenerate original reports or overwrite a release to bypass refusal. An older Build 7/6 fallback does not demonstrate the new LEF layer; use clearly labelled recorded Build 7.1 evidence for that feature.

Engineering limits: source-backed LEF SIZE placement boxes are available only through the additive verified geometry layer. They are distinct from origin markers, pins, obstructions and routed wires. Core, parsed SPEF, classified cell/net delay split, characterized drive and validated ECO outcomes remain unavailable. Clock/data traversal is not fully classified. Congestion associations remain noncausal. Diagnostic TCL is `BLOCKED_COMPATIBILITY_VALIDATION`; external AI and native EDA execution stay disabled.

**Known implementation caveat:** the older coverage matrix and current Markdown exporter still label footprints/dimensions unavailable; they were not extended with the viewer's optional geometry. The existing graph and QoR rankings also retain origin-based semantics. Read the separate LEF source/count panel and instance inspector for the new capability. Historical Memory exports do not acquire current geometry. The four documents explain this distinction; this review does not fix executable code.

## Build 7.1 documentation verification

Review date: 22 October 2026. Scope: existing source and accepted records were read; only this README and the four numbered Markdown files were edited in place. No release was rebuilt, no tests/native tools/browser application were launched, and no credentials, genuine captures or historical verification records were edited. The historical VERIFICATION.md remains byte-for-byte unchanged. The five authorized documentation updates are intentionally exempt from the older release-time documentation hashes; this is not a claim that those older hashes still match edited documents.

**Review finding:** the documents distinguish the supported geometry layer from the unchanged older projections. A pre-existing application inconsistency remains: coverage/export footprint-unavailable labels coexist with available viewer geometry. Consequently this review does not issue an unqualified “all application views are consistent” verdict. Fixing that inconsistency would require a separately scoped application change, which is outside this documentation-only task.

### Edited files and corrections

| File | Corrections made |
|---|---|
| [1_COMPLETE_CODE_AND_VLSI_WALKTHROUGH.md](1_COMPLETE_CODE_AND_VLSI_WALKTHROUGH.md) | Added actual LEF/source/footprint modules and data flow; bounded parsing, dimensions/DBU, orientation semantics, two distinct associations, graph-versus-projection identities, QoR calculations, authenticated Memory, current launcher and recovery, and legacy coverage/export limits. |
| [2_BTECH_FINAL_PROJECT_REPORT.md](2_BTECH_FINAL_PROJECT_REPORT.md) | Updated abstract/objectives, method, genuine geometry evidence, testing, current performance, source/release identity, limitations and future roadmap. Preserved theory, witness/group results, historical measurements with explicit labels, and academic title fields for the student. |
| [3_VIVA_PPT_SLIDES_AND_DEMO_SCRIPT.md](3_VIVA_PPT_SLIDES_AND_DEMO_SCRIPT.md) | Retained exactly 15 outlines, each with content, visual, notes and examiner question. Updated geometry/verification/performance, one continuous 180-second script and an honest recorded-evidence/older-release backup. No PowerPoint file or footprint-mode screenshot was invented. |
| [4_TOP_50_VLSI_INTERVIEW_QA.md](4_TOP_50_VLSI_INTERVIEW_QA.md) | Retained exactly 50 substantive numbered answers. Corrected LEF/DEF orientation, geometry availability, overlap/graph scope, measurement interpretation and implemented-versus-future capabilities; preserved STA/physical-design background. |
| [README.md](README.md) | Updated current package/source identity, launch/fallback, explicit evidence links, this review record and known implementation discrepancy. No duplicate numbered documents or renamed files were created. |

### Accepted evidence checked in place

Paths below are repository-relative and clickable from this offline index.

| Claim | Existing supporting record |
|---|---|
| Build 7.1 release verdict, scope and source commits | [REPORT.md](../../.verification/build7.1-20261022/REPORT.md), [FINAL.json](../../.verification/build7.1-20261022/FINAL.json), [recorded gate diagnoses](../../.verification/build7.1-20261022/GATES.md) |
| Exact package file list/sizes/checksums and source commit | [release manifest](../../release/offline-local-20261022/build-7.1/release-manifest.json), [accepted integrity result](../../.verification/build7.1-20261022/release-integrity.json) |
| 964/964 reported tests, zero failures/skips, 256.686 s | [full-3.log](../../.verification/build7.1-20261022/full-3.log), [exit status](../../.verification/build7.1-20261022/full-3-exit.json) |
| 37/37 focused geometry/ECO/snapshot tests | [geometry-1.log](../../.verification/build7.1-20261022/geometry-1.log), [exit status](../../.verification/build7.1-20261022/geometry-1-exit.json), [geometry test source](../../tests/lef-geometry.test.ts) |
| TypeScript and actual package compilation passed | [typecheck exit](../../.verification/build7.1-20261022/typecheck-2-exit.json), [package-build exit](../../.verification/build7.1-20261022/package-build-1-exit.json) |
| Actual CMD/PowerShell/Chrome application, owned loopback, STOP/restart and no recorded browser errors/external requests | [packaged acceptance](../../.verification/build7.1-20261022/packaged-1/acceptance.json), [final result](../../.verification/build7.1-20261022/packaged-1/result.json), [runner exit](../../.verification/build7.1-20261022/package-browser-1-exit.json) |
| Pinned LEF identity, 21,297 boxes, 54/95 distinct association records and optional-response fallback | [geometry acceptance](../../.verification/build7.1-20261022/packaged-1/geometry-acceptance.json), [fallback scope](../../.verification/build7.1-20261022/packaged-1/geometry-fallback.json), [technology source note](../../data/technology/sky130hd/SOURCE.md), [LEF source](../../data/technology/sky130hd/sky130_fd_sc_hd_merged.lef) |
| Path 226 and Path 101 outcomes, captured QoR/ECO | [Path 226 Markdown](../../.verification/build7.1-20261022/packaged-1/path226.md), [Path 101 Markdown](../../.verification/build7.1-20261022/packaged-1/path101.md), [profiler UI record](../../.verification/build7.1-20261022/packaged-1/profiler-ui.json), [candidate record](../../.verification/build7.1-20261022/packaged-1/candidates226-ui.json) |
| Repeated performance and its limitations | [compact measurements](../../.verification/build7.1-20261022/performance-compact.json), [phase summary](../../.verification/build7.1-20261022/phase-summary.json), [baseline raw trial](../../.verification/build7.1-20261022/phase-profile-before-2/trial-2.json), [candidate raw trial](../../.verification/build7.1-20261022/phase-profile-after-1/trial-2.json) |
| Existing origin-mode/memory screenshots for backup | [all origins](../../.verification/build7.1-20261022/packaged-1/all-origins.png), [memory](../../.verification/build7.1-20261022/packaged-1/memory.png) |
| Pre-existing coverage/export limitations | [coverage source](../../src/lib/physicalCoverage.ts), [current Markdown exporter](../../src/lib/evidenceMarkdown.ts), [historical exporter](../../src/lib/investigationMarkdown.ts), [unchanged graph source](../../src/lib/engineering/captureGraph.ts) |

The Build 7.1 release recorded 3,054 protected files unchanged at that time. This documentation review separately snapshots all tracked non-edited files, existing release/verification/capture/fixture trees and historical protection entries, excluding only the five explicitly authorized Markdown targets. It compares SHA-256 and sizes before and after edits, and checks release manifests without invoking builders or launchers. This distinction preserves historical truth while allowing the requested documentation updates.

### Current performance facts

Three-trial instrumented medians are 0.233 → 0.240 s origin pan/zoom, 0.315 → 0.258 s path-switch pair, 2.626 → 2.435 s cold restore and 2.541 → 2.020 s warm restore. Footprint-mode pan/zoom median is 0.335 s. The first baseline trial may overlap a short focused test; the retained medians are descriptive and do not isolate a new optimization. No new optimization or worker was accepted. Origin pan/zoom was slightly slower, and reload differences are not attributed to Canvas. There is no 60 FPS, memory-reduction, universal under-three-second reload or 6.4-to-3.4-second speedup claim. The thesis retains older Build 6/7 experiments only as labelled historical context.

### Documentation checks and Git state

The read-only validation pass checked document structure, repository references, local links/anchors, balanced diagram/code fences, demo timing, source/evidence consistency, protected hashes and documentation-only Git scope. Remote websites are retained background references; this offline review does not claim fresh network availability checks.

| Check performed for this documentation review | Result |
|---|---|
| Four substantive documents | All present; walkthrough 30,509 bytes, thesis 28,700 bytes, slides/demo 15,825 bytes, interview guide 29,791 bytes |
| Slide outlines and required fields | Exactly 15, numbered 1–15; each has content, visual, speaking notes and an examiner question |
| Interview questions/answers | Exactly 50, numbered 1–50; exactly 50 answer blocks, minimum 45 words per answer |
| Live demonstration | One script, 10 continuous non-overlapping intervals covering 0:00–3:00 (180 seconds), with backup strategy |
| Local Markdown references | 52 relative links/anchors resolve, including retained historical appendix links |
| Repository path references | 51 distinct referenced paths resolve to actual files/directories |
| Frozen release integrity | All 8 existing release manifests and their 98 listed payloads verified against recorded sizes/SHA-256; Build 7.1 manifest hash matches the value above |
| Before/after preservation | 4,230 non-edited files compared by size/SHA-256, zero changed or missing; includes executable sources, releases, evidence, captured originals, existing keys and historical VERIFICATION.md |
| Build 7.1 numerical claims | Full-suite exit/log, package acceptance/exit, LEF/fallback records and current performance JSON checked in place; no new application/test/performance execution |
| Git scope | Exactly five intended Markdown modifications in this directory; no staged changes, new files, renamed files or executable/release changes |
| Diff formatting | `git diff --check` passes; changed slide-field breaks use explicit paragraph separation without trailing whitespace |

Final Git state for this review: branch `build7.1-physical-hardening`, HEAD `3558355defb5c075a017b231ebfebb04ee7e6448`; the five documentation edits remain **unstaged for review**. No new commit was created. The accepted package remains bound to that original source commit, and historical Build 7 stays at `7b450f7`. Structure/reference/integrity checks pass; the known application coverage/export label discrepancy above remains explicitly disclosed, not repaired or hidden by a documentation-success claim.
