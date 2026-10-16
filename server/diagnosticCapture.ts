import { Buffer } from 'node:buffer';
import { CONTEXT_AXES, contextForAssertion, contextValue, contextsComparable } from '../src/lib/contextPolicy';
import { normalizeEngineeringQuantity, NUMBER_TOKEN } from '../src/lib/evidenceContract';
import { parseOpenstaDiagnosticUnits, parseOpenstaPathDiagnostics, validatePathDiagnostics } from '../src/lib/openstaDiagnostics';
import type { DiagnosticPathEvidence, RunContext } from '../src/lib/engineering/model';
import type { TimingPath } from '../src/types';
import type { InvestigationPlan } from '../src/lib/engineering/investigation';
import { CAPTURE_CONTRACT, DIAGNOSTIC_CAPTURE_PLAN, type CaptureClaim, type CaptureCompatibility, type CaptureEntry, type CaptureGapAvailability, type CaptureKind, type CaptureRawArtifact, type CaptureStateIdentity, type DiagnosticCaptureBundle, type CaptureExecutionReceipt } from '../src/lib/engineering/captureContract';
import { consumeCollectedRegistration } from './liveCapture';
import { canonical, exactKeys, immutable, nativeHeader, sha256, validContext } from './phase4Target';
import { verifiedCaptureExecutionContext, type VerifiedCapture } from './phase4Evidence';
import type { BrokerActionContext } from './edaBroker';

export interface RegisteredCaptureSource {
  /** Trusted collector/deployment configuration, never request metadata. */
  reference:string; ownerId:string; state:CaptureStateIdentity;
  format:'OPENSTA_FIXED_TEXT'|'OPENSTA_JSON';
  selection:{reportId:string;path:TimingPath};
  artifacts:Array<{role:CaptureRawArtifact['role'];fileName:string;sha256:string}>;
  read:(fileName:string)=>Uint8Array;
}
interface Seal { source:RegisteredCaptureSource; raw:Map<string,Buffer>; material:string }
const seals=new WeakMap<DiagnosticCaptureBundle,Seal>();
const executionScopes=new WeakMap<DiagnosticCaptureBundle,BrokerActionContext>();
const digest=(s:unknown):s is string=>typeof s==='string' && /^[a-f0-9]{64}$/.test(s);
const finiteJSON=(v:unknown):string=>JSON.stringify(v,(_k,x)=>{
  if(typeof x==='number' && !Number.isFinite(x))throw new Error('Nonfinite capture material.');return x;
});
function intact(bundle:DiagnosticCaptureBundle):Seal {
  const seal=seals.get(bundle);if(!seal || seal.material!==finiteJSON(bundle))throw new Error('Unissued or altered capture bundle.');
  for(const artifact of bundle.artifacts.filter(a=>a.status==='VERIFIED')) {
    if(sha256(seal.raw.get(artifact.id)!)!==artifact.sha256 || sha256(seal.source.read(artifact.fileName))!==artifact.sha256)throw new Error('Raw artifact changed after capture.');
  }
  return seal;
}
/** Authorization scope, never historical-principal equality or a normalized
 * provenance context. Only the existing verified deployment grant may map
 * historical owner/workspace; generic source registration grants no aliases. */
export function captureExecutionContext(bundle:DiagnosticCaptureBundle):BrokerActionContext {
  const seal=intact(bundle),grant=executionScopes.get(bundle);
  const context=grant||bundle.state.context;
  if(!validContext(context)||context.ownerId!==seal.source.ownerId)throw new Error('Capture has no verified execution scope.');
  return immutable(structuredClone(context));
}
const claimKinds:Record<CaptureClaim,CaptureKind[]>={
  ENDPOINT_IDENTITY:['TIMING_CHECK_IDENTITY'],ORDERED_PATH_IDENTITY:['TIMING_CHECK_IDENTITY','ORDERED_PATH_OBSERVATIONS'],
  ACTIVE_ARC_IDENTITY:['TIMING_CHECK_IDENTITY','ORDERED_PATH_OBSERVATIONS','ACTIVE_ARC_DELAY'],
  TIMING_VALUE_COMPARISON:['TIMING_CHECK_IDENTITY','TIMING_SUMMARY','UNIT_EVIDENCE'],
  ROUTING_MECHANISM:['TIMING_CHECK_IDENTITY','ACTIVE_ARC_DELAY','ROUTING_REFERENCE'],
};
/** Accept only process-issued verified snapshots. Serializing a bundle creates
 * an audit record, not an authority transferable to another caller/context. */
