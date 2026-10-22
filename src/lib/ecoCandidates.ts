import type { ParsedReport, TimingPath } from '../types';
import { bindCaptureAnalysis, type CaptureView } from './captureAnalysisBinding';
import type { CaptureEvidenceGraph } from './engineering/captureGraph';
import { entityId, type GraphSource } from './engineering/model';
import { validatePhysicalSnapshot, type DefPhysicalSnapshot } from './defPhysicalSnapshot';
import { derivePlacementSpan, type PlacementSpan } from './placementSpan';
import type { CellNameTokens } from './defCellMasters';

export const ECO_CANDIDATE_POLICY='READ_ONLY_ECO_INVESTIGATION_V1' as const;
export interface VariantInvestigation {
  instanceName:string; graphNodeId:string; pointMicrons:[number,number]; sources:GraphSource[]; occurrenceIds:string[];
  defMaster:string|null; reportedTimingMasters:string[]; masterConsistency:'MATCHED'|'CONFLICTING'|'UNAVAILABLE';
  naming:CellNameTokens; state:'VARIANT_OBSERVED'|'MASTER_IDENTITY_CONFLICT'|'MASTER_UNAVAILABLE'|'UNSUPPORTED_NAMING';
  familyInvestigationOnly:boolean; hotspotIds:string[];
}
export interface LongHopInvestigation {
  fromInstance:string;toInstance:string;fromOccurrenceId:string;toOccurrenceId:string;
  fromPointMicrons:[number,number];toPointMicrons:[number,number];fromSources:GraphSource[];toSources:GraphSource[];
  distanceMicrons:number;pathCoverage:PlacementSpan['state'];adjacentUnresolvedGap:boolean;
  individualTimingSourceLines:null;fromStageOrdinal:number;toStageOrdinal:number;
}
export interface EcoCandidateProfile {
  policy:typeof ECO_CANDIDATE_POLICY;captureId:string;manifestSha256:string;timingPathId:string;captureKey:string;
  state:'AVAILABLE'|'PARTIAL'|'UNAVAILABLE';variants:VariantInvestigation[];longHops:LongHopInvestigation[];
  span:PlacementSpan;unresolvedOccurrences:number;replacementCandidates:[];expectedImprovement:null;executable:false;limitations:string[];
}
/**
 * Produces read-only ECO investigation observations for an exact selected path
 * in one source-bound report/view/graph set, with optional verified DEF metadata.
 * Stale path/stage/occurrence or source-coordinate bindings are refused.
 *
 * Canonical instances retain distinct visit identities and source references.
 * Exact DEF and reported timing-master names yield matched/conflicting/missing
 * states; lexical family/variant tokens justify investigation only when matched,
 * never electrical drive, compatible alternatives or replacement legality.
 *
 * Up to three longest supported hops use Manhattan instance-origin distance in
 * micrometers, preserving stage order and unresolved gaps. These are neither
 * routed connections/pin distances nor guaranteed legal buffering sites. Hotspot
 * associations retain the existing origin-based graph semantics, not LEF boxes.
 *
 * @returns Explicit coverage, variants and geometric priorities with no
 * replacement candidates, expected improvement or executable action. Independent
 * candidate observations never upgrade a blocked investigation or prove a fix;
 * characterized libraries, legality and controlled before/after checks are absent.
 */
