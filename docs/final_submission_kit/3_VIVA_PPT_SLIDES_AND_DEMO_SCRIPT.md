# 3. Viva slides and live demonstration

This Markdown document contains exactly 15 slide outlines. It is not a PowerPoint file. Transfer the content into your institution's presentation template. Use VERIFICATION.md for the final accepted release/test/performance figures; do not replace them with targets or guesses.

## Slide 1 — ChipScope AI: source-bound engineering evidence

**Content:** Student/institution details; genuine Ibex SKY130HD investigation; local evidence application; explicit limits.  
**Visual:** Project title and an actual application screenshot.  
**Speaking notes:** “I built a system that connects timing and physical observations while preserving where each observation came from. It helps an engineer investigate; it does not claim to perform signoff.”  
**Likely examiner question:** What is your own contribution rather than OpenROAD's?

## Slide 2 — Where the project fits in RTL-to-GDSII

**Content:** Synthesis → floorplan → placement → CTS → routing → extraction/verification; reports are outputs of these stages.  
**Visual:** A simple pipeline with ChipScope beside the report outputs.  
**Speaking notes:** “Upstream EDA tools implement/analyze a design. My application consumes captured results and connects compatible evidence. I did not create a new STA engine or manufacture this chip.”  
**Likely examiner question:** Does a completed route mean the chip passed signoff?

## Slide 3 — The engineering problem

**Content:** Separate report files; naming differences; units/scopes; path-index mismatch; danger of unsupported causal claims.  
**Visual:** Timing/DEF/congestion files joined through a capture identity.  
**Speaking notes:** “A slack number is incomplete without its context. A plot is misleading if a missing value becomes zero or if an origin is drawn as a real footprint.”  
**Likely examiner question:** Why not simply search for the same instance string in all reports?

## Slide 4 — Genuine input evidence

**Content:** Three artifacts; 301 paths; 21,297 placed origins; 11 markers; 165 master names; 1,000 DBU/µm.  
**Visual:** Actual capture/source-provenance panel with hashes.  
**Speaking notes:** “These are observed dataset values, not production constants. I preserve the original reports and their checksums. The recorded tool version remains unknown, so some compatibility claims stay blocked.”  
**Likely examiner question:** What does a checksum prove, and what does it not prove?

## Slide 5 — Real application architecture

**Content:** React/TypeScript; Express/Node; registered ingestion; normalized reports; authenticated storage; shared projection; offline packaging.  
**Visual:** File 2's architecture diagram.  
**Speaking notes:** “The server owns authenticated ingestion and reconstruction. The UI sends selection identifiers instead of supplying its own trusted engineering verdict. The offline package serves compiled assets.”  
**Likely examiner question:** Which operations are authoritative on the backend?

## Slide 6 — Source identity and normalized evidence

**Content:** File SHA-256; report/source range; owner/run/corner/mode/scenario; canonical ns; unknowns retained; native/imported/historical IDs distinct.  
**Visual:** Path 226 binding: native 226, imported 125, lines 27957–28079.  
**Speaking notes:** “I bind selections through provenance, not endpoint similarity or a reused integer. Canonical units let compatible numbers be compared without hiding the original source.”  
**Likely examiner question:** Why can endpoint equality fail to identify one archived timing path?

## Slide 7 — Evidence Graph

**Content:** Path → stage → occurrence → instance → placement; hotspot/source relationships; observed versus derived; causation unverified; bounded navigation.  
**Visual:** Actual Graph Explorer neighborhood.  
**Speaking notes:** “Two visits to one instance remain two occurrences. They still refer to one canonical physical instance. Graph navigation exposes the source references behind a relationship.”  
**Likely examiner question:** Why separate an occurrence from an instance?

## Slide 8 — Two honest investigation outcomes

**Content:** Path 226: −0.5332 ns, geometric association, INCONCLUSIVE/LOW. Path 101: −1.3749 ns, BLOCKED_EVIDENCE, spatial association unproved.  
**Visual:** Side-by-side genuine preview panels or exported reports.  
**Speaking notes:** “Path 101 is worse by slack but cannot be called congestion-caused. Refusal is a correct engineering outcome when the necessary evidence is absent.”  
**Likely examiner question:** Does the overlap on Path 226 prove congestion caused its delay?

