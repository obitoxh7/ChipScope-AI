# Build 7 final verification and recovery record

**BUILD7_RELEASE_VERIFIED** — 2026-10-22T10:11:32.637Z. All mandatory source gates, full regression and actual packaged Windows CMD/Chromium acceptance passed. Conditional executable TCL remains blocked by compatibility evidence as permitted by the directive. No native OpenROAD/ORFS flow or generated diagnostic Tcl was run against genuine design data.

## Release, Git and commits

Repository: C:\Users\Sai Naveen\OneDrive\Desktop\New folder\chipscopeai. Development branch: **build7-bottleneck-qor**. Package source commit: **c3b9a6e43a70a29a8ba7f9548ad11f5e77f9c91a**; working tree was clean at build/final checks. A subsequent documentation-only commit may add this final verification appendix; that commit does not change compiled release code. Current final HEAD and exact status are also recorded in the verification area's HANDOVER_STATE.json after that commit.

Accepted commits since verified Build 6:

```text
c3b9a6e Preserve the complete offline study kit and add isolated Build 7 packaging
ced4ca4 Cache static minimap pixels with bounded fallback and resize invalidation
ccb4dc5 Validate diagnostic object serialization and retain explicit TCL refusal
a56249f Add source-bound read-only ECO investigation candidates and exports
6ad0f9d Preserve the offline handover baseline and recovery index
69ad73e Add capture-scoped QoR and deduplicated physical association ranking
```

Frozen Build 6 source branch remains 4a07e05d51bd0d97e4208c903f71d167ee11a1d2. Original build4-stage1 / baseline-build3 refs remain unchanged. Original accepted commits were not rewritten, discarded or force-pushed.

## Feature acceptance matrix

| Capability | Final state | Evidence |
|---|---|---|
| Capture QoR/group breakdown | ACCEPTED | Source header/check scope, finite canonical ns coverage, no unified incomparable scalar; unit/adverse tests and real group selection |
| Physical-instance ranking | ACCEPTED | One association per canonical instance/distinct negative path; stable ranking; bounded search/inspection/path navigation |
| Geometric hotspot priority | ACCEPTED | All 11 identities, separate group counts, full-placement versus failing-path visits, unknown layer/severity, real inspection |
| ECO investigation candidates | ACCEPTED, read-only | Timing/DEF master consistency, lexical variants, repeated occurrences, source-supported top-three origin hops; no replacement/gain/legality claims |
| Current evidence Markdown | ACCEPTED | Selected-path bound QoR/candidate sections; both genuine outcomes; no extra investigation request or stale export |
| Existing graph/memory/physical snapshot | PRESERVED and regression verified | Real navigation, authenticated duplicate/history/export, full origins/die/master/span, refresh/restart |
| Diagnostic TCL policy | ACCEPTED refusal; executable export BLOCKED_COMPATIBILITY_VALIDATION | Literal/metacharacter/Unicode/object-class/injection tests, empty validated-profile registry, script:null and disabled controls |
| Canvas optimization | ACCEPTED with measured limits | Bounded static minimap cache, source/size/DPR invalidation and direct-draw fallback; comparable three-trial workload |
| Core/footprints/routes/SPEF/cell-net split/validated ECO | UNAVAILABLE | No appropriate source-backed contract; no fabricated values |

## Genuine observations

Capture phase2-ibex-grt1-20261002-run3, ibex_core / SKY130HD / tt_025C_1v80: 3 artifacts, 301 supported captured paths, 162 negative, 21,297 placed origins, 1,213 resolved timing-name entries, 165 master names, 11 hotspot identities. DIEAREA [0,0,510555,510555] DBU → [0,0,510.555,510.555] µm at 1000 DBU/µm; units line 5, boundary line 6. Timing-name entries are not automatically unique canonical instances.

| Source group / check | Paths | Negative | Minimum captured ns | Captured negative sum ns |
|---|---:|---:|---:|---:|
| gated clock / clock_gating | 1 | 0 | 2.3991 | 0.0000 |
| asynchronous / recovery | 100 | 0 | 4.0783 | 0.0000 |
| core_clock / setup | 100 | 100 | -1.3749 | -120.5572 |
| vclk_core_clock / setup | 100 | 62 | -1.2292 | -29.0824 |