export function compareDiagnosticCaptures(left:DiagnosticCaptureBundle,right:DiagnosticCaptureBundle,claim:CaptureClaim):CaptureCompatibility {
  const result=(status:CaptureCompatibility['status'],...reasons:string[]):CaptureCompatibility=>({claim,status,reasons,causation:'unverified'});
  try {intact(left);intact(right);}catch{return result('UNAVAILABLE','UNISSUED_OR_CHANGED_RAW_CAPTURE');}
  if(!Object.hasOwn(claimKinds,claim))return result('UNAVAILABLE','UNSUPPORTED_CLAIM');
  if(!contextsComparable(contextForAssertion(left.state.context),contextForAssertion(right.state.context)))return result('INCOMPATIBLE','CONTEXT_MISMATCH_OR_UNKNOWN');
  if(left.state.freshness!=='CAPTURED_SNAPSHOT' || right.state.freshness!=='CAPTURED_SNAPSHOT')return result('UNAVAILABLE','STALE_OR_UNKNOWN_FRESHNESS');
  if(left.state.origin==='UNVERIFIED' || right.state.origin==='UNVERIFIED')return result('UNAVAILABLE','UNVERIFIED_ORIGIN');
  if(canonical([left.target.startpoint,left.target.endpoint,left.target.group,left.target.timingScope])!==canonical([right.target.startpoint,right.target.endpoint,right.target.group,right.target.timingScope]))return result('INCOMPATIBLE','TARGET_MISMATCH');
  for(const b of [left,right])for(const kind of claimKinds[claim]) {
    if(b.completeness.find(e=>e.kind===kind)?.status!=='CAPTURED')return result('UNAVAILABLE',`REQUIRED_${kind}_NOT_CAPTURED`);
  }
  if(claim==='ENDPOINT_IDENTITY')return result('COMPATIBLE','REPORTED_ENDPOINT_ONLY');
  if(left.state.origin!==right.state.origin)return result('INCOMPATIBLE','CAPTURE_ORIGIN_MISMATCH');
  if(claim==='ORDERED_PATH_IDENTITY' || claim==='ACTIVE_ARC_IDENTITY') {
    if(!left.observations.orderedPins.length || canonical(left.observations.orderedPins)!==canonical(right.observations.orderedPins))return result('INCOMPATIBLE','ORDERED_PIN_EDGE_TRACE_MISMATCH');
    // This claim concerns reported pin/edge observations, never conditional arcs.
    if(claim==='ORDERED_PATH_IDENTITY')return result('COMPATIBLE','REPORTED_PIN_EDGE_TRACE_ONLY_NOT_ACTIVE_ARC');
  }
  const a=left.state,b=right.state;
  const pairs:Array<[string,string|null,string|null]>=[
    ['image',a.tool.imageId,b.tool.imageId],['executable',a.tool.executableSha256,b.tool.executableSha256],
    ['loadedDatabase',a.inputs.loadedDatabaseSha256,b.inputs.loadedDatabaseSha256],['liberty',a.inputs.libertySha256,b.inputs.libertySha256],
    ['sdc',a.inputs.sdcSha256,b.inputs.sdcSha256],['rc',a.inputs.rcSha256,b.inputs.rcSha256],
    ['recipe',a.preparation.scriptSha256,b.preparation.scriptSha256],['recipeVersion',a.preparation.recipeVersion,b.preparation.recipeVersion],
    ['runtimeInventory',a.analysis.runtimeInventorySha256,b.analysis.runtimeInventorySha256],['parasitics',a.analysis.parasiticArtifactSha256,b.analysis.parasiticArtifactSha256],
  ];
  if(claim==='ROUTING_MECHANISM')pairs.push(['routeSegments',a.routing.segmentsSha256,b.routing.segmentsSha256],['routeReference',a.routing.referenceSha256,b.routing.referenceSha256]);
  for(const [name,x,y]of pairs) {if(contextValue(x).state!=='known' || contextValue(y).state!=='known')return result('UNAVAILABLE',`UNKNOWN_${name}`);if(x!==y)return result('INCOMPATIBLE',`DIFFERENT_${name}`);}
  if(a.event.capturedAt===null || b.event.capturedAt===null || a.event.sequence===null || b.event.sequence===null)return result('UNAVAILABLE','CAPTURE_EVENT_UNKNOWN');
  return result('COMPATIBLE','CLAIM_SPECIFIC_INPUTS_AND_OBSERVATIONS_ONLY');
}