## Slide 9 — Bounded physical evidence snapshot

**Content:** Real DIEAREA 510.555 × 510.555 µm; full placed-origin mode; reported boxes; source inspector; missing core/footprints/routes explicit.  
**Visual:** Genuine all-origin Canvas screenshot with yellow die outline.  
**Speaking notes:** “The blue markers are origins, not cell rectangles. Padded viewing bounds are not the die or core. Dashed sequences show reported order, including unclassified clock traversal.”  
**Likely examiner question:** What additional input is needed to draw verified cell footprints?

## Slide 10 — Captured QoR and association rankings

**Content:** 162 negative paths; separate recovery/core/vclk/gating groups; per-group minimum/slack sum; distinct-path instance counts; geometric association priority.  
**Visual:** Actual QoR group selector, bounded instance list and hotspot list.  
**Speaking notes:** “Core-clock setup has 100 captured negative paths and subset sum −120.5572 ns; vclk setup has 62 and −29.0824 ns. I do not merge them into design TNS. Repeated visits count once per path.”  
**Likely examiner question:** Why can a frequently visited clock buffer rank highly without being a proven failure cause?

## Slide 11 — Read-only ECO investigation candidates

**Content:** Exact master consistency; lexical family/variant; no invented replacements; up to three supported long origin hops; provenance and gaps.  
**Visual:** Candidate panel and the 369.160 µm Path 226 hop.  
**Speaking notes:** “A suffix is observed, not a drive ranking. The long hop is a place to investigate, not a guaranteed buffer site. Matching libraries, legality and before/after timing are still required.”  
**Likely examiner question:** Can you legally replace every `_1` cell with `_2`?

## Slide 12 — Engineering Memory and evidence export

**Content:** Server-derived authenticated history; duplicate save preserves ID/time; refresh/restart persistence; current-path versus historical Markdown; no learned optimization claim.  
**Visual:** Actual memory detail plus a downloaded report.  
**Speaking notes:** “I can reproduce what was investigated and under which source/algorithm versions. That archive is not autonomous learning. Exporting a result does not run another investigation.”  
**Likely examiner question:** What is the difference between saving a hypothesis and validating an optimization?

## Slide 13 — Verification and security

**Content:** Focused/adverse/full tests; genuine Chromium; actual Windows launcher; payload hashes; protected releases; loopback auth; external AI/native execution disabled.  
**Visual:** Actual final result table from VERIFICATION.md and a genuine browser screenshot.  
**Speaking notes:** “Compilation alone is insufficient. The release verdict requires real packaged interaction and preservation checks. Tcl literal safety also does not establish command or loaded-state compatibility, so executable export remains blocked.”  
**Likely examiner question:** How did you test stale responses and corrupted records?

## Slide 14 — Performance and limitations

**Content:** Repeated comparable before/after trials; retained outliers; API versus drawing costs; final accepted Canvas result; no fixed FPS claim; missing routed/parasitic/ECO evidence.  
**Visual:** Actual measured median/range table, never fabricated benchmark bars.  
**Speaking notes:** “I measured before changing the viewer. If a candidate fails its workload or breaks correctness, I do not keep it merely to advertise an improvement. JavaScript heap does not include all GPU/native memory.”  
**Likely examiner question:** How do you distinguish a real speedup from host variation?

## Slide 15 — Contribution and next steps

**Content:** Provenance/identity safety; deterministic grouping/deduplication; honest refusal; reproducible investigation; future compatible library/routing inputs and controlled ECO validation.  
**Visual:** Four boxes: observe → bind → investigate → validate, with the last clearly future for ECO outcomes.  
**Speaking notes:** “The contribution is a defensible evidence workflow and educational engineering tool. Future optimization must be authorized, bounded and validated. I can explain both what the system knows and what it cannot prove.”  
**Likely examiner question:** What is the single most important next prerequisite for safe automated ECOs?

## Exact three-minute live demonstration running order