The unified capture scalar is deliberately PARTIAL/withheld across these different groups/checks. The above sums are not full-design TNS. Ranking includes reported clock traversal and does not classify an electrical bottleneck or root cause.

First five deterministic physical-instance rows from the genuine profile (association frequency, not electrical causality):

| Canonical source instance | Source group | Distinct negative paths | Worst captured ns | Associated-path negative sum ns | DEF line |
|---|---|---:|---:|---:|---:|
| _17071_ | core_clock | 100 | -1.3749 | -120.5572 | 7678 |
| clkbuf_0__05563_ | core_clock | 100 | -1.3749 | -120.5572 | 16136 |
| clkbuf_0_clk_i | core_clock | 100 | -1.3749 | -120.5572 | 16137 |
| clkbuf_1_0__f_clk_i | core_clock | 100 | -1.3749 | -120.5572 | 16139 |
| clkbuf_3_0__f__05563_ | core_clock | 100 | -1.3749 | -120.5572 | 16140 |

All 11 congestion identities in the witness path 226's vclk_core_clock group:

| Region | Distinct negative paths | All associated placed origins | Distinct negative-path visited instances |
|---|---:|---:|---:|
| openroad-tr-line-17 | 1 | 6 | 1 |
| openroad-tr-line-1 | 0 | 7 | 0 |
| openroad-tr-line-13 | 0 | 5 | 0 |
| openroad-tr-line-21 | 0 | 5 | 0 |
| openroad-tr-line-25 | 0 | 5 | 0 |
| openroad-tr-line-29 | 0 | 3 | 0 |
| openroad-tr-line-33 | 0 | 5 | 0 |
| openroad-tr-line-37 | 0 | 3 | 0 |
| openroad-tr-line-41 | 0 | 4 | 0 |
| openroad-tr-line-5 | 0 | 4 | 0 |
| openroad-tr-line-9 | 0 | 7 | 0 |

These boxes retain source provenance and unknown layer/severity. The all-origin column comes from the full unambiguous placed set; the visited column is a different subset. No numeric routing utilization, overflow or detour is inferred.

Native path 226: imported index 125, source 27957–28079, slack −0.5332 ns; geometric association involving _18070_ / DEF line 8677 / openroad-tr-line-17; routing hypothesis INCONCLUSIVE / LOW. Its span retains 32 supported hops and one port gap, supported sum 1404.140 µm. Longest supported hop place4915 → _18068_: (443.44,372.64) → (120.52,418.88) µm, 369.160 µm, DEF lines 19218 → 8675, occurrence first-stage ordinals 48 → 50. No per-stage timing line or routed connection is invented.

Native path 101: imported index 0, source 6059–6253, slack −1.3749 ns; BLOCKED_EVIDENCE / PATH_SPATIAL_ASSOCIATION_UNPROVEN. Its 1875.080 µm reported-origin sum and candidate observations do not turn the blocked diagnosis into causality. Example candidate inspection: clkbuf_0_clk_i, source line 16137; timing/DEF master consistency independently compared to the original saved DEF excerpt.

Capture manifest SHA-256 90cdbe41b1124500d4661103f78e96f79b85ac396ae4c241eb9ade1b90cdf4a2; timing SHA-256 732afce8674bbb07d674e2d8451aca1400ae34ad4db60012ad5a9e24944c0ed1. Original bytes and saved capture records remain unchanged. Historical and graph-local path IDs remain separate from both native/imported indexes.

## Test commands and actual results

Run from the repository using the existing sanitized offline harness and installed tooling. No dependency installation occurred.