/** Registered source reader preserves raw bytes privately. No Tcl execution,
 * normalized imports, caller-selected filenames or capture-status input exist. */
export class DiagnosticCaptureRegistry {
  readonly #source:RegisteredCaptureSource;
  readonly #collection?:CaptureExecutionReceipt;
  constructor(source:RegisteredCaptureSource,collection?:CaptureExecutionReceipt) {
    if(!exactKeys(source,['reference','ownerId','state','format','selection','artifacts','read']) || typeof source.read!=='function'
      || !['OPENSTA_FIXED_TEXT','OPENSTA_JSON'].includes(source.format) || !source.reference || !source.ownerId)throw new Error('Unsupported capture registration.');
    const s=source.state;
    if(!exactKeys(s,['schemaVersion','origin','context','registrationSha256','captureId','tool','inputs','analysis','routing','preparation','event','freshness'])
      || Object.keys(s.context).some(k=>!CONTEXT_AXES.includes(k as typeof CONTEXT_AXES[number]))
      || !exactKeys(s.tool,['imageId','executableSha256','reportedVersion'])
      || !exactKeys(s.inputs,['loadedDatabaseSha256','exportedSnapshotSha256','libertySha256','sdcSha256','rcSha256'])
      || !exactKeys(s.analysis,['recordedTimingLabel','runtimeInventorySha256','parasiticArtifactSha256'])
      || !exactKeys(s.routing,['recordedRoutingLabel','segmentsSha256','referenceSha256'])
      || !exactKeys(s.preparation,['scriptSha256','recipeVersion']) || !exactKeys(s.event,['capturedAt','sequence','executedPlanVersion']))throw new Error('Unexpected capture state fields.');
    if(s.schemaVersion!==1 || !digest(s.registrationSha256) || !['HISTORICAL_CAPTURE','AUTHORITATIVE_CAPTURE','MANAGED_LIVE_CAPTURE','REOPENED_DIAGNOSTIC','PARTIAL_RECONSTRUCTION','UNVERIFIED'].includes(s.origin)
      || !['CAPTURED_SNAPSHOT','STALE','UNKNOWN'].includes(s.freshness))throw new Error('Invalid capture state contract.');
    if(s.tool.imageId!==null && !/^sha256:[a-f0-9]{64}$/.test(s.tool.imageId))throw new Error('Immutable tool image binding is invalid.');
    if(s.preparation.recipeVersion!==null && contextValue(s.preparation.recipeVersion).state!=='known')throw new Error('Unknown preparation version must be null.');
    for(const x of [s.tool.executableSha256,...Object.values(s.inputs),s.analysis.runtimeInventorySha256,s.analysis.parasiticArtifactSha256,s.routing.segmentsSha256,s.routing.referenceSha256,s.preparation.scriptSha256]) {
      if(x!==null && !digest(x))throw new Error('Unavailable state must be null; known fingerprints must be SHA-256.');
    }
    if(s.event.capturedAt!==null && !Number.isFinite(Date.parse(s.event.capturedAt)) || s.event.sequence!==null && (!Number.isSafeInteger(s.event.sequence)||s.event.sequence<1)
      || s.event.executedPlanVersion!==null && s.event.executedPlanVersion!==1)throw new Error('Invalid recorded capture event.');
    if(s.origin==='HISTORICAL_CAPTURE' && s.event.executedPlanVersion!==null)throw new Error('Historical capture did not execute the new plan.');
    // This version assesses existing artifacts. A proposed plan or registration
    // cannot stand in for an execution receipt from a future validated collector.
    if(collection && !consumeCollectedRegistration(collection,source))throw new Error('Unissued, altered or replayed collection receipt.');
    if(s.origin==='AUTHORITATIVE_CAPTURE' && !collection)throw new Error('Live authoritative capture issuer is not implemented without a verified collector receipt.');
    if(s.origin==='MANAGED_LIVE_CAPTURE' && !collection)throw new Error('Managed live capture requires an issued collector receipt.');
    if(source.artifacts.some(a=>!exactKeys(a,['role','fileName','sha256']) || !['TIMING_REPORT','NATIVE_REPORT','UNIT_LOG','RECIPE','REGISTRATION','STDOUT','STDERR'].includes(a.role)
      || !/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(a.fileName) || !digest(a.sha256)))throw new Error('Invalid raw artifact registration.');
    if(source.artifacts.some(a=>a.role==='REGISTRATION' && a.sha256!==s.registrationSha256))throw new Error('Capture registration bytes must bind the declared state grant.');
    const {read,...metadata}=source;
    this.#source={...immutable(structuredClone(metadata)),read};this.#collection=collection;
  }
  resolve(ownerId:string,input:unknown):DiagnosticCaptureBundle {
    const s=this.#source;
    if(ownerId!==s.ownerId || !exactKeys(input,['sourceRef']) || input.sourceRef!==s.reference)throw new Error('Capture access requires the authenticated registered reference only.');
    const state=structuredClone(s.state), stateIdentity=sha256(canonical({policy:CAPTURE_CONTRACT,state}));
    const contextKey=contextForAssertion(state.context).key;
    const raw=new Map<string,Buffer>(), artifacts:CaptureRawArtifact[]=[];
    for(const ref of s.artifacts) {
      const role=s.artifacts.filter(r=>r.role===ref.role), matches=new Set(role.map(r=>canonical([r.fileName,r.sha256])));
      const id=sha256(canonical([stateIdentity,ref.role,ref.fileName,ref.sha256]));
      if(artifacts.some(a=>a.id===id))continue; // Exact duplicates are not extra support.
      let bytes:Buffer|undefined,status:CaptureRawArtifact['status']='VERIFIED';
      try {bytes=Buffer.from(s.read(ref.fileName));if((!bytes.length && ref.role!=='STDERR') || sha256(bytes)!==ref.sha256)status='CHANGED';}catch{status='MISSING';}
      if(matches.size>1)status='AMBIGUOUS';
      if(status==='VERIFIED')raw.set(id,bytes!);
      const cap=ref.role==='TIMING_REPORT'?(this.#collection?this.#collection.capability:s.format==='OPENSTA_JSON'?'OPENSTA_JSON_RAW_UNVALIDATED':'OPENSTA_EXPANDED_SETUP_V1'):ref.role==='UNIT_LOG'?'OPENSTA_UNIT_DECLARATIONS_V1':null;
      artifacts.push({id,role:ref.role,fileName:ref.fileName,sha256:ref.sha256,byteLength:bytes?.length||0,stateIdentity,contextKey,capability:cap,
        templateVersion:cap && cap!=='OPENSTA_JSON_RAW_UNVALIDATED'?1:null,parserVersion:cap && cap!=='OPENSTA_JSON_RAW_UNVALIDATED'?'opensta-fixed-path-diagnostics-v1':null,grammar:ref.role==='TIMING_REPORT'?(this.#collection?'CODE_OWNED_FIXED_TEXT_UNIT_ENVELOPE_V1':s.format):ref.role,status});
    }
    const artifact=(role:CaptureRawArtifact['role'])=>artifacts.find(a=>a.role===role);
    const text=(role:CaptureRawArtifact['role'])=>{const a=artifact(role);return a?.status==='VERIFIED'?raw.get(a.id)!.toString('utf8'):null;};
    const timing=text('TIMING_REPORT'),log=text('UNIT_LOG'),recipe=text('RECIPE');
    const channels=this.#collection?(text('STDOUT')||'')+'\n'+(text('STDERR')||''):(log||'')+'\n'+(timing||'');
    const warnings=channels.split(/\r?\n/).filter(l=>/^\s*\[WARNING\b/i.test(l));
    const errors=channels.split(/\r?\n/).filter(l=>/^\s*(?:\[(?:ERROR|FATAL)\b|(?:error|fatal)(?:\s|:)|couldn't\b|invalid command name\b)/i.test(l));
    const path=s.selection.path,p=path.provenance;
    const target={reportId:s.selection.reportId,pathId:path.id||'',startpoint:path.startpoint||'',endpoint:path.endpoint,group:path.group,timingScope:'setup' as const};
    const completeness:CaptureEntry[]=DIAGNOSTIC_CAPTURE_PLAN.observations.map(o=>({kind:o.kind,required:o.required,status:'UNAVAILABLE',artifactIds:[],measurementIds:[],reasons:['NOT_CAPTURED'],capability:o.capability,templateVersion:o.templateVersion,parserVersion:o.parserVersion}));
    if(this.#collection)for(const e of completeness)if(e.capability==='OPENSTA_EXPANDED_SETUP_V1')e.capability=this.#collection.capability;
    const entry=(kind:CaptureKind)=>completeness.find(e=>e.kind===kind)!;
    const set=(kind:CaptureKind,status:CaptureEntry['status'],reasons:string[],roles:CaptureRawArtifact['role'][],ids:string[]=[])=>Object.assign(entry(kind),{status,reasons,artifactIds:roles.flatMap(role=>artifacts.filter(a=>a.role===role).map(a=>a.id)),measurementIds:ids});
    set('ACTIVE_ARC_DELAY','UNSUPPORTED',['VALIDATED_REPORTS_DO_NOT_EXPOSE_ACTIVE_CLASSIFIED_ARCS'],[]);
    set('ROUTING_REFERENCE','UNAVAILABLE',['SELECTED_ROUTE_SEGMENTS_AND_REFERENCE_NEVER_CAPTURED'],[]);
    let diagnostics:DiagnosticPathEvidence|null=null,orderedPins:DiagnosticCaptureBundle['observations']['orderedPins']=[],slack:DiagnosticCaptureBundle['observations']['slack']=null;
    if(s.format==='OPENSTA_JSON') {
      for(const kind of ['TIMING_CHECK_IDENTITY','ORDERED_PATH_OBSERVATIONS','TIMING_SUMMARY','UNIT_EVIDENCE','CLOCK_OBSERVATIONS'] as CaptureKind[])set(kind,'UNSUPPORTED',['JSON_CAPTURE_PARSER_AND_ENCODING_UNITS_NOT_VALIDATED'],['TIMING_REPORT','UNIT_LOG']);
    } else {
      const failure=artifact('TIMING_REPORT')?.status;
      if(!timing)for(const kind of ['TIMING_CHECK_IDENTITY','ORDERED_PATH_OBSERVATIONS','TIMING_SUMMARY','CLOCK_OBSERVATIONS'] as CaptureKind[])set(kind,failure==='AMBIGUOUS'?'AMBIGUOUS':failure==='CHANGED'?'FAILED':'UNAVAILABLE',['RAW_TIMING_UNAVAILABLE_OR_CHANGED'],['TIMING_REPORT']);
      else if(p) {
        const source=timing.split(/\r?\n/).slice(p.sourceLineStart-1,p.sourceLineEnd).join('\n');
        try {
          if(!contextForAssertion(state.context).complete || path.pathType!=='Setup' || p.parserVersion!=='2.2.0'
            || p.timingScope!=='setup' || path.reportSource!==artifact('TIMING_REPORT')!.fileName || !target.pathId || !target.reportId
            || nativeHeader(source,'Startpoint').name!==target.startpoint || nativeHeader(source,'Endpoint').name!==target.endpoint
            || source.split('\n').filter(l=>l.startsWith('Path Group:')).length!==1 || source.split('\n').find(l=>l.startsWith('Path Group:'))?.slice(11).trim()!==target.group
            || source.split('\n').filter(l=>l.startsWith('Path Type:')).length!==1 || source.split('\n').find(l=>l.startsWith('Path Type:'))?.slice(10).trim()!=='max' || errors.length)throw new Error('Identity provenance invalid.');
          set('TIMING_CHECK_IDENTITY','CAPTURED',[],['TIMING_REPORT']);
        }catch{set('TIMING_CHECK_IDENTITY','FAILED',['NATIVE_IDENTITY_OR_CONTEXT_INVALID'],['TIMING_REPORT']);}
        const units=log?parseOpenstaDiagnosticUnits(log,artifact('UNIT_LOG')!.fileName,artifact('UNIT_LOG')!.sha256):{};
        const command=DIAGNOSTIC_CAPTURE_PLAN.templates.OPENSTA_EXPANDED_SETUP_V1.command;
        // The known text encoding is bound to the recorded report command and
        // unit observation. A unit log alone cannot legitimize another grammar.
        const nativeCommands=recipe?.split(/\r?\n/).filter(l=>l.startsWith('report_checks '))||[];
        const recipeLines=recipe?.split(/\r?\n/)||[];
        const recipeBound=nativeCommands.length===1 && (this.#collection?sha256(recipe!)===this.#collection.commandSha256:(nativeCommands[0]===command || nativeCommands[0]===command+' > $out/openroad-phase2-timing.rpt')) && recipeLines.filter(l=>l==='report_units').length===1
          && recipeLines.indexOf('report_units')<recipeLines.indexOf(nativeCommands[0])
          && (this.#collection?this.#collection.commandSha256===artifact('RECIPE')?.sha256:state.preparation.scriptSha256===artifact('RECIPE')?.sha256);
        if(units.time && units.capacitance && recipeBound)set('UNIT_EVIDENCE','CAPTURED',[],['UNIT_LOG','RECIPE']);
        else set('UNIT_EVIDENCE',artifact('UNIT_LOG')?.status==='AMBIGUOUS'?'AMBIGUOUS':'UNAVAILABLE',['ENCODING_SPECIFIC_UNITS_OR_RECIPE_UNAVAILABLE'],['UNIT_LOG','RECIPE']);
        if(entry('TIMING_CHECK_IDENTITY').status==='CAPTURED' && entry('UNIT_EVIDENCE').status==='CAPTURED') {
          const d=parseOpenstaPathDiagnostics({text:timing,fileName:artifact('TIMING_REPORT')!.fileName,artifactSha256:artifact('TIMING_REPORT')!.sha256,reportId:target.reportId,path,context:state.context,units,freshness:state.freshness});
          if(!validatePathDiagnostics(d,{path,reportId:target.reportId,context:state.context}).length) {
            diagnostics=d;
            const ids=(metrics:string[])=>d.measurements.filter(m=>m.state==='observed' && metrics.includes(m.metric)).map(m=>m.id);
            const seen=new Set<string>();
            for(const m of d.measurements.filter(m=>m.association.pin && m.association.edge).sort((a,b)=>a.provenance.source.line-b.provenance.source.line)) {
              const key=String(m.provenance.source.line);if(!seen.has(key)){seen.add(key);orderedPins.push({pin:m.association.pin!,edge:m.association.edge!});}
            }
            set('ORDERED_PATH_OBSERVATIONS','PARTIAL',['NATIVE_COORDINATES_AND_VERIFIED_ARC_TOPOLOGY_NOT_CAPTURED','BLANK_MEASUREMENTS_REMAIN_UNKNOWN'],['TIMING_REPORT','UNIT_LOG'],ids(['pin_slew','pin_fanout','pin_capacitance','pin_step_delay','pin_cumulative_time']));
            const matches=[...source.matchAll(new RegExp(`^\\s*(${NUMBER_TOKEN})\\s+slack\\s+\\((?:MET|VIOLATED)\\)\\s*$`,'gmi'))];
            const normalized=matches.length===1?normalizeEngineeringQuantity(matches[0][1],'ns',units.time!.unit):null;
            const displayed=normalizeEngineeringQuantity(path.slack,'ns','ns');
            if(normalized && displayed && normalized.value===displayed.value && normalized.value===p.canonicalSlack?.value
              && ids(['data_arrival','data_required']).length===2) {slack={value:normalized.value,unit:'ns'};set('TIMING_SUMMARY','CAPTURED',[],['TIMING_REPORT','UNIT_LOG'],ids(['data_arrival','data_required']));}
            else set('TIMING_SUMMARY','FAILED',['SUMMARY_NUMERIC_OR_SOURCE_CONFLICT'],['TIMING_REPORT']);
            set('CLOCK_OBSERVATIONS','PARTIAL',['NO_COMPLETE_CLOCK_ROLE_AND_SKEW_REFERENCE','MISSING_CLOCK_QUANTITIES_NOT_ZERO'],['TIMING_REPORT','UNIT_LOG'],ids(['clock_source_latency','clock_network_latency','clock_uncertainty_adjustment','clock_crpr_adjustment','explicit_clock_skew','clock_edge_time','clock_cumulative_time']));
          } else for(const kind of ['ORDERED_PATH_OBSERVATIONS','TIMING_SUMMARY','CLOCK_OBSERVATIONS'] as CaptureKind[])set(kind,d.state==='conflicting'?'AMBIGUOUS':'FAILED',['DIAGNOSTIC_PARSE_FAILED',...d.reasons],['TIMING_REPORT','UNIT_LOG']);
        }
      } else set('TIMING_CHECK_IDENTITY','FAILED',['PARSER_PROVENANCE_ABSENT'],['TIMING_REPORT']);
    }
    const bundle:DiagnosticCaptureBundle={schemaVersion:1,policy:CAPTURE_CONTRACT,id:'capture-'+sha256(canonical({stateIdentity,target,artifacts,completeness})),stateIdentity,plan:DIAGNOSTIC_CAPTURE_PLAN,state,target,artifacts,completeness,
      observations:{diagnostics,orderedPins,slack},channels:{warnings,errors,coverage:this.#collection?'SEPARATE_NATIVE_CHANNELS':'REGISTERED_TEXT_ARTIFACTS_ONLY',stderr:this.#collection?'CAPTURED':'UNAVAILABLE'},
      ...(this.#collection?{collection:this.#collection}:{}),dependentClaimsWithheld:[],
      limitations:['HASHES_ARE_NOT_ORIGIN_AUTHORITY','NO_GLOBAL_SAME_STATE_BOOLEAN','ORDERED_PINS_ARE_NOT_CONDITIONAL_ARCS','COORDINATES_ARE_NOT_ROUTED_LENGTH','PIN_STEPS_ARE_NOT_CLASSIFIED_ARC_DELAYS','CAPTURE_PLAN_IS_NOT_EXECUTION_AUTHORITY','HISTORICAL_GAPS_ARE_NOT_BACKFILLED'],execution:this.#collection?'COLLECTED_READ_ONLY':'ASSESSMENT_ONLY',executable:false,causation:'unverified'};
    seals.set(bundle,{source:s,raw,material:''});
    // The dependent-claim manifest is derived, never accepted from the caller.
    for(const claim of Object.keys(claimKinds) as CaptureClaim[]) {
      seals.get(bundle)!.material=finiteJSON(bundle);
      if(compareDiagnosticCaptures(bundle,bundle,claim).status!=='COMPATIBLE')bundle.dependentClaimsWithheld.push(claim);
    }
    immutable(bundle);seals.get(bundle)!.material=finiteJSON(bundle);return bundle;
  }
}

export function readCapturedRaw(ownerId:string,bundle:DiagnosticCaptureBundle,artifactId:string):{fileName:string;sha256:string;bytes:Uint8Array} {
  const seal=intact(bundle);if(ownerId!==seal.source.ownerId)throw new Error('Capture owner mismatch.');
  const a=bundle.artifacts.find(a=>a.id===artifactId),bytes=seal.raw.get(artifactId);if(!a || !bytes)throw new Error('Verified raw artifact unavailable.');
  return {fileName:a.fileName,sha256:a.sha256,bytes:new Uint8Array(bytes)};
}
export function capturedDiagnosticsForHypotheses(bundle:DiagnosticCaptureBundle,context:RunContext,selection:{reportId:string;timingPathId:string}):DiagnosticPathEvidence|null {
  intact(bundle);
  if(!['HISTORICAL_CAPTURE','AUTHORITATIVE_CAPTURE','MANAGED_LIVE_CAPTURE'].includes(bundle.state.origin) || bundle.state.freshness!=='CAPTURED_SNAPSHOT'
    || !contextsComparable(contextForAssertion(context),contextForAssertion(bundle.state.context)) || selection.reportId!==bundle.target.reportId || selection.timingPathId!==bundle.target.pathId
    || bundle.completeness.find(e=>e.kind==='UNIT_EVIDENCE')?.status!=='CAPTURED' || bundle.completeness.find(e=>e.kind==='TIMING_SUMMARY')?.status!=='CAPTURED')return null;
  return bundle.observations.diagnostics;
}
export function captureGapAvailability(bundle:DiagnosticCaptureBundle,plan:InvestigationPlan):CaptureGapAvailability[] {
  intact(bundle);
  if(!plan.subject || !contextsComparable(contextForAssertion(plan.subject.context),contextForAssertion(bundle.state.context)) || plan.subject.reportId!==bundle.target.reportId
    || plan.subject.timingPathId!==bundle.target.pathId || plan.subject.startpoint!==bundle.target.startpoint || plan.subject.endpoint!==bundle.target.endpoint
    || plan.subject.group!==bundle.target.group || plan.subject.timingScope!==bundle.target.timingScope
    || plan.selection.reportId!==bundle.target.reportId || plan.selection.timingPathId!==bundle.target.pathId
    || plan.previews.some(p=>canonical(p.subject)!==canonical(plan.subject)))throw new Error('Preview/capture binding mismatch.');
  const kinds:Record<string,CaptureKind>={VALIDATED_DATA_CELL_NET_DELAY_DECOMPOSITION:'ACTIVE_ARC_DELAY',ROUTED_NET_DETOUR_REFERENCE:'ROUTING_REFERENCE',VALIDATED_PER_DRIVER_SLEW:'ORDERED_PATH_OBSERVATIONS',VALIDATED_PATH_FANOUT:'ORDERED_PATH_OBSERVATIONS',VALIDATED_LAUNCH_CAPTURE_CLOCK_LATENCIES:'CLOCK_OBSERVATIONS'};
  return plan.previews.flatMap(p=>p.missingEvidence.map(gapCode=>{
    const kind=kinds[gapCode]||null,entry=kind?bundle.completeness.find(e=>e.kind===kind)!:null;
    const captureStatus=entry?.status||'UNSUPPORTED';
    return {previewId:p.id,hypothesisId:p.hypothesisId,gapCode,kind,captureStatus,
      disposition:!entry?'REQUIRES_CAPABILITY_VALIDATION':captureStatus==='UNSUPPORTED'?'UNSUPPORTED_BY_VALIDATED_CAPABILITY':captureStatus==='UNAVAILABLE'?'NEVER_CAPTURED':'INCOMPLETE_CAPTURE',
      collection:!entry || !entry.capability?'UNVALIDATED_CAPABILITY_REQUIRED':'CAPTURE_WHILE_AUTHORITATIVE_STATE_EXISTS',approvedDiagnosticAvailable:false,executable:false} as CaptureGapAvailability;
  }));
}

/** Historical migration is an assessment over the existing registered bytes,
 * never a rewrite of the Phase 2 manifest or an import of the reopened probe. */
export function assessHistoricalDiagnosticCapture(capture:VerifiedCapture,reportId:string,path:TimingPath,ownerId:string,manifestBytes:Uint8Array):DiagnosticCaptureBundle {
  const executionContext=verifiedCaptureExecutionContext(capture,ownerId);
  const m=capture.manifest,a=m.artifacts;
  const logged=(label:string)=>{
    const matches=[...capture.bytes[a.log.file].toString('utf8').matchAll(new RegExp(`^${label} ([a-f0-9]{64})\\r?$`,'gm'))];return matches.length===1?matches[0][1]:null;
  };
  const events=[...capture.bytes[a.log.file].toString('utf8').matchAll(/^CAPTURE_EVENT ([0-9]+) CAPTURE_COMPLETE .+\r?$/gm)];
  const time=events.length===1?Number(events[0][1])*1000:NaN;
  const state:CaptureStateIdentity={schemaVersion:1,origin:'HISTORICAL_CAPTURE',context:structuredClone(m.context) as RunContext,
    registrationSha256:capture.manifestSha256,captureId:m.capture.captureId,tool:{imageId:m.tool.imageId,executableSha256:m.tool.executableSha256,reportedVersion:m.tool.version},
    inputs:{loadedDatabaseSha256:logged('INPUT_ODB_SHA'),exportedSnapshotSha256:a.snapshot.sha256,libertySha256:a.liberty.sha256,sdcSha256:a.sdc.sha256,rcSha256:a.rc.sha256},
    analysis:{recordedTimingLabel:m.capture.timingState,runtimeInventorySha256:null,parasiticArtifactSha256:null},
    routing:{recordedRoutingLabel:m.capture.routingState,segmentsSha256:null,referenceSha256:null},
    preparation:{scriptSha256:a.script.sha256,recipeVersion:null},event:{capturedAt:Number.isFinite(time)?new Date(time).toISOString():null,sequence:null,executedPlanVersion:null},freshness:'CAPTURED_SNAPSHOT'};
  const roles=[['TIMING_REPORT','timing'],['UNIT_LOG','log'],['RECIPE','script']] as const;
  // Copies prevent later modifications to caller-owned buffers changing the seal.
  if(sha256(manifestBytes)!==capture.manifestSha256)throw new Error('Historical registration changed.');
  const bytes=Object.fromEntries(roles.map(([,key])=>[a[key].file,Buffer.from(capture.bytes[a[key].file])]));
  bytes['openroad-phase2.provenance.json']=Buffer.from(manifestBytes);
  const registry=new DiagnosticCaptureRegistry({reference:'registered-historical-capture',ownerId,state,format:'OPENSTA_FIXED_TEXT',selection:{reportId,path},
    artifacts:[...roles.map(([role,key])=>({role,fileName:a[key].file,sha256:a[key].sha256})),{role:'REGISTRATION',fileName:'openroad-phase2.provenance.json',sha256:capture.manifestSha256}],read:file=>bytes[file]});
  const bundle=registry.resolve(ownerId,{sourceRef:'registered-historical-capture'});
  executionScopes.set(bundle,executionContext);
  return bundle;
}
