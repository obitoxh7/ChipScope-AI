import { createRun } from '../../src/lib/engineering/evidence';
import { derivePathHypotheses, type HypothesisInput } from '../../src/lib/engineering/hypotheses';
import { parseReportLocally } from '../../src/lib/parser';
import { parseDefPlacementEvidence, parseCongestionHotspotEvidence } from '../../src/lib/spatialEvidence';

/** Deliberately synthetic, technology-neutral isolated policy fixture. */
export function hypothesisFixture(): HypothesisInput {
  const context = {ownerId:'synthetic-owner',projectId:'synthetic-project',workspaceId:'synthetic-workspace',design:'synthetic-chip',runId:'synthetic-run',stage:'route',corner:'TT',mode:'functional',scenario:'functional-TT'};
  const report = parseReportLocally(['Report: setup','Time Unit: ns','Design: synthetic-chip','Run ID: synthetic-run','Stage: route','Corner: TT','Mode: functional','Scenario: functional-TT',
    'WNS: -0.25 ns','Startpoint: launch/Q','Endpoint: capture/D','Path Group: clk','Path Type: max','Point Incr Path','----------------',
    'launch/Q (FLIPFLOP_VENDOR_Z) 0.02 0.02','logic/Y (CELL_VENDOR_Z) 0.03 0.05','data arrival time 0.05','slack (VIOLATED) -0.25 ns'].join('\n'),'synthetic-timing.rpt');
  const run = createRun([report],context,'synthetic-container','Synthetic policy inputs','2026-10-04T00:00:00.000Z');
  const placement = parseDefPlacementEvidence(['UNITS DISTANCE MICRONS 2000 ;','COMPONENTS 2 ;','- launch FLIPFLOP_VENDOR_Z + PLACED ( 0 0 ) N ;','- logic CELL_VENDOR_Z + PLACED ( 5000 7000 ) N ;','END COMPONENTS'].join('\n'),'synthetic-placement.def',context);
  const congestion = parseCongestionHotspotEvidence('CONGESTION HOTSPOT synthetic-hotspot: BBOX (2, 3) - (4, 5) um','synthetic-congestion.rpt',context);
  return {run,selection:{reportId:report.id,timingPathId:report.metrics.timing_paths![0].id!},freshness:'CAPTURED_SNAPSHOT',placement,congestion};
}
export const assess = (input = hypothesisFixture()) => derivePathHypotheses(input);
export const selectedPath = (input: HypothesisInput) => input.run.reports[0].metrics.timing_paths![0];
