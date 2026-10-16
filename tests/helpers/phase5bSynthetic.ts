import { createHash } from 'node:crypto';
import { createRun } from '../../src/lib/engineering/evidence';
import type { HypothesisInput } from '../../src/lib/engineering/hypotheses';
import { parseReportLocally } from '../../src/lib/parser';
import { parseOpenstaDiagnosticUnits, parseOpenstaPathDiagnostics, type OpenstaDiagnosticInput } from '../../src/lib/openstaDiagnostics';
import { parseCongestionHotspotEvidence, parseDefPlacementEvidence } from '../../src/lib/spatialEvidence';

// Explicit isolated synthetic grammar tests; never written into a real package.
export const diagnosticRow = (values: Array<string|null>, description: string) => values.map((v,i)=>(v || '').padStart(i === 0 ? 6 : 10)).join('')+'   '+description;
export function diagnosticFixture(time = 'ns', cap = 'pF') {
  const context = {ownerId:'synthetic-owner',projectId:'synthetic-project',workspaceId:'synthetic-workspace',design:'synthetic-chip',runId:'synthetic-run',stage:'route',corner:'TT',mode:'functional',scenario:'functional-TT'};
  const rows = [
    `Report: setup\nTime Unit: ${time}\nDesign: synthetic-chip\nRun ID: synthetic-run\nStage: route\nCorner: TT\nMode: functional\nScenario: functional-TT`,
    'Startpoint: launch (register clocked by clk)','Endpoint: out[2] (output port clocked by virtual)','Path Group: virtual','Path Type: max','',
    'Fanout       Cap      Slew     Delay      Time   Description','-------------------------------------------------------------------------------------',
    diagnosticRow([null,null,null,'0','0'],'clock clk (rise edge)'),
    diagnosticRow([null,null,null,'0','0'],'clock source latency'),
    diagnosticRow(['2','14','127','449','1651'],'v launch/Z9 (VENDOR_Z_STORAGE)'),
    diagnosticRow([null,null,null,null,null],'data_bus[2] (net)'),
    diagnosticRow([null,null,'128','1','1652'],'v logic/P7 (ANY_PDK_CELL)'),
    diagnosticRow(['0','0','213','219','1871'],'^ logic/Z9 (ANY_PDK_CELL)'),
    diagnosticRow([null,null,null,null,null],'output_bus[2] (net)'),
    diagnosticRow([null,null,'214','2','1873'],'^ out[2] (out)'),
    diagnosticRow([null,null,null,null,'1873'],'data arrival time'),
    diagnosticRow([null,null,'0','2000','2000'],'clock virtual (rise edge)'),
    diagnosticRow([null,null,null,'10','2010'],'clock network delay (ideal)'),
    diagnosticRow([null,null,null,'0','2010'],'clock reconvergence pessimism'),
    diagnosticRow([null,null,null,'-1','2009'],'clock uncertainty'),
    diagnosticRow([null,null,null,null,'2009'],'data required time'),
    '-------------------------------------------------------------------------------------',
    diagnosticRow([null,null,null,null,'2009'],'data required time'),
    diagnosticRow([null,null,null,null,'-1873'],'data arrival time'),
    '-------------------------------------------------------------------------------------',
    diagnosticRow([null,null,null,null,'-250'],'slack (VIOLATED)'),
  ];
  const text = rows.join('\n'), fileName = 'synthetic-fixed.rpt', sha = (s:string)=>createHash('sha256').update(s).digest('hex');
  const report = parseReportLocally(text,fileName), path = report.metrics.timing_paths![0];
  const unitText = ` time 1${time}\n capacitance 1${cap}`;
  const parserInput: OpenstaDiagnosticInput = {text,fileName,artifactSha256:sha(text),reportId:report.id,path,context,
    units:parseOpenstaDiagnosticUnits(unitText,'synthetic-units.log',sha(unitText)),freshness:'CAPTURED_SNAPSHOT'};
  const input: HypothesisInput = {run:createRun([report],context,'synthetic-container','Synthetic diagnostic inputs','2026-10-05T00:00:00.000Z'),
    selection:{reportId:report.id,timingPathId:path.id!},freshness:'CAPTURED_SNAPSHOT',
    placement:parseDefPlacementEvidence('UNITS DISTANCE MICRONS 2000 ;\nCOMPONENTS 2 ;\n- launch VENDOR_Z_STORAGE + PLACED ( 0 0 ) N ;\n- logic ANY_PDK_CELL + PLACED ( 5000 7000 ) N ;\nEND COMPONENTS','synthetic-placement.def',context),
    congestion:parseCongestionHotspotEvidence('CONGESTION HOTSPOT synthetic-hotspot: BBOX (2, 3) - (4, 5) um','synthetic-congestion.rpt',context)};
  input.diagnostics = parseOpenstaPathDiagnostics(parserInput);
  return {input,parserInput,path,diagnostics:input.diagnostics};
}
