import { diagnosticFixture } from './phase5bSynthetic';
import { DIAGNOSTIC_CAPTURE_PLAN } from '../../src/lib/engineering/captureContract';
import { DiagnosticCaptureRegistry, type RegisteredCaptureSource } from '../../server/diagnosticCapture';
import { sha256 } from '../../server/phase4Target';

/** Isolated synthetic registered bytes; never actual EDA evidence. */
export function captureFixture() {
  const f=diagnosticFixture('ps','fF'), bytes:Record<string,Buffer>={};
  bytes[f.parserInput.fileName]=Buffer.from(f.parserInput.text);
  bytes['synthetic-units.log']=Buffer.from(' time 1ps\n capacitance 1fF');
  bytes['synthetic-recipe.tcl']=Buffer.from('report_units\n'+DIAGNOSTIC_CAPTURE_PLAN.templates.OPENSTA_EXPANDED_SETUP_V1.command);
  const h=sha256('synthetic input');
  const source:RegisteredCaptureSource={reference:'synthetic-registered',ownerId:'synthetic-owner',format:'OPENSTA_FIXED_TEXT',
    state:{schemaVersion:1,origin:'HISTORICAL_CAPTURE',context:{...f.input.run.context},registrationSha256:h,captureId:'synthetic-capture',
      tool:{imageId:'sha256:'+h,executableSha256:h,reportedVersion:'synthetic'},inputs:{loadedDatabaseSha256:h,exportedSnapshotSha256:h,libertySha256:h,sdcSha256:h,rcSha256:h},
      analysis:{recordedTimingLabel:'synthetic-timing',runtimeInventorySha256:null,parasiticArtifactSha256:null},routing:{recordedRoutingLabel:'synthetic-route',segmentsSha256:null,referenceSha256:null},
      preparation:{scriptSha256:sha256(bytes['synthetic-recipe.tcl']),recipeVersion:null},event:{capturedAt:null,sequence:null,executedPlanVersion:null},freshness:'CAPTURED_SNAPSHOT'},
    selection:{reportId:f.parserInput.reportId,path:structuredClone(f.path)},artifacts:[
      {role:'TIMING_REPORT',fileName:f.parserInput.fileName,sha256:sha256(bytes[f.parserInput.fileName])},
      {role:'UNIT_LOG',fileName:'synthetic-units.log',sha256:sha256(bytes['synthetic-units.log'])},
      {role:'RECIPE',fileName:'synthetic-recipe.tcl',sha256:sha256(bytes['synthetic-recipe.tcl'])},
    ],read:name=>{if(!bytes[name])throw new Error('Missing synthetic bytes');return bytes[name];}};
  const resolve=()=>new DiagnosticCaptureRegistry(source).resolve(source.ownerId,{sourceRef:source.reference});
  return {...f,bytes,source,resolve};
}
