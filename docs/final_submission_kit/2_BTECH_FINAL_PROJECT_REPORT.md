# 2. B.Tech final project report draft

## 1. Title page

**ChipScope AI: Source-Bound Timing and Physical-Design Evidence Investigation**

A final-year Bachelor of Technology project in Electronics and Communication Engineering.

Student: [student's official name]  
Roll number: [roll number]  
Department and institution: [department/institution]  
Supervisor: [name/designation]  
Academic year: [academic year]  
Submission date: [approved submission date]

This is a technical report draft. Institutional declarations, signatures and formatting must be completed by the student and supervisor. This document does not claim a publication, tape-out or independently certified signoff result. Exact final release identity, commands and acceptance outcomes accompany this draft in VERIFICATION.md.

## 2. Abstract

Physical-design investigations require engineers to connect timing observations with compatible physical evidence. A negative slack value alone does not explain its cause, and geometric proximity alone does not prove congestion-induced delay. This project implements ChipScope AI, an offline-local application that preserves source checksums, contexts and path identities while connecting captured timing, placement and congestion observations. The system provides authenticated saved captures, deterministic Evidence Graph navigation, persistent historical investigation records, a bounded physical viewer, group-scoped captured QoR summaries and read-only ECO investigation candidates. A genuine Ibex SKY130HD capture supplies 301 timing paths, 21,297 placed DEF origins and 11 congestion markers. Two witness paths demonstrate both cautious inconclusive reasoning and evidence-based refusal. The project emphasizes reproducibility, explicit missing evidence and regression verification rather than unvalidated optimization. No automatic timing improvement, routed-wire reconstruction or signoff-equivalent digital twin is claimed.

## 3. Introduction

Digital implementation produces many reports with different units, scopes and naming conventions. A designer may inspect timing text, physical positions and congestion boxes separately. Manually joining these records is vulnerable to identity mistakes, incompatible contexts and unsupported causal conclusions. A frontend can also make missing measurements look deceptively complete if it replaces unknowns with zero or assumes that every displayed path index uses the same ordering.

ChipScope organizes engineering evidence for human investigation. It complements upstream EDA tools; it does not replace their timing models, optimization algorithms or physical verification. The offline profile avoids dependence on an external language-model service during the demonstration.

## 4. Problem statement

The problem is to provide a trustworthy, usable view of captured EDA observations while preserving their exact source identity and limits. The system must distinguish native report order from imported order, physical instances from repeated timing occurrences, supported geometry from illustrations, captured-subset quantities from design-wide summaries, and historical records from validated outcomes.

## 5. Objectives

1. Parse and normalize supported source reports with units, provenance and explicit unavailable states.
2. Persist owner-scoped authenticated captures without modifying original artifacts.
3. Link compatible timing and physical observations in a deterministic graph.
4. Support exact selected-path historical investigation and evidence export.
5. Visualize verified die geometry and placed origins without inventing cell footprints or routes.
6. Compute group-scoped captured QoR and deduplicated association rankings.
7. Identify source-backed variant observations and long-hop investigation priorities without predicting ECO success.
8. Validate changes with focused, adverse, regression and actual packaged-browser tests.
9. Preserve an offline educational and recovery kit for independent use.

## 6. Existing approach and gaps

Traditional reports provide rich engineering details but are often inspected as separate files. Text search can find a pin name without proving it refers to the same physical object in a compatible run. A single report can contain only a limited selected path set. An appealing dashboard can conceal these distinctions if it labels a subset sum “TNS,” treats an instance-origin segment as a route or proposes a cell replacement from its name alone.

The project addresses these presentation and evidence-integration gaps. It does not establish that no commercial or research system provides similar capabilities, and it does not claim a novel STA or placement algorithm.

## 7. Background and verifiable references

OpenROAD supplies open-source physical implementation tooling [R1]. OpenSTA supplies gate-level timing verification and works with standard netlist, library, constraint and parasitic formats [R2]. Ibex supplies the open-source 32-bit RISC-V processor used as the design subject [R3]. SKY130 documentation describes the process/library ecosystem [R4]. These upstream capabilities must not be confused with functionality implemented inside ChipScope.

Basic concepts used here include setup/hold slack, asynchronous recovery/removal, clock-gating checks, placement origins, design/library file roles and geometric association. A naming suffix is not a characterized electrical model. The discussion of future resizing is consistent with the need for timing and utilization checks in real optimization tooling [R5], but ChipScope does not execute a resizing flow in this release.

## 8. System architecture

The frontend is React/TypeScript. An Express/Node backend authenticates requests, recognizes registered input bytes, runs deterministic parsers and persists authenticated envelopes. The browser restores a compatible capture, builds its shared spatial projection and source-bearing graph, then renders investigations and bounded physical evidence. Current-path and historical Markdown exports use different contracts so that old records are not silently enriched with new live state.

```mermaid
flowchart LR
  Files[Captured source bytes] --> Ingest[Authenticated ingestion]
  Ingest --> Parse[Normalized report and provenance]
  Parse --> Store[Authenticated report repository]
  Store --> View[Saved-capture projection]
  View --> Graph[Evidence Graph]
  Graph --> Analysis[QoR / candidates / viewer]
  Store --> Preview[Server reconstruction]
  Preview --> History[Immutable investigation memory]
  Preview --> Export[Bound evidence export]
```

Key implementation modules are mapped in File 1. The source architecture is extended rather than replaced by a second evidence store or an independent synthetic-layout model.

## 9. Genuine experimental dataset

The experiment uses the existing captured run `phase2-ibex-grt1-20261002-run3`, design `ibex_core`, SKY130HD, corner `tt_025C_1v80`. The artifacts are `openroad-phase2-timing.rpt`, `openroad-phase2-placement.def` and `openroad-phase2-congestion.rpt` in `tests/fixtures/real-eda/`. No new native flow was used to obtain favorable results during Build 7.

| Observation | Source-derived value |
|---|---:|
| Parsed captured timing paths | 301 |
| Supported negative-slack paths | 162 |
| Placed DEF instance origins | 21,297 |
| Resolved timing-name entries | 1,213 |
| Distinct DEF master names | 165 |
| Supported congestion marker identities | 11 |
| DBU per micron | 1,000 |
| Rectangular die extents | 510.555 × 510.555 µm |

The capture manifest SHA-256 is `90cdbe41b1124500d4661103f78e96f79b85ac396ae4c241eb9ade1b90cdf4a2`. The timing artifact SHA-256 is `732afce8674bbb07d674e2d8451aca1400ae34ad4db60012ad5a9e24944c0ed1`. Hashes identify exact bytes; they do not independently prove all upstream constraints or physical models correct. The recorded tool-version string is unknown, which limits executable diagnostic compatibility claims.

## 10. Parsing and normalized evidence

`parseTimingReport` and the report adapters extract structured metrics and source-bearing paths. Normalization preserves canonical nanosecond values only when supported. Missing slack is unavailable, not zero. Source ranges and original/canonical units remain available for inspection. Section-aware parsing avoids treating recommendations as observations. Physical parsers require literal source coordinates and compatible contexts.

Ownership, project/workspace, design, run, stage, corner, mode and scenario participate in compatibility checks. An engineering assertion across incompatible contexts is refused. Private authenticated storage and source provenance serve complementary roles: the first protects records; the second identifies what was observed.

## 11. Evidence Graph

The deterministic capture graph contains 27,646 nodes and 51,037 edges for the accepted capture projection. It distinguishes reports, paths, reported pin stages, consecutive-instance occurrences, canonical physical instances, placements and congestion hotspots. Derived edges retain their method/source references and unverified causation.

Separating occurrences from instances is essential. Multiple pins or later revisits can refer to one physical instance without representing additional independent failing paths. The UI queries bounded neighborhoods rather than creating a massive graph DOM.

## 12. Engineering Memory

The backend reconstructs the selected investigation from authenticated source records before saving it. The separate bounded investigation partition authenticates immutable historical records. Repeat saves preserve the original record identity and first timestamp. Browser refresh and server restart can recover the records with the same intact private profile. Corruption, missing keys, wrong ownership and interrupted writes fail closed.

The schema retains source/algorithm bindings and a null validated outcome. It is an investigation archive, not an autonomous learning system. A saved hypothesis is not an execution receipt or proof of optimization.

## 13. Bounded physical-state viewer

The physical viewer supports genuine DIEAREA, source placement origins, congestion boxes and illustrative reported-order overlays. DEF DBU conversion is applied explicitly. The die is distinct from the core and from padded viewing bounds. Additive master/orientation evidence is read from verified DEF bytes without migrating old saved reports.

Instance-Origin Manhattan Placement Span uses |x₂−x₁|+|y₂−y₁| over supported consecutive reported origin visits. Same-instance consecutive pins are collapsed; later visits remain distinct. Ports and unresolved identities create gaps that are not bridged. The resulting sum is neither routed length nor physical pin-to-pin distance, and clock/data traversal is not fully classified.

## 14. Captured QoR and bottleneck profiling

Build 7's accepted profiler obtains grouping from matching source Path Group headers. Explicit recovery/gating endpoint descriptions prevent those groups being called ordinary setup. The capture contains:

| Group / check scope | Paths | Negative | Minimum captured slack | Captured negative sum |
|---|---:|---:|---:|---:|
| asynchronous / recovery | 100 | 0 | 4.0783 ns | 0 ns |
| core_clock / setup | 100 | 100 | −1.3749 ns | −120.5572 ns |
| vclk_core_clock / setup | 100 | 62 | −1.2292 ns | −29.0824 ns |
| gated clock / clock-gating | 1 | 0 | 2.3991 ns | 0 ns |

The unified scalar is deliberately withheld across these different groups/checks. These values are not authoritative design WNS/TNS.

Physical instance ranking uses distinct negative-slack paths, then worse supported slack, then stable canonical identity. Each path contributes once per instance despite repeated visits. Reported clock traversal can dominate association counts; high frequency does not prove an electrical failure cause. Hotspot priority uses transparent distinct-path/instance counts, while separately showing all supported placed origins inside a box. Routing layer/severity remain unknown; no congestion utilization, overflow or detour is inferred.

## 15. ECO investigation candidates

The accepted candidate profiler compares exact source master names with reported timing-cell types, displays lexical family/variant tokens and preserves placement/occurrence provenance. Missing or conflicting identities withhold family investigations. No wildcard-generated alternative cell, legal replacement or numerical improvement is emitted.

It also selects up to three longest supported origin hops. Path 226's longest is place4915 → _18068_: (443.44,372.64) → (120.52,418.88) µm, 369.160 µm Manhattan span, DEF lines 19218 → 8675. This is a geometric investigation priority, not a routed connection or guaranteed buffering location. Compatible Liberty/LEF, PVT, logic equivalence, legality, slew/load and before/after verification would be required for a real ECO claim.

## 16. Validation methodology

Verification proceeds through inspect → implement → focused/adverse tests → diagnosis/fix → retest → real browser verification → protected-file comparison → explicit commit. Full release validation additionally includes the established suite, TypeScript/build, security/refusal checks, a separate package manifest and the actual Windows launcher/Chromium workflow. Source-gate success is not substituted for packaged acceptance.

Synthetic cases exercise failure boundaries and edge conditions. Genuine captured artifacts exercise the integrated real application. Existing native-protocol tests may use synthetic standalone Tcl stubs; these are not real design execution. No new ORFS flow, Docker image download, generated diagnostic TCL against genuine data or dependency installation is required for this release.

## 17. Witness results

| Property | Native path 226 | Native path 101 |
|---|---|---|
| Imported array index | 125 | 0 |
| Timing source range | 27957–28079 | 6059–6253 |
| Reported slack | −0.5332 ns | −1.3749 ns |
| Required geometric association | Supported origin overlap | Unproven |
| Investigation result | INCONCLUSIVE / LOW | BLOCKED_EVIDENCE |
| Refusal/reason | Causality still unverified | PATH_SPATIAL_ASSOCIATION_UNPROVEN |
| Supported origin-visit sum | 1404.140 µm, PARTIAL | 1875.080 µm in reported visits |

The worse slack of Path 101 does not justify a congestion diagnosis. Candidate data does not transform its blocked investigation into accepted causality.

## 18. Testing evidence

The frozen Build 6 handover reports 895 automated tests, 40 foundation and 46 post-remediation probe checks, TypeScript/build and packaged CMD/Chromium acceptance. Build 7 independently rechecked protected bytes and accepted its new focused gates: 55 profiler/affected tests, 54 candidate/export/span/profiler tests and 26 diagnostic-policy/export tests. Their logs retain failed first attempts and corrected causes rather than erasing them.

The final Build 7 full-suite count, Canvas checks, packaged acceptance, exact commands and commits are in the accompanying VERIFICATION.md. These are measured execution results, not a target test count. In a viva, distinguish historical Build 6 reported acceptance, directly rerun Build 7 tests and independently rechecked artifact hashes.

## 19. Performance results and limits

The Build 6 historical three-trial comparison recorded cold/warm saved-capture medians 6.418/6.068 s against Build 5's 6.029/5.469 s, with wide variation. That history is context, not a prediction for Build 7. The accepted Build 7 minimap cache reduced repeated minimap rectangle calls from 63,930 to 3 per trial; pan/zoom median was 0.476 → 0.308 s in three instrumented trials. Mode-switch median was 0.149 → 0.160 s; path switching 0.493 → 0.473 s. This is not an across-the-board speedup. A 150×150 cache has 90,000 nominal RGBA bytes, with a hard 512×512-pixel bound and direct-draw fallback. Full ranges/raw traces and final package evidence are in VERIFICATION.md.

Cold means fresh application state, not a cold OS cache. JavaScript heap does not measure all native/GPU allocations. Frame stalls and host variance remain relevant. No fixed-FPS guarantee or universal speedup follows from a few headless-browser trials.

## 20. Security and reproducibility

Frozen Build 5/6 releases, genuine fixtures, existing authenticated captures/keys and historical verification files are protected. Build 7 begins from verified commit 4a07e05 and a clean isolated branch, with a 2,538-file preservation baseline. New source changes use explicit commits. No reset/clean/overwrite action is needed.

The offline release uses local loopback authentication, rejects untrusted origins, disables external AI/native routes, sanitizes launcher environment and verifies manifest/runtime/input/profile bindings. Exports omit private keys, credentials and raw diagnostic blocks. HMAC is an integrity/authenticity mechanism here, not a claim of data encryption. This local demonstration is not production cloud authentication or an OS-wide firewall.

## 21. Engineering discussion

The main engineering contribution is disciplined evidence integration: identity-safe selection, source-bearing derivations, duplicate-aware statistics and refusal when prerequisites are missing. Determinism makes a result inspectable and repeatable; it does not turn an insufficient model into a complete one. The two witness outcomes show that a truthful blocked result can be more useful than a confident unsupported repair.

## 22. Limitations

The current projection lacks core-boundary proof, physical footprints/pin geometry, routed-wire geometry, source-backed SPEF, classified cell/net delay split and validated ECO outcomes. Naming suffixes do not prove characterized drive or replacement legality. Group/clock classification remains restricted to explicit supported source context. Historical memory is not autonomous learning. Diagnostic TCL remains BLOCKED_COMPATIBILITY_VALIDATION because local version, command signatures, loaded state and exact native target/path equivalence are unverified.

## 23. Future work

Future work may add compatible LEF/Liberty and operating-corner contracts, richer routing/extraction inputs, exact native-state attestation, bounded authorized read-only diagnostics, controlled reversible ECOs and before/after verification. Learning should follow trustworthy outcome collection and independent evaluation. A richer digital twin requires validated live-state and geometry contracts, not a renamed placement plot.

## 24. Conclusion

ChipScope demonstrates source-grounded timing/physical investigation over a genuine captured design. It exposes supported observations and uncertainty together, preserves separate path identities and check groups, and makes investigation history reproducible. The result is an educational and engineering-analysis tool with explicit boundaries; no ASIC signoff success or automatic timing repair is claimed.

## 25. References and appendices

- R1. [OpenROAD official documentation](https://openroad.readthedocs.io/en/latest/), checked 22 October 2026.
- R2. [OpenSTA project repository and documentation](https://github.com/The-OpenROAD-Project/OpenSTA), checked 22 October 2026.
- R3. [Ibex official documentation](https://ibex-core.readthedocs.io/en/latest/), checked 22 October 2026.
- R4. [SKY130 PDK official documentation](https://skywater-pdk.readthedocs.io/en/main/), checked 22 October 2026.
- R5. [OpenROAD gate-resizer documentation](https://openroad.readthedocs.io/en/latest/main/src/rsz/README.html), checked 22 October 2026; background only, not proof of local binary compatibility.
- Appendix A: File 1 source/module map and debugging commands.
- Appendix B: VERIFICATION.md final release/test/performance/manifest evidence.
- Appendix C: File 3 presentation/demo and backup procedure.
- Appendix D: File 4 technical interview preparation.
- Appendix E: `.verification/build6-20261018/REPORT.md` historical Build 6 handover and `.verification/build7-20261022/GATES.md` development checkpoints.