Rehearse this 180-second schedule. Click timing is environment-dependent; a slow operation triggers the backup plan instead of unsupported narration. Before the demo, check Node/dependencies/profile, keep the source files intact, confirm port 3000 is available and arrange the browser/launcher windows. Do not reinstall, regenerate a design or start a native flow during the presentation.

| Time | Action and exact short narration |
|---|---|
| 0:00–0:20 | Double-click the accepted release's `launch_chipscope_demo.cmd`; show the owning terminal, then open localhost. Say: “The launcher verifies this compiled local package and its existing evidence profile. Native execution and external AI are disabled.” If startup exceeds the slot, switch to the backup. |
| 0:20–0:35 | Report Explorer → Load saved capture. Say: “These three genuine Ibex artifacts provide 301 paths, 21,297 origins and 11 congestion markers. Checksums and context stay attached.” |
| 0:35–0:55 | Select native path 226 and request its preview. Say: “This −0.5332 ns path has a geometric association, but the routing hypothesis stays INCONCLUSIVE with LOW confidence. Association is not causation.” |
| 0:55–1:10 | Select native path 101; request its preview. Say: “The worse −1.3749 ns slack does not prove congestion. The required spatial association is unproved, so the investigation is blocked.” |
| 1:10–1:25 | Open a Graph Explorer stage, occurrence, instance and placement. Say: “Reported visits and canonical physical instances have different identities, with source references at each relationship.” |
| 1:25–1:50 | Return to path 226; request its preview again while loading verified DEF physical evidence. Switch to all DEF origins and fit. Say: “This is the real die boundary and source origins. The path span is partial because a port gap is retained. These dashed lines are not routed wires.” |
| 1:50–2:10 | Show QoR core_clock and vclk groups separately; inspect one ranked instance or hotspot without changing the selected path. Say: “Captured-subset slack summaries remain group-scoped. A repeated visit counts once per failing path; ranking is association frequency.” |
| 2:10–2:30 | Show candidate master consistency and the longest supported hop; download current Markdown. Say: “This master/variant and 369.160 µm hop justify investigation only. No replacement, legal buffer site or improvement is predicted. Downloading sends no second investigation.” |
| 2:30–2:50 | Save the current preview and open Engineering Memory. Say: “The authenticated historical record survives refresh/restart. A repeat save keeps its original ID and timestamp. This is evidence memory, not autonomous learning.” |
| 2:50–3:00 | Say: “My contribution is source-grounded engineering investigation with explicit uncertainty. Core, footprints, routed parasitics, validated ECOs and executable Tcl compatibility are not claimed.” Stop the owning launcher with STOP if the panel requests closure. |

## Backup demonstration plan

1. Keep the final accepted Markdown reports, manifest/result summaries and genuine screenshots listed in VERIFICATION.md accessible locally. Test opening them without a network connection before the viva.
2. If the browser fails, show those saved artifacts and label them **previously recorded acceptance evidence**, not a live successful run. Show source ranges and the two different outcomes first.
3. If Build 7 refuses startup, preserve the error and use the frozen Build 6 package only after stopping your own failed launcher. Explicitly state that Build 7-only QoR/candidate screens are then shown from recorded accepted evidence, not from Build 6.
4. If the capture/profile is unavailable, do not create a new integrity key or edit a saved record. Use the offline diagrams/reports and explain the integrity refusal. Missing evidence is not an excuse to substitute synthetic results.
5. If a latency spike consumes the schedule, skip optional pan/zoom repetitions or the second download. Preserve the two witness outcomes, identity explanation and limitation statement.

## Last rehearsal checklist

- Use the exact accepted package/commit in VERIFICATION.md; check the source ranges instead of assuming imported index 226 means native path 226.
- Confirm all requested screenshots are genuine project screens. No decorative mockup should be presented as an experimental result.
- Memorize the distinction between minimum captured slack and design WNS, and between a subset slack sum and design TNS.
- Read the two outcome explanations and prepare to explain why a blocked diagnosis is correct.
- Know where the original reports, tests, source modules and launcher live. The detailed walkthrough is your backup technical map.
