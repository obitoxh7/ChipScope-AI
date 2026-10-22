# 4. Top 50 VLSI physical-design and project interview questions

These are prepared technical questions, not a named company's internal interview bank. Give the short technical answer first, then connect it to the real project. Do not claim tape-out, signoff, autonomous learning or ECO improvement that the evidence does not establish.

These 50 answers describe accepted Build 7.1. [Current verification and scope limits](README.md#build-71-documentation-verification) link the actual source and retained acceptance records; older Build 7 results remain historical. Cell placement boxes are now available through an optional verified LEF layer, while pin geometry, routed wires and validated ECO outcomes remain unavailable.

## Q1. Explain RTL-to-GDSII and identify where your project fits.

**Answer:** RTL is synthesized into a technology-mapped netlist, then implemented through floorplanning, power planning, placement, clock-tree synthesis, routing, extraction and verification. The process is iterative. GDSII represents physical layout data, not proof that every signoff requirement passed. ChipScope consumes captured implementation/timing reports; it does not perform this entire flow. Its contribution is connecting source-bound observations for investigation.

## Q2. What is the difference between synthesis and placement?

**Answer:** Synthesis maps logical behavior into library cells and connectivity under constraints. Placement assigns physical locations to instances and optimizes physical objectives while respecting legal locations and restrictions. Physical synthesis/optimization can blur the boundaries, but the logical and geometric roles remain distinct. A synthesizable design is not automatically placed, routed or timing-closed. In ChipScope, timing-cell names must resolve to actual supported DEF instances before a geometric claim is made.

## Q3. What decisions belong to floorplanning?

**Answer:** Die/core dimensions, macro arrangement, pin access, utilization targets, placement blockages, channels and power-delivery planning strongly affect later placement and routing. Floorplan quality influences congestion and timing feasibility. A die boundary alone does not identify the core or prove enough routing capacity. ChipScope displays verified DIEAREA and explicitly leaves core-boundary evidence unavailable.

**Follow-up:** Why might two floorplans with the same area have very different routability?

## Q4. How do utilization and placement density differ?

**Answer:** Utilization describes occupied versus available area under a specified definition; density may describe occupancy locally or within placement regions. Tool definitions and denominators matter. The same global utilization can hide crowded local areas, macro channels or pin-access problems. Increasing utilization is not a free area improvement. The current capture projection does not infer either quantity from the visual density of point markers.

## Q5. What is a standard-cell master, and how is it different from an instance?

**Answer:** A master defines a reusable cell's logical/physical/electrical characteristics through compatible library views. An instance is one use of that master in a design, with a unique design identity and placement. Thousands of instances can share one master. DEF origin and orientation are instance attributes; characterized delay depends on library/PVT/load/slew. A name such as `sky130_fd_sc_hd__buf_2` does not by itself provide those characterized values.

Build 7.1 matches all 165 genuine DEF masters to the pinned SKY130HD LEF and derives 21,297 instance placement boxes. For example, clkbuf_16 has source SIZE 9.2 × 2.72 µm; that is a physical dimension, not a delay or drive rating. Missing/unsupported geometry is withheld rather than guessed.

## Q6. Why are global placement and legalization separate concerns?

**Answer:** Global placement seeks useful approximate positions for objectives such as wirelength and density. Legalization places instances on valid rows/sites and removes forbidden overlaps while respecting constraints. Detailed placement further improves legal local arrangements. An origin or LEF placement rectangle being inside the die does not prove legalization or row/site compatibility. Build 7.1 verifies a supported SIZE rectangle and reported orientation; it does not validate a proposed replacement's legality or perform legalization.

## Q7. What does clock-tree synthesis do?

**Answer:** CTS distributes clock signals while managing insertion latency, skew, transition/capacitance constraints and physical effects. Clock buffering consumes area and routing resources. Clock behavior after CTS can differ materially from an ideal-clock assumption. Timing reports can include both launch and capture clock traversal. ChipScope preserves those reported stages but does not automatically call every displayed stage a data-path element.

## Q8. How can clock skew affect setup and hold differently?

**Answer:** For a simple same-frequency edge pairing, a later capture clock relative to launch can increase setup time available but reduce hold margin. The exact result depends on edge relationships, uncertainty, exceptions and clock modeling. One should not optimize skew for a single check while ignoring the others. Reported clock pin order alone does not prove effective skew for every path.

**Follow-up:** What changes when the path is multicycle or crosses generated clocks?

## Q9. Write a simple setup constraint.

**Answer:** For a simple register-to-register case, launch clock-to-Q plus maximum data-path delay plus setup requirement and relevant uncertainty must fit in the time available between launch and capture edges, including clock arrival differences. Setup slack is required arrival minus actual arrival under the modeled context. The simplified formula is a teaching aid; the real STA engine handles edge relationships, constraints and library checks.

## Q10. Write a simple hold constraint and explain why slowing the clock may not fix it.

**Answer:** Earliest launched data must not reach the capture input before the required hold interval around the applicable capture edge has elapsed. A simple hold slack compares earliest actual arrival with earliest required arrival. Since many hold checks concern closely related edges rather than a full extra cycle, increasing the period is not a general fix. Hold repair must also preserve setup and other constraints.

## Q11. What does negative slack prove?

**Answer:** It proves a reported check fails its modeled requirement in that specific analysis context, assuming the report/model is valid. It does not establish whether the cause is routing, cell sizing, skew, constraints, load, slew or another factor. Path 101 has −1.3749 ns slack but remains blocked for the requested congestion investigation because its required geometric association is unproved.

## Q12. Why can you not call the minimum and sum of your path list design WNS/TNS?

**Answer:** A captured list may be truncated, contain multiple paths to the same endpoint or omit analysis categories. Design-wide WNS/TNS require authoritative scope and the tool's counting definition. ChipScope calls its values Minimum Observed Captured Slack and Captured-Subset Negative-Slack Sum, with compatible group/check scopes kept separate. This avoids presenting a path-list statistic as complete design timing closure.

**Follow-up:** How would repeated endpoints affect a naïve sum over paths?

## Q13. Why must PVT, run, mode and scenario be preserved?

**Answer:** Delay and constraints depend on process, voltage, temperature, libraries, interconnect assumptions and operating mode. Different runs can also represent different designs or flow stages. Combining incomparable numbers creates an apparently precise but meaningless result. ChipScope compares explicit owner/project/workspace/design/run/stage/corner/mode/scenario axes before cross-report relationships. Missing context does not grant compatibility.

## Q14. What are false paths and multicycle paths?

**Answer:** A false-path exception excludes specified timing relationships from checks under the design intent. A multicycle exception changes the edge relationship or allowed cycles for a check. They must reflect functional intent rather than hide genuine violations. Incorrect exceptions can invalidate conclusions even if all remaining reported slack is positive. ChipScope does not prove that the upstream constraints fully express design intent.

## Q15. How do global routing and detailed routing differ?

**Answer:** Global routing plans approximate routes/resources over a coarser representation. Detailed routing assigns actual legal wire/via geometry while satisfying detailed design rules. Coarse region boxes or placement origins are not substitutes for either routed representation. ChipScope's dashed origin sequence is illustrative reported order; it does not reconstruct a legal routed connection or metal layer.

## Q16. What is congestion, and why is origin overlap insufficient evidence of utilization?

**Answer:** Routing congestion concerns demand relative to available routing resources under a defined model. Utilization/overflow require actual demand/capacity information. Origin membership and positive-area placement-box overlap provide geometric co-location, not demand, capacity, detour or timing effect. Build 7.1 retains these as separate noncausal associations; existing hotspot ranking still uses its accepted origin-based graph evidence. Layer/severity stay unknown when absent. More overlap records do not establish more timing-caused failures.

## Q17. What is the difference between DRC and LVS?

**Answer:** DRC checks geometric/layout rules such as spacing, width and enclosure under a rule deck. LVS checks extracted layout connectivity/devices against a reference schematic/netlist under its comparison rules. Passing one does not imply passing the other, timing closure or every manufacturing requirement. ChipScope's bounded origin viewer does not perform either signoff verification.

## Q18. Why do interconnect parasitics matter?

**Answer:** Resistance and capacitance affect propagation delay, transition, loading, noise and power. Their influence depends on topology, layers, geometry and coupling assumptions. A Manhattan distance between instance origins does not capture those effects. Even the same approximate distance can correspond to different electrical behavior. The application does not convert origin span into nanoseconds or an expected ECO gain.

## Q19. What is SPEF, and does your application support extracted parasitic analysis?

**Answer:** SPEF is a standard representation used for parasitic information, such as resistance/capacitance networks and associated names. Interpreting it requires compatible design identity and analysis context. The current accepted capture projection does not provide a source-backed SPEF contract. Its coverage matrix therefore marks extracted parasitics unavailable rather than treating an absent file as zero parasitics.

## Q20. Explain DEF, LEF and Liberty in one comparison.

**Answer:** DEF describes design-specific physical information such as instance placement; LEF supplies physical abstractions; Liberty supplies characterized logical, timing, constraint and power information. Build 7.1 matches exact DEF master names to a checksum-verified local SKY130HD LEF and reads MACRO SIZE, optional ORIGIN and SYMMETRY. It follows supported nested blocks, rejects conflicting definitions/invalid dimensions and retains source lines. Its optional placement boxes do not extract pins, obstructions, routes or electrical models. A matching filename or numerical cell suffix would not establish compatibility.

DEF placement locates the lower-left of the oriented SIZE box. For LEF width W and height H, N/S/FN/FS use W × H and E/W/FE/FW use H × W. ORIGIN affects local shapes, not an extra world displacement of this placement extent. Thus N and FS can have identical boxes while their pins differ. Geometry alone cannot authorize a replacement.

**Follow-up:** Why would rotating a DEF placement point around world (0,0) produce an incorrect instance box?

## Q21. What data is needed to compare two cell variants electrically?

**Answer:** Compatible characterized library views at relevant PVT, logic/arc equivalence, input slew, output load, constraint limits and the actual surrounding design are needed. Physical legality also needs compatible LEF/site/footprint information. A numerical suffix is only a naming token until those relationships are verified. A larger-looking suffix cannot establish a universal drive ratio, lower delay or legal substitution.

**Follow-up:** Could a stronger output cell make an upstream path worse?

## Q22. What are the tradeoffs of cell sizing?

**Answer:** Sizing can affect drive behavior, input capacitance, transition, area, leakage/dynamic power, congestion and physical legality. Improving one stage can increase load on its predecessor or alter hold behavior. A real optimization needs compatible libraries and design-level before/after checks. ChipScope shows observed variants and potential family investigation only; it does not predict an improvement from the suffix.

## Q23. When might buffering help, and why is a long origin hop not enough to decide?

**Answer:** Buffering can help some high-load or long-interconnect situations when evaluated with electrical and physical models. It can also add delay, load, area, power, congestion or hold problems. A legal buffer site and compatible connection topology must exist. A long origin hop is only a geometric priority for further investigation, not a verified net segment or guaranteed buffer location.

## Q24. What makes an ECO defensible?

**Answer:** Exact target/design identity, compatible library/physical data, a legal and authorized change, bounded execution, clear rollback/recovery and before/after verification are required. Functional, timing and physical effects must be checked in the required contexts. An executable command succeeding is weaker than proving the engineering objective passed. This release intentionally stops at read-only investigation candidates.

## Q25. Why is STA called static?

**Answer:** STA analyzes timing relationships using a timing graph and models rather than requiring explicit simulation of every input vector sequence. It still depends on correct constraints, libraries, parasitics and analysis assumptions. “Static” does not mean context-free or automatically complete. A displayed path is an analyzed observation under a context, not proof of all functional behavior.

## Q26. What is the difference between ideal and propagated clocks?

**Answer:** An ideal-clock model abstracts parts of physical clock distribution according to the analysis assumptions. Propagated analysis uses modeled clock network behavior more directly. Latency, skew and uncertainty must be interpreted in that context. The project preserves clock observations, but it does not infer an effective clock domain or active timing contribution merely from a clock-like cell or pin name.

## Q27. Why is a pin-row timing increment not automatically cell delay or net delay?

**Answer:** Report row formats and active timing relationships matter. A pin sequence can include clock paths, annotation rows, multiple contributors or missing classifications. Summing increments without establishing the active cell/net arcs can create a false denominator or double count. ChipScope exposes the reported diagnostic observation and leaves classified cell/net delay split unavailable when the contract does not prove it.

## Q28. What are recovery, removal and clock-gating checks?

**Answer:** Recovery/removal constrain asynchronous-control behavior relative to clock events; clock-gating checks constrain safe clock-control behavior. They differ from ordinary data setup/hold paths. The genuine capture has explicit asynchronous recovery and clock-gating endpoint descriptions. Build 7 separates those groups rather than merging every max-type captured path into one ordinary setup QoR scalar.

## Q29. How are OpenROAD and OpenSTA related to your application?

**Answer:** They are upstream EDA tools/engines responsible for implementation and timing analysis, while ChipScope is a separate evidence application consuming captured outputs. OpenSTA has a Tcl interface and standard design/library/constraint/parasitic inputs. ChipScope does not reimplement its timing engine or claim that reviewing a report equals running native analysis. External AI and native EDA execution remain disabled in the offline release.

## Q30. Why use Ibex and SKY130HD as the experiment?

**Answer:** The repository already contains a genuine captured Ibex implementation context with SKY130HD source reports and provenance. It supplies a realistic, reproducible example for testing identity and evidence integration. Ibex is the processor design; SKY130HD identifies the standard-cell library family in the technology ecosystem. Using this dataset is not a claim that the student designed Ibex, developed the PDK or fabricated a chip.

## Q31. How do you safely normalize units in a report parser?

**Answer:** Parse complete supported tokens, preserve explicit/declaration context and convert supported quantities into canonical units while retaining provenance. Reject malformed or contradictory quantities instead of accepting numeric prefixes. Keep missing values unavailable. The project preserves canonical nanoseconds and divides DEF placement DBU by declared units per micron; 254380 DBU / 1000 = 254.38 µm. LEF SIZE is already in microns and must not be divided again. Preserve original DBU and source lines as well as the derived bbox. A number without a compatible unit/scope is insufficient for comparison.

## Q32. Why should recommendations and observations be parsed differently?

**Answer:** A recommendation such as “reduce congestion by 20%” is not a measured congestion value. Section intent, source grammar and provenance determine whether text supports an observation. Domain-aware adapters prevent one report type or suggested action from becoming an unrelated engineering metric. A deterministic parser can still be wrong; adverse tests and source review are necessary.

## Q33. Why not remove all backslashes and brackets to match physical names?

**Answer:** Different EDA dialects use escaping rules, and aggressive unescaping can merge distinct identities. The project's resolver applies a restricted verified STA/DEF naming rule and explicitly reports exact, normalized, unresolved or ambiguous results. Duplicate candidates do not use last-write-wins. An unresolved name receives no fabricated placement.

**Follow-up:** What should happen when two DEF spellings normalize to the same candidate identity?

## Q34. How do you avoid double counting repeated visits to one instance?

**Answer:** Keep ordered occurrences in the graph but use a set of canonical instance IDs per captured path for association statistics. A path that visits u twice contributes one failing-path association to u. Another distinct negative-slack path contributes another association. Sorting uses distinct path count, worse supported slack and stable canonical identity. This is frequency ranking, not independently additive physical delay through u.

## Q35. What is the difference between SHA-256, HMAC and encryption?

**Answer:** A hash identifies byte content and detects changes against a trusted expected digest. HMAC authenticates a message using a secret key and also detects tampering relative to that key. Encryption protects confidentiality under its scheme. HMAC storage must not be described as encrypted storage. Losing/replacing an integrity key does not authenticate old records; the application refuses instead of silently recreating successful history.

## Q36. Why keep authentication and engineering provenance separate?

**Answer:** Authentication identifies who may access a stored record. Provenance identifies the source artifact and historical engineering context. A local authenticated user does not become the historical report's source author or prove cross-run compatibility. ChipScope preserves both contexts and enforces source hashes/scopes independently. Local loopback authentication is also not a claim of production cloud authentication.

## Q37. Does an Evidence Graph edge prove causation?

**Answer:** No. An edge can represent a reported relationship or deterministic derivation with source references. The existing graph's `INSTANCE_ORIGIN_OVERLAPS_HOTSPOT` edge is inclusive point-in-box evidence. Build 7.1 additionally computes separate projection records named `INSTANCE_ORIGIN_IN_HOTSPOT` and `INSTANCE_FOOTPRINT_OVERLAPS_HOTSPOT`; those are not new graph edges. The second requires positive-area rectangle intersection on both axes, excluding boundary-only contact and invalid/zero-area rectangles. Neither relation establishes a delay mechanism. The genuine 54/95 all-placement association counts do not alter Path 226's INCONCLUSIVE / LOW result or Path 101's BLOCKED_EVIDENCE result.

**Follow-up:** Can a footprint cross a region boundary even when its DEF placement point is outside the region?

## Q38. What is Engineering Memory in this project?

**Answer:** It is an authenticated immutable archive of server-derived historical investigations, with source/context/algorithm bindings. It supports explicit save, idempotent repeat save, history retrieval and persistence through refresh/restart. It does not rewrite old reports or claim a validated optimization outcome. A historical export uses its saved record, not silently backfilled current physical state.

## Q39. What would be required before calling the system self-learning?

**Answer:** Trustworthy action/outcome records, compatible contexts, measured before/after checks, negative examples, controlled evaluation and safeguards against invalid conclusions would be needed. Merely storing a hypothesis or ranking instances is not learning. A model that recommends actions also does not establish their legality or benefit. The current release makes no autonomous-learning claim.

## Q40. Why is your viewer a bounded snapshot rather than a complete digital twin?

**Answer:** It represents supported captured observations, including Build 7.1's optional LEF SIZE placement boxes. It still lacks verified core geometry, extracted pins/obstructions, routed wires, parsed SPEF and validated live design synchronization. A SIZE box is a placement extent, not every physical shape. The separate source panel/inspector identifies verified geometry, and absence of optional LEF retains origin-only inspection. The older coverage matrix and current Markdown exports still say footprint/dimensions unavailable because those paths were not extended; this is a documented implementation inconsistency, not evidence that the viewer exports a complete model. Historical Memory is not backfilled.

## Q41. Explain the Manhattan span and its gaps.

**Answer:** Between supported origin visits, the metric is |x₂−x₁|+|y₂−y₁| in microns. Consecutive same-instance pins are collapsed, later revisits remain distinct, and unsupported ports/identities break the sequence. Supported hops are not bridged across gaps. Path 226 has 32 supported hops and one port gap, so 1404.140 µm is a partial supported sum, not full routed length.

## Q42. What does the retained Build 7.1 QoR profiler actually compute?

**Answer:** It computes captured path/slack coverage, negative-path counts and compatible per-group observed minimum/negative sum. It uses literal matching source group headers and explicit check-scope evidence. The genuine 301-path set has 162 negative paths across separate groups. The core_clock setup subset sum is −120.5572 ns, while the vclk subset sum is −29.0824 ns. They are not merged into universal design TNS.

## Q43. Why can a clock buffer rank highly in the bottleneck list?

**Answer:** Many reported paths can traverse shared clock distribution, and the accepted reported sequence is not a fully classified data-only path. Frequency ranking therefore can highlight a clock-associated instance. This is a useful association count, not proof the buffer causes failures. The UI explains that distinction and preserves source/occurrence information for further analysis.

## Q44. How do you rank congestion regions without inventing severity?

**Answer:** Count distinct associated negative-slack captured paths, then distinct resolved instances visited by those paths, with a stable hotspot-ID tie-break. Separately count all unambiguous placed origins inside the source box. Deduplicate paths/instances. Keep unknown layer and severity explicit. These transparent counts yield Geometric Association Priority; they do not estimate routing utilization, capacity overflow, detour or timing causality.

## Q45. What is the difference between your candidate profiler and a real replacement recommender?

**Answer:** The candidate profiler observes consistent timing/DEF masters, lexical family/variant tokens, source origins, hotspot overlap and long supported hops. A real replacement recommender would need characterized equivalent alternatives, physical legality and before/after validation. This implementation emits no replacement list or numerical gain. Path 101 remains blocked for its investigation even when independent candidate observations are available.

## Q46. Why is a regex not enough to make Tcl safe?

**Answer:** Tcl substitution and command structure matter: `$`, `[]`, braces, semicolons, newlines and glob semantics can change interpretation if concatenated as source. The project tests literal byte serialization and exact object classes, rejects injected options/profile claims and keeps an empty validated-profile registry. Correct literal encoding still does not prove a local command signature, loaded context or read-only side effects. Executable export remains blocked.

**Follow-up:** Why must `report_net` refuse an instance target even if its name passes a character filter?

## Q47. How do you justify a Canvas performance change?

**Answer:** Profile the same source/capture/view/workload before and after, repeat measurements and retain outliers. Separate API/reload, drawing and interaction costs. Preserve object coverage, coordinate consistency, selection, hit testing, resize and device-scale behavior. A bounded static minimap raster can remove repeated drawing without changing source geometry, but its measured result and fallback must pass before acceptance. Do not claim zero jank or interpret JS heap as total GPU memory.

Accepted Build 7.1 three-trial medians were 0.233 → 0.240 s for origin pan/zoom, and 0.335 s in footprint mode. The first baseline trial may overlap a focused test, so these overall medians are descriptive; no isolated optimization or reload-speedup claim follows. Server report processing was about 1.27–1.73 s versus roughly 3.1–5.5 ms baseline Canvas background medians. That did not justify a worker. No new optimization, 60 FPS, memory reduction or 6.4-to-3.4-second improvement is claimed.

## Q48. How do you test stale responses and failures end to end?

**Answer:** Use real browser interactions and source-bound server responses. Abort/fail a preview request and confirm old results/exports clear, retry and confirm the genuine outcome, hold a real response while selecting another path, then release it and verify it cannot replace the new result. Unit tests alone do not establish that integrated behavior. Corrupt-record/key-loss tests use isolated test fixtures rather than damaging the original private store.

## Q49. Explain the end-to-end system design and release process.

**Answer:** Authenticate → recognize source bytes → parse/normalize → persist authenticated reports → restore compatible capture → build shared projection/graph → investigate and export → explicitly archive history. Development gates add focused/adverse tests, browser checks, preservation checks and commits. A release also requires full regression, compilation, payload manifest verification and actual Windows launcher/Chromium acceptance. The compiled package uses the existing Node/dependencies/private profile; it is not a standalone executable.

Build 7.1 adds the optional source-bound DEF/LEF snapshot → placement-box projection → viewer path. Existing records report 964 passing tests, actual CMD/Chromium acceptance and 3,054 protected files unchanged. A documentation review reads those records and verifies file integrity; it must not claim to have rerun them or rebuilt the release.

## Q50. What can ChipScope not do yet, and what is your strongest defensible contribution?

**Answer:** It cannot prove timing causality from overlap, reconstruct routed geometry, supply missing characterized libraries/parasitics, validate ECO benefit, perform signoff or autonomously learn fixes. Build 7.1 does supply verified LEF placement boxes, but its older coverage/export/graph contracts do not incorporate that layer. My contribution is a working source/identity-safe evidence workflow, bounded source-backed geometry, deterministic group-scoped analysis, duplicate-aware associations and honest refusal. Coherent geometry contracts and controlled electrical/physical before/after validation are future prerequisites for optimization and trustworthy outcome-based learning.

**Follow-up:** If a reviewer asks for the proof, open the actual source range, manifest, test log and accepted packaged behavior instead of relying on a screenshot alone.