export function deriveEcoCandidates(reports:readonly ParsedReport[],view:CaptureView,graph:CaptureEvidenceGraph,path:TimingPath,physical:DefPhysicalSnapshot|null):EcoCandidateProfile{
  const bound=bindCaptureAnalysis(reports,view,graph);
  if(!path.id||!view.paths.includes(path)||view.paths.filter(p=>p.id===path.id).length!==1)throw Error('ECO candidates refused: stale selected path.');
  const snapshot=physical?validatePhysicalSnapshot(physical,reports):null,span=derivePlacementSpan(view,path),pn=graph.pathNodes[path.id];
  const stageOccurrences=new Map<string,string>(),occurrenceInstances=new Map<string,string>(),locations=new Map<string,string>(),overlaps=new Map<string,Set<string>>();
  for(const e of graph.edges){if(e.relation==='STAGE_BELONGS_TO_OCCURRENCE')stageOccurrences.set(e.from,e.to);if(e.relation==='OCCURRENCE_RESOLVES_TO_INSTANCE')occurrenceInstances.set(e.from,e.to);if(e.relation==='INSTANCE_HAS_PLACEMENT')locations.set(e.from,e.to);
    if(e.relation==='INSTANCE_ORIGIN_OVERLAPS_HOTSPOT'){const ids=overlaps.get(e.from)||new Set<string>();ids.add(bound.nodes.get(e.to)!.label);overlaps.set(e.from,ids);}}
  const visits=new Map<string,{occurrences:Set<string>;masters:Set<string>}>(),unresolved=new Set<string>();
  for(const edge of graph.edges.filter(e=>e.from===pn&&e.relation==='PATH_CONTAINS_STAGE')){
    const stage=bound.nodes.get(edge.to)!,ordinal=Number(stage.properties.ordinal),element=path.pathElements?.[ordinal];
    if(!Number.isSafeInteger(ordinal)||!element||element.pin!==stage.properties.pin||edge.to!==entityId(graph.captureKey,'stage',path.id,String(ordinal)))throw Error('ECO candidates refused: source stage binding mismatch.');
    const occurrence=stageOccurrences.get(stage.id);if(!occurrence)continue;const instance=occurrenceInstances.get(occurrence);if(!instance){unresolved.add(occurrence);continue;}
    const entry=visits.get(instance)||{occurrences:new Set<string>(),masters:new Set<string>()};entry.occurrences.add(occurrence);if(element.type)entry.masters.add(element.type);visits.set(instance,entry);
  }
  const masters=new Map(snapshot?.cellMasters?.instances.map(m=>[m.instanceName,m])||[]),variants:VariantInvestigation[]=[];
  for(const [instance,visit]of visits){const node=bound.nodes.get(instance)!,name=String(node.properties.physicalName),location=bound.nodes.get(locations.get(instance)!)!;
    if(!location)throw Error('ECO candidates refused: source placement unavailable.');
    const master=masters.get(name),reportedTimingMasters=[...visit.masters].sort(),masterConsistency:VariantInvestigation['masterConsistency']=master&&reportedTimingMasters.length?(reportedTimingMasters.length===1&&reportedTimingMasters[0]===master.masterName?'MATCHED':'CONFLICTING'):'UNAVAILABLE';
    const naming=master?.naming||{state:'UNSUPPORTED' as const,family:null,variant:null};
    variants.push({instanceName:name,graphNodeId:instance,pointMicrons:[Number(location.properties.xMicrons),Number(location.properties.yMicrons)],sources:location.sources||[],occurrenceIds:[...visit.occurrences],defMaster:master?.masterName??null,reportedTimingMasters,masterConsistency,naming,
      state:masterConsistency==='CONFLICTING'?'MASTER_IDENTITY_CONFLICT':!master||masterConsistency==='UNAVAILABLE'?'MASTER_UNAVAILABLE':naming.state==='NAME_PATTERN_ONLY'?'VARIANT_OBSERVED':'UNSUPPORTED_NAMING',familyInvestigationOnly:masterConsistency==='MATCHED'&&naming.state==='NAME_PATTERN_ONLY',hotspotIds:[...(overlaps.get(instance)||[])].sort()});
  }
  const resolutions=new Map(view.resolutions.map(r=>[r.staName,r]));
  const endpoint=(name:string,stage:number|null)=>{
    if(stage===null)return null;const resolution=resolutions.get(name);if(!resolution?.physicalName||!['EXACT','NORMALIZED'].includes(resolution.state))return null;
    const occurrenceId=entityId(graph.captureKey,'occurrence',path.id!,String(stage)),instance=occurrenceInstances.get(occurrenceId),location=instance&&bound.nodes.get(locations.get(instance)!);
    if(!instance||!location||bound.nodes.get(instance)!.properties.physicalName!==resolution.physicalName)return null;
    return {instance:resolution.physicalName,occurrenceId,point:[Number(location.properties.xMicrons),Number(location.properties.yMicrons)] as [number,number],sources:location.sources||[]};
  };
  const longHops:LongHopInvestigation[]=[];
  for(const [i,hop]of span.hops.entries()){
    if(hop.distanceMicrons===null)continue;const from=endpoint(hop.from,hop.fromStage),to=endpoint(hop.to,hop.toStage);if(!from||!to)throw Error('ECO candidates refused: hop occurrence binding mismatch.');
    const expected=Math.abs(from.point[0]-to.point[0])+Math.abs(from.point[1]-to.point[1]);if(expected!==hop.distanceMicrons)throw Error('ECO candidates refused: origin distance/source mismatch.');
    longHops.push({fromInstance:from.instance,toInstance:to.instance,fromOccurrenceId:from.occurrenceId,toOccurrenceId:to.occurrenceId,fromPointMicrons:from.point,toPointMicrons:to.point,fromSources:from.sources,toSources:to.sources,distanceMicrons:expected,pathCoverage:span.state,adjacentUnresolvedGap:span.hops[i-1]?.distanceMicrons===null||span.hops[i+1]?.distanceMicrons===null,individualTimingSourceLines:null,fromStageOrdinal:hop.fromStage!,toStageOrdinal:hop.toStage!});
  }
  longHops.sort((a,b)=>b.distanceMicrons-a.distanceMicrons||a.fromStageOrdinal-b.fromStageOrdinal||a.toStageOrdinal-b.toStageOrdinal);
  const state:EcoCandidateProfile['state']=!variants.length&&!longHops.length?'UNAVAILABLE':unresolved.size||span.state!=='COMPLETE'||variants.some(v=>v.state!=='VARIANT_OBSERVED')?'PARTIAL':'AVAILABLE';
  return {policy:ECO_CANDIDATE_POLICY,captureId:view.capture.captureId,manifestSha256:view.capture.manifestSha256,timingPathId:path.id,captureKey:graph.captureKey,state,variants,longHops:longHops.slice(0,3),span,unresolvedOccurrences:unresolved.size,replacementCandidates:[],expectedImprovement:null,executable:false,
    limitations:['Variant suffixes are observed names, not electrical drive ranks. Family relationships justify investigation only; no legal replacement is verified.','Matching Liberty/LEF, PVT, logic equivalence, footprint/site legality, slew/load constraints and before/after analysis are missing prerequisites.','Resizing can change area, congestion, load, slew, setup/hold timing and physical legality.','Longest reported instance-origin hops are geometric priorities, not routed connections, pin distances or guaranteed buffering sites.','Clock/data traversal remains unclassified. Gaps are retained; no per-stage timing source line is invented.','No proven timing fix, expected numeric improvement or causal diagnosis is produced. An existing blocked investigation remains blocked.']};
}
