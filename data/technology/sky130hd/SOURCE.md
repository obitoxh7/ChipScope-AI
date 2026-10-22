# SKY130HD placement geometry source

This is a byte-for-byte copy of the existing local OpenROAD-flow-scripts
`flow/platforms/sky130hd/lef/sky130_fd_sc_hd_merged.lef`, selected by that
platform's `config.mk` SC_LEF setting. It was not downloaded for this build.
SHA-256: `1846913989364748783c84c828d5dbc2168d7b2e0f29debcc58c29711c716a1e`.
Size: 2,326,814 bytes. Original SkyWater copyright, Apache-2.0 notice and
per-cell notices remain in the LEF. This is a public technology asset, not
private captured design evidence.

Every distinct master in the genuine registered Ibex DEF is present (165
masters, 21,297 placed instances). Platform selection and exact membership
establish compatibility for this geometry subset; no electrical/corner or
signoff compatibility is asserted. Source location and checksum were recorded
in `.verification/build7.1-20261022/lef-source.json`.

The bounded reader extracts MACRO SIZE, ORIGIN and SYMMETRY, retaining source
lines. It does not extract pins, obstructions, wire shapes or electrical data.
The LEF/DEF 5.8 MACRO SIZE definition places the lower-left of the oriented
placement box at the DEF COMPONENT placement point. E/W/FE/FW swap dimensions;
N/S/FN/FS preserve placement extents. ORIGIN shifts local shapes and does not
move the SIZE placement extent. Nonzero ORIGIN is retained without claiming
pin geometry. Reference:
https://coriolis.lip6.fr/doc/lefdef/lefdefref/LEFSyntax.html

Positive-area rectangle intersection excludes boundary-only contact. The old
inclusive origin-in-hotspot relationship remains separately available. Neither
relationship proves congestion causation or changes investigation verdicts.
