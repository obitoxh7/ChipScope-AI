# CHIPScope AI Build 7.1 — offline local

Run `launch_chipscope_demo.cmd` using the existing Node 24 installation,
matching installed dependencies and original registered capture/private profile.
This package follows Build 7's local authentication, loopback-only server,
integrity preflight, disabled external AI and disabled native execution.
Type STOP followed by Enter in the launcher's console to close its owned server.
No new ORFS, Docker or native implementation run is needed.

In Report Explorer, load the saved genuine Ibex capture, then load verified DEF
physical evidence. The source panel identifies the pinned SKY130HD LEF checksum
and supported geometry count. Select “Verified LEF placement boxes + origins”
to display purple source-backed SIZE rectangles; blue points retain DEF origins.
The minimap continues to show origin density. The instance inspector provides
DEF placement/orientation and LEF macro/SIZE source lines. Use Reported origins
to return to the accepted point representation.

Origin-in-hotspot and positive-area footprint-overlap counts are separate.
Touching box edges alone do not constitute footprint overlap. Neither proves
congestion causation. Path 226 retains INCONCLUSIVE / LOW; path 101 retains
BLOCKED_EVIDENCE. Timing, QoR, ECO candidates, graph and memory retain their
accepted semantics. These rectangles are placement extents, not routed wires,
pin locations or obstruction geometry. Cyan flylines remain illustrative.

The optional snapshot field is compatible with older saved captures. Missing or
unverified LEF disables footprint mode while origin inspection remains available.
A missing/tampered packaged payload fails launcher integrity preflight; this
stronger package refusal does not silently bypass integrity to enable fallback.
Technology asset provenance and licensing are in `technology/sky130hd/SOURCE.md`.

Build 7 remains frozen separately. No FPS, reload-time, timing improvement,
electrical drive, routed length or signoff claim is made by this package.
