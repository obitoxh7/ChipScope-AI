# ChipScope AI: engineering evidence and demonstration guide

ChipScope AI reads supported saved EDA reports, preserves their source/run identity, correlates timing-instance placement with reported congestion geometry, and presents bounded read-only investigation previews. It does not execute an ECO or predict a validated timing improvement in this demonstration.

## Demonstrated Ibex SKY130HD case

The registered `phase2-ibex-grt1-20261002-run3` capture has three imported source records: OpenSTA timing, DEF placement and congestion. It contains 301 parsed timing paths, 11 congestion markers, 1,213 resolved timing-related instances and 21,297 placed DEF instances. These counts come from the capture, not product constants.

Native zero-based path 226 maps through source lines 27957–28079 to imported path index 125 and historical path `report-66bffe769fccf4be:path:126`. Its startpoint is `if_stage_i.instr_rdata_id_o[13]$_DFFE_PP_`, endpoint `instr_addr_o[3]`, setup group `vclk_core_clock`, reported slack **−0.5332 ns**. The timing artifact SHA-256 is `732afce8674bbb07d674e2d8451aca1400ae34ad4db60012ad5a9e24944c0ed1`.

Instance `_18070_` (DEF line 8677) lies within congestion marker `openroad-tr-line-17`. This is deterministic geometric co-location. The historical routing hypothesis is **INCONCLUSIVE / LOW**: the source does not establish a routing detour mechanism or measured improvement. The comparison case, native zero-based path 101, has resolved placements without an observed hotspot overlap; its preview is `BLOCKED_EVIDENCE / PATH_SPATIAL_ASSOCIATION_UNPROVEN`. Product choices are derived dynamically from bound evidence; these are this capture's results.

## Implemented architecture

Deterministic adapters parse timing rows and source-line provenance. Registered imports verify capture/artifact hashes and exact engineering context. The authenticated local report service stores bounded normalized records in a private owner-scoped file repository with an integrity key, authenticated envelopes, atomic writes and fail-closed reads. The capture projection resolves canonical STA/DEF instance identities and correlates placements with reported hotspot boxes only within comparable contexts.

The existing canvas viewer renders a timing-related placement subset plus congestion boxes. Dashed placement sequences illustrate reported pin order (including clock pins), not routed wires, active arcs, layers or distances. Unresolved instance gaps are not connected. Saved evidence currently lacks normalized die/core boundary geometry; viewport padding is not a physical boundary. Marker source excerpts and DEF source lines remain inspectable.

Explicit preview requests bind the authenticated saved capture, manifest, imported report and selected path. The server resolves historical evidence, prepares deterministic assessments and returns actual states, confidence ceilings, missing evidence and non-executable investigation suggestions. Selection issues no request. Switching paths clears the preview and aborts its outstanding request; a late response cannot publish into the new selection.

## Limits and defensible answers

- **Why OpenROAD?** It supplies inspectable genuine EDA artifacts for this reproducible case study. Commercial EDA format compatibility is not fully verified; no commercial license or deployment is claimed.
- **What is negative setup slack?** Reported required time is smaller than reported arrival time for the selected setup check. It is a reported violation, not an independently rerun signoff result.
- **How are timing and placement correlated?** Source pin instance names resolve uniquely to DEF instance coordinates, with explicit canonicalization/ambiguity rules and complete run/context matching. Inclusive point-in-reported-box testing establishes overlap.
- **Why is correlation not causation?** A placed point in a congestion box does not establish the routed path, parasitics, active conditional timing arc or a controlled before/after result.
- **How is provenance preserved?** Capture manifest/artifact checksums, authenticated ingestion identity, historical context, parser identity and source lines accompany evidence. A checksum is source identity, not signoff certification.
- **Why not set unknown values to zero?** Zero is a measurement. Missing report-wide WNS/TNS, cell/net contributions and other unsupported fields stay unavailable.
- **Why no cell/net percentage chart?** Supported rows expose generic pin increments and net labels, without classified active cell arcs, numeric driver/load net contributions and a reconciled data-only denominator. Clock-side contributions cannot silently become data delay. `delay_breakdown_status` remains `UNAVAILABLE`; there are no fabricated totals.
- **Why INCONCLUSIVE?** The geometric fact is supported; evidence needed to establish the proposed routing mechanism and its impact is absent. No timing-closure or native ECO outcome is claimed.
- **What was the performance bottleneck?** Rebuilding the canonical placement index for each timing path: 906 constructions per reload. Batch-scoped indexing reduced that to six while retaining per-path context checks. Stage 1 cold/warm reloads improved from 15.38/13.57 seconds to 4.02/3.99 seconds. The historical 142-second outlier was not reproduced or explained. No speculative persistent projection cache was added.
- **How is Build 4 validated?** Focused source/security/launcher tests, TypeScript, genuine local Chromium acceptance against the new compiled package, comparable reload measurements, authenticated real preview/recovery/stale-selection checks, owned shutdown/restart and protected-file hashes. Exact executed results and limitations belong to `.verification/build4-release-20261016/REPORT.md`; this guide is not a substitute for that acceptance record.
- **How would commercial adapters be added?** Through versioned format adapters with genuine fixtures, explicit units/context and source-line proofs, unsupported-format refusal and independent ground-truth tests. Existing adapters do not establish universal compatibility.
- **What remains before autonomous Physical Design?** Validated live state acquisition, tool-specific capability/approval boundaries, measured controlled outcomes, commercial-format validation and independently evaluated optimization. Advanced Engineering Memory, Knowledge Graph, Digital Twin and autonomous loops are future work, not release claims.

## Offline Windows demonstration

This is a compiled Node demo, not a standalone executable. Keep the package under its matching installation with **Node.js 24**, already installed matching dependencies/lockfile, registered genuine input files and the existing private store/key. No downloads or private artifacts are included.

Double-click `launch_chipscope_demo.cmd` in the Build 4 package. It wraps `Launch.ps1` with fixed arguments. The package-relative install root is resolved automatically. In the accepted checkout the existing relative `.verification/layout-20261011/private-profile` is used; otherwise the default local application-data profile is used. For another configured existing profile or port, use PowerShell:

```powershell
./Launch.ps1 -InstallRoot '<matching installation>' -ProfileBase '<existing private profile base>' -Port 3000
```

The launcher verifies package/dependency/input/store integrity before starting the loopback server and prints `http://127.0.0.1:3000`. A missing/corrupt store/key is a refusal, not permission to recreate it. It does not open a browser automatically. Open the printed URL in a supported installed browser, select Report Explorer → Load saved capture, inspect physical evidence, choose a comparison path and explicitly request its investigation preview.

Type **STOP** and Enter in the owning console, or Ctrl+C, and wait for `ownedServerClosed:true`. Restart with the same installation/profile and explicitly restore the saved capture again. Local authentication remains restricted to non-production loopback use. External AI and native actions remain disabled. Application HTTP/fetch guards and self-only browser CSP are not an OS firewall and do not isolate unrelated host processes. This package remains tied to its matching installation and private data; it is not a portable public deployment.