| Exact command | Result |
|---|---|
| node .verification/build7-20261022/run.cjs full | **941/941**, zero failures/skips; 225.616 s, all established .test.ts discovered, concurrency 2 |
| node .verification/build7-20261022/run.cjs foundation | **40/40** |
| node .verification/build7-20261022/run.cjs remediation | **46/46** |
| node .verification/build7-20261022/run.cjs profiler | **55/55** focused/affected, profiler-4 |
| node .verification/build7-20261022/run.cjs candidates | **54/54** focused/affected, candidates-1 |
| node .verification/build7-20261022/run.cjs tcl | **26/26**, tcl-1; no script execution |
| node .verification/build7-20261022/run.cjs canvas | **16/16**, canvas-1 |
| node .verification/build7-20261022/run.cjs typecheck | **exit 0**, typecheck-6; configured lint is TypeScript --noEmit |
| node .verification/build7-20261022/run.cjs build | **exit 0**, build-7 |
| node .verification/build7-20261022/run.cjs browser | **exit 0**, integrated browser-3 |
| node .verification/build7-20261022/run.cjs tcl-browser | **exit 0**, detailed refusal and disabled viewer controls |
| node .verification/build7-20261022/run.cjs canvas-before / canvas-after | **exit 0** each; three repeated instrumented trials per side |
| node .verification/build7-20261022/run.cjs package-build | **exit 0**, --build7 on committed clean source |
| node .verification/build7-20261022/run.cjs package-browser | **exit 0**, actual CMD/PowerShell/compiled application |
| node .verification/build7-20261022/verify-package.cjs | **12 payloads verified**; existing target refused EEXIST |
| node .verification/build7-20261022/preserve.cjs after | **2538 checked, zero changed/missing** |
| node .verification/build7-20261022/check-docs.cjs --final | Run after this appendix is written; recorded final check verifies all local kit links/counts |

The full established suite includes mocked native transports and synthetic standalone Tcl fixtures, not new Docker/OpenROAD/real-design execution. Genuine captured bytes drive the actual integrated browser/API acceptance. Earlier failures and narrow corrections are retained in GATES.md and original logs: artifact-role selection, genuine multi-group test assumptions and harness quoting/anchor mistakes were corrected without altering genuine evidence or weakening old assertions.

## Measured Canvas performance

Same accepted Gate 2 + TCL compiled candidate on both sides, with only the Canvas optimization changed; Windows/Node 24/Chrome 151, 1491×900 viewport, same private capture/profile, three trials. Median seconds (min–max):

| Operation | Before | After |
|---|---:|---:|
| Saved capture cold | 4.211 (3.123–4.504) | 3.062 (2.718–3.301) |
| Saved capture warm | 4.369 (3.979–4.691) | 2.971 (2.889–3.477) |
| All-origin mode switch | 0.149 (0.139–0.189) | 0.160 (0.133–0.168) |
| Pan 12 steps + zoom pair | 0.476 (0.454–0.581) | 0.308 (0.280–0.355) |
| Path switching pair | 0.493 (0.481–0.548) | 0.473 (0.361–0.570) |

Minimap rectangle calls per trial: 63,930 before → 3 after, with 3 cached image blits. The live viewport outline still updates. Instrumented minimap scene call-time median was 4.9 ms before and below approximately 0.1 ms observed precision after; this is CPU-side instrumented Canvas work, not a GPU completion or zero-cost claim. Cache is one 150×150 raster (90,000 nominal RGBA bytes), hard bounded to 512×512 pixels, without workers or an OffscreenCanvas architecture.

Pan/zoom improved in the measured workload. Mode-switch median increased slightly, and the reload/path ranges vary, so this is not an across-the-board speedup claim. Main source geometry and hit testing are unchanged. JS heap samples are retained, range before 94009828–372379628 bytes / after 144488936–205286036 bytes; GC is uncontrolled and GPU/native backing memory is excluded, so no heap-reduction claim is made.

Raw frame traces retain first-callback calibration samples, including a negative initial baseline value because that timestamp is anchored to instrumentation installation rather than a prior rAF callback. Valid frame-to-frame statistics exclude exactly the first calibration sample in each trial on both sides; no positive stall/outlier is removed. Retained frame gaps reach 243.0 ms before and 277.7 ms after. Occasional jank remains; no fixed FPS or universal speedup guarantee.

Actual packaged acceptance timings are retained separately in the packaged acceptance JSON. They are integration samples, not directly controlled before/after benchmark trials. Original parser/spatial-index implementations were not rewritten.

## Package, launcher and security

Package **release/offline-local-20261022/build-7**; source commit **c3b9a6e43a70a29a8ba7f9548ad11f5e77f9c91a**. Manifest SHA-256 **504bae2c90e745a4286e9f9b81d8f093951cf57fb765969163c888c2c6e6f7be**; **12 payloads / 4306413 bytes**. Exact file set, payload sizes/hashes, recipe/source/lock/runtime bindings passed. Existing target reuse was refused before compilation/payload replacement. The package contains no private data, node_modules, credentials or keys; it depends on the existing installation and profile.

