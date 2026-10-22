# 1. Complete code and VLSI walkthrough

Read this first after README.md. This guide describes accepted Build 7.1 at application/package source `3558355defb5c075a017b231ebfebb04ee7e6448`. The [current documentation verification](README.md#build-71-documentation-verification) links its actual release/test records. VERIFICATION.md is the unchanged historical Build 7 appendix. A source feature and successful packaged acceptance are different claims.

## What you built

ChipScope AI is a local engineering-evidence application. It reads captured EDA reports, preserves their identities and source references, and lets a person investigate timing and physical observations. Its main contribution is connecting trustworthy observations while explaining what those observations cannot prove. It is not a replacement for an STA engine, place-and-route engine or signoff flow. The name “AI” does not mean a model decides the accepted engineering result. The offline release disables external AI; the accepted profilers are deterministic.

An everyday analogy: the EDA tools performed the experiment; this application organizes the experiment's records. An unsigned screenshot of a number is weaker than a number attached to an exact file checksum, report line, run, corner and analysis scope.

## Physical-design foundations

An RTL design describes digital behavior using languages such as SystemVerilog. Synthesis maps that behavior into a network of library cells. Physical design turns the network into a manufacturable arrangement of cells and metal connections. Engineers balance timing, area, power, routability and design rules. Improving one objective can worsen another.

Typical RTL-to-GDSII sequence:

1. Read RTL, constraints and technology/library information; elaborate and synthesize a netlist.
2. Floorplan: choose die/core geometry, macro positions, pin locations and utilization targets.
3. Build the power-delivery structure and place standard-cell instances.
4. Build a clock tree, then check timing with the resulting clock behavior.
5. Perform global routing and detailed routing.
6. Extract parasitic resistance/capacitance; analyze timing and other checks again.
7. Resolve physical verification problems and produce layout data such as GDSII after the required verification flow.

This sequence is iterative. “The flow ran” is not equivalent to “the chip passed signoff.” ChipScope does not execute this sequence in the offline demonstration.

OpenROAD provides open-source physical-implementation tooling. OpenSTA is a gate-level static timing verifier with standard design/library/constraint/parasitic inputs. Ibex is an open-source, configurable 32-bit RISC-V processor described in SystemVerilog. SKY130HD names identify the high-density standard-cell library family in the SKY130 ecosystem. These background facts are supported by the official references at the end; none establish that this student application manufactured a chip.

## Vocabulary you should explain without reading the screen

**Cell master:** a reusable library definition, such as a specific buffer variant. **Instance:** one placed use of a master, with its own name and origin. Many instances may share one master. **Pin:** a connection point on a cell or port. **Net:** the electrical connectivity joining terminals. Instance, pin and net names are different object classes.

**DEF** can describe design placement and connectivity-related physical information. This application's supported projection reads instance origins and additive rectangular DIEAREA/master/orientation evidence. **LEF** supplies physical technology/cell abstractions. Build 7.1 reads compatible MACRO dimensions to derive placement bounding rectangles; pin shapes are separate and remain unparsed. **Liberty** supplies characterized timing/power/constraint information. **SPEF** can describe extracted parasitics. These files are not interchangeable.

A **timing path** is an analyzed sequence under a particular timing context. **Setup** requires data to arrive before a capture requirement; **hold** requires it not to change too early. A simple setup expression is slack = required arrival − actual arrival. A simple hold expression reverses the relevant comparison: actual earliest arrival − required earliest arrival. Clock edges, uncertainty, skew, exceptions and library checks matter in the real equations.

Negative slack indicates a reported failing check under that analysis. It does not identify the cause. Recovery/removal concern asynchronous controls; clock-gating checks are also distinct. Build 7 reads explicit recovery/gating endpoint descriptions so those captured groups are not quietly presented as ordinary setup paths.

**WNS/TNS:** authoritative tool summaries depend on their defined scope and counting basis. A finite captured list is not necessarily every design path or every unique endpoint. ChipScope therefore says Minimum Observed Captured Slack and Captured-Subset Negative-Slack Sum. The latter adds only negative slacks in one compatible captured group. Neither is universal design signoff.

## Actual architecture and data flow

```mermaid
flowchart TD
  A[Original timing / DEF / congestion bytes] --> B[Authenticated ingestion and registered checksum checks]
  B --> C[Deterministic parsers and normalized evidence]
  C --> D[Owner-scoped authenticated report repository]
  D --> E[Load saved capture]
  E --> F[Validated spatial projection and Evidence Graph]
  F --> G[Timing / physical / QoR / candidate UI]
  D --> H[Server reconstructs selected historical investigation]
  H --> I[Preview and evidence Markdown]
  H --> J[Authenticated investigation history]
  J --> K[Engineering Memory and historical Markdown]
  L[Pinned local SKY130HD merged LEF] --> M[Optional authenticated physical snapshot]
  D --> M
  M --> N[LEF/DEF placement boxes and separate overlap records]
  N --> G
```

The frontend is React/TypeScript. The local backend is Express/Node. Vite and esbuild compile the frontend/backend. The offline package serves its own compiled web files. It uses the existing local installation and private profile; it is not a standalone executable.

### Source module ownership map

Each row answers: what it does → why → input → output → what you see.

| Actual module | Responsibility, input/output and visible result |
|---|---|
| `src/main.tsx` / `src/App.tsx` | Mount the React application and own its page/report selection. Report Explorer restores authenticated evidence; selected reports feed the imported-capture view rather than a fabricated demo layout. |
| `server.ts` | Installs authentication, API routes and release behavior; receives HTTP requests and serves JSON or compiled assets. It connects the application without giving a browser authority to execute EDA commands. |
| `server/security.ts` | Validates local authentication/loopback and request-origin policy. Request/configuration in, authenticated owner or refusal out; unsafe-origin calls fail instead of reading/writing evidence. |
| `server/registeredReportCapture.ts` | Matches permitted original input bytes and capture provenance. File/registration in, source-bound recognition out; the genuine capture receives verified provenance rather than an invented run identity. |
| `server/ingestion.ts` | `ReportIngestionService` manages normalized authenticated ingestion and listing. Owner/files/context in, source-bound stored report envelopes out. It prevents the frontend from supplying its own engineering verdict. |
| `src/lib/parser.ts` | `parseReportLocally`, `parseTimingReport` and related routines extract bounded structured metrics and paths. Text in, normalized report/metrics out. Timing elements remain reported observations, not classified active electrical arcs. |
| `src/lib/reportAdapters.ts` | `parseEvidenceReport`, `timingSemantics` and quantity normalization preserve section intent, units and absent/unsupported states. This prevents recommendations or unrelated domains from becoming measured facts. |
| `src/lib/openstaDiagnostics.ts` | Parses source-bearing pin/clock/path diagnostic observations and validates them. It supports detailed investigation evidence; an increment is not automatically a cell or net delay. |
| `src/lib/spatialEvidence.ts` | `parseDefPlacementEvidence`, `parseCongestionHotspotEvidence`, `timingPathInstanceNames`, `correlateTimingPlacementCongestionBatch` parse/associate genuine spatial data. The batch routine reuses indexed geometry. |
| `src/lib/physicalIdentity.ts` | Resolves supported STA/DEF spelling rules into canonical physical identities. Exact/normalized/unresolved/ambiguous outputs stop guessed matches from becoming coordinates. |
| `src/lib/contextPolicy.ts` | `contextForReport`, `contextForAssertion`, `contextsComparable` compare owner/project/workspace/design/run/stage/corner/mode/scenario axes. Incomplete or different contexts do not grant cross-report equivalence. |
| `src/lib/ingestionIdentity.ts` | Builds stable ingestion/context bindings. Identical filenames are not enough to identify bytes, ownership or analysis context. |
| `server/fileReportRepository.ts` | `FileReportRepository` persists authenticated owner-scoped envelopes with integrity checks. Stored reports can survive restart; corrupted storage is not silently treated as an empty successful load. |
| `src/lib/reportIngestionClient.ts` | `ingestReportsOnServer`, `retrieveSavedCapture`, `selectSavedCapture` implement the real upload/restoration client. These are the connection between Report Explorer and the authoritative backend. |
| `src/lib/importedSpatialEvidence.ts` | Validates loaded capture hashes/contexts and projects paths, resolutions, origins and hotspot findings. It supplies one shared view rather than a separate synthetic layout. |
| `src/lib/engineering/captureGraph.ts` | `buildCaptureGraph` creates deterministic source-bearing graph nodes/edges from the accepted projection. It preserves stage → occurrence → instance distinctions and unverified causation. |
| `src/lib/captureAnalysisBinding.ts` | `bindCaptureAnalysis` binds Build 7 analysis to the same reports, paths, graph and placement sources. Stale graph/capture/coordinate data refuses instead of contaminating a new selection. |
| `src/lib/captureProfiler.ts` | `profileCapture`, `capturedPathGroup`, `capturedAnalysisScope` compute group-scoped QoR and deduplicated instance/hotspot association ranks. You see Capture Bottleneck & QoR Summary. |
| `src/lib/ecoCandidates.ts` | `deriveEcoCandidates` compares source master observations, retains occurrence identities and selects up to three longest supported origin hops. You see investigation priorities with no replacement or gain prediction. |
| `server/phase5Evidence.ts` | The saved-preview adapter reconstructs the exact historical selected path from server-held records. Identifiers in, authenticated source-bound investigation response out. |
| `src/components/HistoricalInvestigationPreview.tsx` | Requests/validates the preview and clears stale results on selection changes or failure. It offers the accepted current-path Markdown and explicit memory save. |
| `server/investigationMemory.ts` / `server/investigationStore.ts` | Reconstruct and authenticate immutable historical investigation records in a separate bounded partition. Duplicate saves preserve identity/timestamp; key loss/corruption refuses. |
| `src/components/InvestigationMemory.tsx` | Retrieves and displays authenticated history and historical exports. It does not present archived records as live learning or validated optimization outcomes. |
| `server/physicalSnapshot.ts` | Reads registered verified DEF bytes and returns additive physical metadata only for a matching saved capture. It does not rewrite old saved reports. |
| `src/lib/defPhysicalSnapshot.ts` / `src/lib/defCellMasters.ts` | Parse rectangular die geometry and bounded master/orientation/name tokens; validate their source/DBU bindings. Unknown/malformed/ambiguous evidence stays explicit. |
| `server/lefGeometrySource.ts` | Reads a fixed local LEF path and verifies its pinned SHA-256 before parsing. A packaged server reads its adjacent technology asset; absent/unverified geometry is withheld. No request-supplied paths or downloads. |
| `src/lib/lefGeometry.ts` | `parseLefGeometry` extracts supported MACRO SIZE, optional ORIGIN and SYMMETRY with source lines; `validateLefGeometry` checks the supported library contract. Dimensions are positive finite microns; malformed blocks/conflicting definitions refuse. |
| `src/lib/physicalFootprints.ts` | `placedFootprint`, `derivePhysicalFootprints`, `rectanglesOverlap` combine exact DEF masters with supported LEF dimensions, preserve placement/provenance and derive separate noncausal geometric associations. Missing masters produce explicit unsupported entries. |
| `data/technology/sky130hd/sky130_fd_sc_hd_merged.lef` | Exact copied local ORFS SKY130HD SC_LEF asset; it supplies physical dimensions rather than a hardcoded dictionary. Its SOURCE.md and LICENSE-2.0.txt preserve provenance/licensing. |
| `src/lib/placementSpan.ts` | `derivePlacementSpan` collapses consecutive same-instance pins, keeps later visits and gaps, and computes supported Manhattan origin distances. |
| `src/components/ImportedCaptureView.tsx` | Owns capture/path/physical selection and composes the graph, profilers, investigation and viewer. Changing a path must not retain an old preview/export. |
| `src/components/PhysicalExplorer.tsx` | Draws origins and optional verified purple LEF placement boxes, die/congestion geometry, illustrative sequences and minimap. Its inspector exposes DEF and LEF source lines; hit testing retains origin/marker behavior. |
| `src/lib/physicalCoverage.ts` | Supplies the older coverage matrix and exported coverage rows. Its footprint-unavailable row has not been extended for the separate Build 7.1 viewer layer; do not confuse that legacy scope with the new LEF source/count panel. |
| `src/lib/minimapBackground.ts` | Caches a bounded static minimap raster and invalidates for source/bounds/size/DPR changes. The live viewport outline remains separate; unsupported contexts use the direct-draw fallback. |
| `src/lib/evidenceMarkdown.ts` / `src/lib/investigationMarkdown.ts` | Export current bound evidence or its authenticated historical record. They escape text and omit raw diagnostic source blocks/private paths; downloading does not dispatch a second investigation. |
| `src/lib/diagnosticTcl.ts` | Validates literal serialization/object policy but retains an empty validated-profile registry. UI export is disabled with precise compatibility prerequisites. |
| `packaging/offline-local/` | Builds versioned compiled payloads; manifest/launcher/preflight verify source/runtime/input/profile bindings before serving the demo. Existing frozen releases are never overwritten. |

## Identity and provenance: the most important design decision

Path 226 means a zero-based position in the original native report order. It is imported array index 125 in the current saved representation. A historical adapter has another path ID, and the graph has capture-bound local IDs. The application binds these through source ranges/checksums, not by assuming the same integer means the same path everywhere.

A graph **stage** describes a reported pin row. An **occurrence** groups consecutive visits to one instance in that reported sequence. A canonical **instance** identifies the physical DEF object. Example sequence u/A, u/Y, v/A, u/A contains two visits to u, but the bottleneck profiler counts only one path association for u. A second failing path adds another association. This avoids inflating frequency by pin count or repeated traversal.

Literal graph relationships include `PATH_CONTAINS_STAGE`, `STAGE_BELONGS_TO_OCCURRENCE`, `OCCURRENCE_RESOLVES_TO_INSTANCE`, `INSTANCE_HAS_PLACEMENT` and `PATH_HAS_GEOMETRIC_ASSOCIATION`. Its existing origin edge is named `INSTANCE_ORIGIN_OVERLAPS_HOTSPOT` and uses inclusive point-in-box membership. Stable IDs bind the capture/report/path or canonical object, rather than a visible row number alone. The accepted genuine graph has 27,646 nodes and 51,037 edges; these are capture-specific counts. **Build 7.1 footprint relationships are separate projection records, not new graph edges.** Graph navigation and QoR retain their accepted origin-based semantics.

Every useful observation should answer: which file bytes, which report/source range, which capture and which context? SHA-256 detects byte changes; authenticated storage adds integrity/owner checks. Neither a checksum nor HMAC proves the EDA model itself is physically correct. It proves a narrower integrity claim.

## Read the genuine Ibex experiment

Capture: `phase2-ibex-grt1-20261002-run3`, design `ibex_core`, SKY130HD, corner `tt_025C_1v80`. There are three source artifacts, 301 parsed paths, 11 congestion markers, 1,213 resolved timing-name entries, 21,297 placed DEF origins and 165 master names. Timing-name entries are not automatically a count of unique physical instances.

| Source group / check | Paths | Negative paths | Minimum observed slack | Captured negative sum |
|---|---:|---:|---:|---:|
| asynchronous / recovery | 100 | 0 | 4.0783 ns | 0 ns |
| core_clock / setup | 100 | 100 | −1.3749 ns | −120.5572 ns |
| vclk_core_clock / setup | 100 | 62 | −1.2292 ns | −29.0824 ns |
| gated clock / clock-gating check | 1 | 0 | 2.3991 ns | 0 ns |

The capture-wide coverage is PARTIAL for a single comparable scalar: these groups are intentionally separate. 162 paths have negative supported slack. A reported path-group label is supported; additional clock-domain equivalence is not guessed from pin names.

For one compatible group, the profiler counts supported finite canonical slacks, counts those below zero, takes the minimum supported value and adds only negative values for the captured-subset sum. Missing measurements remain missing; the implementation uses compensated summation to reduce floating-point accumulation error. Recovery/gating scope comes from explicit endpoint descriptions and group identity from a matching literal Path Group header. These rules explain why the four rows above are not combined into one design WNS/TNS scalar.

For instance ranking, build a set of canonical instances per path, then count distinct negative-slack paths associated with each instance. Sort within a group by count descending, worst captured slack ascending and stable canonical identity. Region ranking uses distinct negative-path count, distinct visited instances and stable hotspot ID; all unambiguous placed origins inside a region are shown separately. No rank predicts how much delay an instance or region caused. The ECO candidate panel compares timing/DEF master observations as MATCHED, CONFLICTING or UNAVAILABLE, retains lexical naming tokens and selects at most three supported longest origin hops. It emits no replacement list or expected gain.

Engineering Memory follows a different path from browser-local state: request an exact server-reconstructed preview, explicitly save its immutable authenticated investigation record, then retrieve history through the same owner's API. Duplicate saves preserve the first identity/timestamp. Records bind capture/source/algorithm versions; validated outcome stays null. The investigation store is separate from the report repository and the strict browser memory schema. HMAC detects tampering under the existing integrity key; it is not encryption or proof of physical correctness. Refresh/restart persistence needs the same intact profile and keys. A historical Markdown export uses the saved record, not the current viewer's LEF layer.

Path 226 has −0.5332 ns slack, source lines 27957–28079 and a source-backed origin overlap involving `_18070_`, DEF line 8677, hotspot `openroad-tr-line-17`. The routing/congestion investigation remains INCONCLUSIVE / LOW. Its origin span is PARTIAL: 32 supported hops plus a port gap, supported sum 1404.140 µm. Its longest supported hop is place4915 → _18068_, 369.160 µm, DEF lines 19218 → 8675.

Path 101 has −1.3749 ns slack, imported index 0, source lines 6059–6253. The required spatial association is unproved, so the investigation is BLOCKED_EVIDENCE / PATH_SPATIAL_ASSOCIATION_UNPROVEN. Its supported reported-origin span is 1875.080 µm. A large span or worse slack does not remove the evidence blocker.

DEF uses 1000 DBU/µm. DIEAREA [0,0,510555,510555] DBU becomes [0,0,510.555,510.555] µm. Units are on line 5; DIEAREA on line 6. This is the die boundary, not the core or padded viewport. Blue cell markers retain DEF placement points. The optional LEF layer adds placement extents after exact source/master validation.

## Build 7.1 LEF geometry, step by step

The existing local ORFS platform configuration selected `sky130hd/lef/sky130_fd_sc_hd_merged.lef` as SC_LEF. Its unchanged copy is at `data/technology/sky130hd/sky130_fd_sc_hd_merged.lef`; SHA-256 `1846913989364748783c84c828d5dbc2168d7b2e0f29debcc58c29711c716a1e`. The server checks bytes against this digest before exposing geometry. Platform configuration, library identity and exact membership of all 165 genuine DEF masters support this geometry subset; the filename alone would not. This does not establish electrical characterization or ECO legality.

The bounded LEF reader limits input length, line count, line length and master count. It follows supported MACRO/PIN/PORT/OBS block structure so a statement inside a pin block cannot become a macro dimension. MACRO identifies the master; `SIZE width BY height` supplies positive finite microns; optional ORIGIN and SYMMETRY are retained. Missing/invalid dimensions, bad nesting and conflicting duplicate definitions refuse. It is not a complete LEF technology, pin or obstruction parser.

For each supported placed DEF instance, the projection preserves instance/master names, placement DBU, orientation and DEF line. It matches the **exact** LEF master and preserves macro/SIZE lines. Divide DBU coordinates by the declared units-per-micron; never divide LEF SIZE values again, because those are already microns. The placement box is `[x, y, x + orientedWidth, y + orientedHeight]`.

| DEF orientation | Placement-box dimensions from LEF width W, height H |
|---|---|
| N, S, FN, FS | W × H |
| E, W, FE, FW | H × W |

The DEF placement point locates the lower-left of the **oriented placement box**. Rotating/flipping a cell's local shapes is different from rotating that point around world (0,0). LEF ORIGIN affects local-shape alignment and does not justify shifting this SIZE extent away from the DEF placement point. N and FS have the same rectangular extent, although local pin positions would differ; the application does not derive those pins. SYMMETRY is retained metadata, not proof of row/site legality.

Genuine witness: `clkbuf_0_clk_i` uses `sky130_fd_sc_hd__clkbuf_16`, placed at (254380,359040) DBU = (254.38,359.04) µm. LEF SIZE is 9.2 × 2.72 µm at line 15139, giving the reported N/FS-type extent [254.38,359.04,263.58,361.76] µm. Other literal source witnesses are `tapvpwrvgnd_1` 0.46 × 2.72 µm (SIZE line 66042) and `buf_1` 1.38 × 2.72 µm (13278). All eight orientation cases and negative-coordinate/conversion examples are checked in `tests/lef-geometry.test.ts`; those examples are tests, not production dimension lookups.

Two relationship types live in `physicalFootprints.ts`:

| Additive relationship | Exact geometric rule | Genuine all-placement count |
|---|---|---:|
| `INSTANCE_ORIGIN_IN_HOTSPOT` | Placement point inside the marker box, including its boundary | 54 |
| `INSTANCE_FOOTPRINT_OVERLAPS_HOTSPOT` | Valid positive-area rectangles overlap on both axes; edge/corner contact alone is excluded | 95 |

Counts are instance/marker association records, not distinct affected-cell totals, timing-path counts, routing utilization or evidence of causation. An instance can overlap multiple markers. The new rules do not replace old graph relationships or change Path 226/101 investigation verdicts. Partial/full containment, no overlap, boundary contact, invalid/zero-area rectangles, flipped/rotated placements, missing masters and capture mismatch are covered by retained tests.

Load verified DEF physical evidence, check the LEF source/count panel, then choose “Verified LEF placement boxes + origins.” Purple rectangles show SIZE placement extents; blue points remain origins, cyan flylines remain illustrative and the minimap remains origin density. Unsupported geometry is withheld explicitly. If the optional LEF evidence is absent/unverified, origin-only inspection stays available. Removing a manifested package asset instead fails launcher integrity; fallback is not a way to bypass package tamper checks.

**Existing implementation limitation:** the older coverage matrix still says “Physical cell footprints: UNAVAILABLE,” and current Markdown master rows still say dimensions unavailable. Those paths were not extended with the additive viewer geometry. The LEF panel, inspector and retained geometry acceptance JSON establish the new viewer capability; do not present an old Markdown export as a footprint export. Historical Memory records are also not backfilled. This documentation review describes this UI/export inconsistency without changing code.

## How to demonstrate and debug

Double-click `release/offline-local-20261022/build-7.1/launch_chipscope_demo.cmd`. Use the existing Node 24 installation, matching installed lockfile/dependencies and intact registered inputs/private profile. The package is not a portable executable. Open `http://127.0.0.1:3000`, choose Report Explorer → Load saved capture, select the source-bound native case and request the preview. Native 226 is imported index 125; native 101 is imported index 0. Load verified DEF physical evidence, check the LEF identity, toggle placement representation, select each QoR group and inspect candidates. Save a resolved preview to Engineering Memory; after refresh/restart, load the saved capture explicitly. Type STOP and Enter in the owning terminal to close only its server. Launch.ps1 supports `-Port` and `-ProfileBase` for an existing authorized profile; do not manufacture a new integrity identity to make history load.

For future source development, ordinary project checks include the following. They are **not run as part of this documentation-only review**. Existing accepted logs are read in place; do not rerun a historical harness just to overwrite or append to its evidence directory.

```powershell
npm run lint
npm test
```

The ordinary `npm run lint` performs TypeScript checking; `npm run build` is the project's general compile command. Use the sanitized offline packaging/harness for this exact evidence demonstration. Do not run the clean script or reinstall dependencies as a troubleshooting reflex. Read the actual failed log and its exit JSON before retrying.

| Symptom | First checks / truthful recovery |
|---|---|
| Package refuses startup | Check Node major, installed lock/dependency bindings, intact package payloads, registered inputs and profile. Do not bypass integrity checks. |
| Port 3000 busy | Identify the owner. Stop your own launcher with STOP, or use the supported Launch.ps1 port option. Do not kill unrelated processes. |
| Saved capture unavailable | Confirm the same private profile and complete source set. Restore missing originals byte-identically through an authorized backup. Never regenerate or edit original evidence to fit a test. |
| Corrupt record / missing key | Preserve the evidence and recover the original intact record/key pair. Generating a new key cannot authenticate old records. |
| A path's export disappears | A new selection or failed request correctly cleared an old result. Request the new path's preview; do not reuse an old response. |
| Candidate master unavailable | Load verified DEF physical evidence. Missing/inconsistent masters remain unavailable; a naming token is not a replacement recommendation. |
| Footprint mode unavailable | Check the optional LEF source panel, pinned checksum, complete matching capture and exact master support. Do not insert guessed sizes. A damaged manifested package must be recovered byte-identically. |
| Coverage/export says dimensions unavailable | This is a retained older projection. Inspect the separate Build 7.1 LEF panel and viewer; current exports/graph/memory do not automatically gain that geometry. |
| QoR scalar unavailable | Check group/scope/unit coverage. Separate quantities are safer than an incomparable sum. |
| Slow pan/reload | Consult measured traces; separate API wait, parsing/projection and drawing. Retain outliers and compare the same workload before changing code. |

## What future ECO and learning would require

A legal ECO needs a correct loaded design, exact object identity, compatible library/physical data, command/version compatibility, explicit authorization, bounded execution, failure isolation and before/after validation across required timing/physical checks. Resizing may change load, slew, area, congestion and both setup/hold behavior. An observed `_1` or `_2` suffix proves none of the necessary legality or benefit.

Validated learning would need trustworthy input/action/outcome records, context-aware comparisons, failure examples and controlled evaluation. Saving a preview is not learning. A richer digital twin would need compatible cell/pin geometry, routed connectivity, extraction and validated live state. Current records do not provide these contracts.

Build 7.1 already supplies supported cell placement boxes. Future work is richer pin/obstruction/routing geometry and electrical-library/state validation, plus coherent coverage/export/graph contracts where explicitly implemented. It is not truthful to list all cell footprints as entirely future or to claim they already validate an ECO.

## Primary background references

Checked 22 October 2026: [OpenROAD documentation](https://openroad.readthedocs.io/en/latest/), [OpenSTA project documentation](https://github.com/The-OpenROAD-Project/OpenSTA), [Ibex documentation](https://ibex-core.readthedocs.io/en/latest/), [SKY130 PDK documentation](https://skywater-pdk.readthedocs.io/en/main/). They explain the upstream projects; local capture/commit/test evidence establishes this application's actual behavior.