Actual Windows CMD → PowerShell → manifest/preflight → compiled frontend/backend passed. The owning PID listened only on 127.0.0.1, served the package's exact index and self-only connection CSP, stopped on STOP with exit 0/listener absence, and restarted with intact history. Chromium tested QoR/group selection, bounded instance/hotspot navigation, exact physical inspection, candidates/exports, both witness outcomes, graph, memory duplicates/persistence, 21,297 origins, die/master/span, pan/zoom, refresh/restart, real failed-request retry and deliberately delayed genuine-response rejection.

Detached-raster support was deliberately disabled in the browser to exercise direct drawing; source coverage and die pixels remained correct. Resize/DPR changes automatically redrew the main Canvas without requiring fit to trigger redraw. Accepted scenarios recorded **zero uncaught browser errors and zero external application requests**.

Cross-origin read/write returned 403; native dispatch 409/OFFLINE_RELEASE_EXECUTION_DISABLED; mismatched physical capture 409. External AI remained false and native execution unavailable. Exact target/class and Tcl injection tests cannot enable an unverified profile; executable export/session controls stay disabled. Local authentication is not production cloud auth; application outbound guards are not an OS firewall. Lock/runtime integrity checks are not a new dependency-vulnerability audit.

Final preservation comparison: **2,538 existing files / 1,404,534,173 baseline bytes unchanged**, covering the frozen Build 5/6 packages, original EDA fixtures, existing saved captures/keys and historical verification. Original 1,803-file baseline also passed initially. No original report/parser/saved-record migration, key replacement, native design regeneration or destructive Git command occurred. New test artifacts and source/document commits are additions.

## Offline kit completeness and recovery

All four substantive files exist: 1_COMPLETE_CODE_AND_VLSI_WALKTHROUGH.md; 2_BTECH_FINAL_PROJECT_REPORT.md; 3_VIVA_PPT_SLIDES_AND_DEMO_SCRIPT.md; 4_TOP_50_VLSI_INTERVIEW_QA.md. Verified **15** slide outlines with all five requested fields, **50** numbered questions/answers, a complete 180-second live script/backup, actual source paths, achieved-versus-future limits and no credential material. Unknown institution/student title-page information intentionally remains for the owner to fill. This appendix and README make the kit usable without Codex.

To launch: double-click release/offline-local-20261022/build-7/launch_chipscope_demo.cmd, open http://127.0.0.1:3000, then Report Explorer → Load saved capture. Use File 3's sequence for the two witnesses, graph, physical view, separate QoR groups, candidates, Markdown and memory. Type STOP and Enter in the owning terminal; wait for ownedServerClosed:true. Use Launch.ps1's supported -Port/-ProfileBase options if needed. Never replace keys, edit authenticated JSON, regenerate original reports or overwrite a frozen release to bypass a refusal. Frozen Build 6 remains the fallback. The final verification tool checks that no test-owned release listener remains running.

## Evidence locations and remaining limits

Detailed records: .verification/build7-20261022/GATES.md, FINAL.json, full-1.log, package-integrity-1.json, canvas-comparison.json and canvas-before-1/canvas-after-1 raw traces. Actual package proof: packaged-1/acceptance.json, server.log, security-boundaries.json, profiler-ui.json, candidates226-ui.json, candidates101-ui.json, canvas-fallback-resize.json, reliability.json, path226-enriched.md, path101.md, historical-memory.md and genuine screenshots (profiler.png, all-origins.png, memory.png). These paths are relative to the installation's verification directory and contain no fabricated replacement experiments.

Unsupported: proven timing root cause, characterized drive ranking, replacement legality/availability, routed-wire reconstruction, pin distance, core/footprint/extraction contracts, classified cell/net delay, validated ECO outcomes, autonomous learning and signoff-equivalent live digital twin. Conditional TCL compatibility remains blocked. An observed variant or long hop is an investigation item; a persisted hypothesis is not a validated outcome. Original bytes and limits are part of the result, not obstacles to hide.
