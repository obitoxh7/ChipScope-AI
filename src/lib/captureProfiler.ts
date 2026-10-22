import type { ParsedReport, TimingPath, InstancePlacement } from '../types';
import type { GraphSource } from './engineering/model';
import { entityId } from './engineering/model';
import type { CaptureEvidenceGraph } from './engineering/captureGraph';
import { bindCaptureAnalysis, type CaptureView } from './captureAnalysisBinding';
import { physicalCanonicalIdentity } from './physicalIdentity';

export const CAPTURE_PROFILER_POLICY='CAPTURE_ASSOCIATION_QOR_V1' as const;
export interface CapturedQorGroup {
  key:string; name:string|null; scope:'setup'|'hold'|'recovery'|'removal'|'clock_gating'|'unknown'; state:'AVAILABLE'|'PARTIAL'|'UNAVAILABLE';
  paths:number; supportedSlackPaths:number; negativeSlackPaths:number; missingSlackPaths:number;
  minimumObservedCapturedSlackNs:number|null; capturedSubsetNegativeSlackSumNs:number|null;
}
export interface InstanceBottleneck {
  groupKey:string; graphNodeId:string; instanceName:string; canonicalIdentity:string;
  pointMicrons:[number,number]; sources:GraphSource[]; pathIds:string[];
  distinctNegativePaths:number; worstCapturedSlackNs:number; capturedPathNegativeSlackSumNs:number;
}
export interface HotspotPriority {
  groupKey:string; graphNodeId:string; hotspotId:string; bboxMicrons:[number,number,number,number]; sources:GraphSource[];
  pathIds:string[]; distinctNegativePaths:number; allAssociatedPlacedInstances:number; violatingPathVisitedInstances:number;
  layer:string|null; severity:null;
}
export interface CaptureProfile {
  policy:typeof CAPTURE_PROFILER_POLICY; captureId:string; manifestSha256:string; captureKey:string;
  state:'AVAILABLE'|'PARTIAL'|'UNAVAILABLE'; totalCapturedPaths:number; supportedSlackPaths:number; negativeSlackPaths:number;
  unclassifiedPaths:number; missingSlackPaths:number; groups:CapturedQorGroup[];
  minimumObservedCapturedSlackNs:number|null; capturedSubsetNegativeSlackSumNs:number|null;
  instances:InstanceBottleneck[]; hotspots:HotspotPriority[];
  coverage:{unresolvedOccurrences:number; ambiguousOccurrences:number; canonicalPlacedInstances:number; ambiguousPlacementNames:number; physicalEvidenceComplete:boolean};
  limitations:string[];
}
const compare=(a:string,b:string)=>a<b?-1:a>b?1:0;
export const stableNegativeSum=(values:readonly number[])=>{let sum=0,correction=0;for(const value of values){const y=value-correction,t=sum+y;correction=(t-sum)-y;sum=t;}return sum;};
function slack(path:TimingPath):number|null{const s=path.provenance?.canonicalSlack;return s?.unit==='ns'&&Number.isFinite(s.value)?s.value:null;}
/** A name is verified only by a matching single source header. A pin name,
 * clockDomain guess, default group or cell family cannot classify a path. */
export function capturedPathGroup(path:TimingPath):string|null{
  const values=path.provenance?.excerpt.split(/\r?\n/).flatMap(line=>{const m=line.match(/^\s*Path Group:\s*(\S.*?)\s*$/);return m?[m[1]]:[];})||[];
  return values.length===1&&values[0]===path.group?values[0]:null;
}
/**
 * Refines the parser's scope using explicit endpoint recovery/removal or
 * clock-gating text, so max-type reports are not all labelled ordinary setup.
 * A gating descriptor wins; one recovery/removal match is accepted, multiple
 * such matches yield unknown, otherwise provenance scope is retained or unknown.
 * This does not infer clock-domain equivalence from pin or cell names.
 */
export function capturedAnalysisScope(path:TimingPath):CapturedQorGroup['scope']{
  const source=path.provenance?.excerpt||'',checks=[...source.matchAll(/^Endpoint:.*\((recovery|removal) check\b/gm)].map(m=>m[1]);
  if(/^Endpoint:.*\(.*clock gating-check end-point\b/m.test(source))return 'clock_gating';
  if(checks.length===1)return checks[0] as 'recovery'|'removal';
  return checks.length?'unknown':path.provenance?.timingScope||'unknown';
}
/**
 * Computes captured-subset QoR and association ranks for one bound report/view/
 * graph set. bindCaptureAnalysis rejects stale source, identity or geometry data.
 *
 * Only finite canonical nanosecond slacks enter minima and compensated negative
 * sums. Literal source group names and supported check scopes stay separate;
 * unclassified/absent measurements are withheld. A capture-wide scalar is
 * exposed only for one named setup group, with coverage state retained. These
 * path-list statistics are not authoritative design WNS/TNS or timing closure.
 *
 * Each canonical instance counts once per distinct negative-slack path despite
 * repeated pins/visits. Instance ordering uses count, worst slack and identity;
 * region ordering uses path count, visited instances and hotspot ID. Region
 * coverage separately counts unambiguous placed origins inside inclusive micron
 * boxes. Optional LEF footprint overlap does not alter these existing ranks.
 *
 * @returns Group coverage, source-bearing ranks and explicit limitations.
 * Association frequency/slack sums do not measure instance delay, routing demand,
 * severity, layer or physical timing causality; clock traversal can be included.
 */
export function profileCapture(reports:readonly ParsedReport[],view:CaptureView,graph:CaptureEvidenceGraph):CaptureProfile{
  const bound=bindCaptureAnalysis(reports,view,graph),paths=[...view.paths].sort((a,b)=>compare(a.id!,b.id!));
  const grouped=new Map<string,{name:string|null;scope:CapturedQorGroup['scope'];paths:TimingPath[]}>();
  for(const path of paths){const name=capturedPathGroup(path),scope=capturedAnalysisScope(path),key=entityId(scope,name);const bucket=grouped.get(key)||{name,scope,paths:[]};bucket.paths.push(path);grouped.set(key,bucket);}
  const groups=[...grouped].sort(([a],[b])=>compare(a,b)).map(([key,g]):CapturedQorGroup=>{
    const values=g.paths.flatMap(p=>slack(p)===null?[]:[slack(p)!]),negative=values.filter(v=>v<0),classified=g.name!==null&&g.scope!=='unknown';
    return {key,name:g.name,scope:g.scope,state:!classified||!values.length?'UNAVAILABLE':values.length===g.paths.length?'AVAILABLE':'PARTIAL',paths:g.paths.length,supportedSlackPaths:values.length,negativeSlackPaths:negative.length,missingSlackPaths:g.paths.length-values.length,
      minimumObservedCapturedSlackNs:classified&&values.length?Math.min(...values):null,capturedSubsetNegativeSlackSumNs:classified&&values.length?stableNegativeSum(negative):null};
  });
  const supportedSlackPaths=paths.filter(p=>slack(p)!==null).length,negativeSlackPaths=paths.filter(p=>(slack(p)??0)<0).length;
  const single=groups.length===1&&groups[0].scope==='setup'&&groups[0].name!==null?groups[0]:null;
  const state:CaptureProfile['state']=!paths.length||!supportedSlackPaths?'UNAVAILABLE':single?.state==='AVAILABLE'?'AVAILABLE':'PARTIAL';
  const stageOccurrences=new Map<string,string>(),occurrenceInstances=new Map<string,string>(),instancePlacement=new Map<string,string>(),pathStages=new Map<string,Set<string>>(),pathHotspots=new Map<string,Set<string>>();
  for(const e of graph.edges){if(e.relation==='STAGE_BELONGS_TO_OCCURRENCE')stageOccurrences.set(e.from,e.to);if(e.relation==='OCCURRENCE_RESOLVES_TO_INSTANCE')occurrenceInstances.set(e.from,e.to);if(e.relation==='INSTANCE_HAS_PLACEMENT')instancePlacement.set(e.from,e.to);
    if(e.relation==='PATH_CONTAINS_STAGE'){const set=pathStages.get(e.from)||new Set();set.add(e.to);pathStages.set(e.from,set);}if(e.relation==='PATH_HAS_GEOMETRIC_ASSOCIATION'){const set=pathHotspots.get(e.from)||new Set();set.add(e.to);pathHotspots.set(e.from,set);}}
  const pathInstances=new Map<string,Set<string>>();
  for(const path of paths){const instances=new Set<string>();for(const stage of pathStages.get(graph.pathNodes[path.id!])||[]){const occurrence=stageOccurrences.get(stage),instance=occurrence&&occurrenceInstances.get(occurrence);if(instance)instances.add(instance);}pathInstances.set(path.id!,instances);}
  const pe=bound.placement?.spatialEvidence,placementEvidence=pe?.kind==='placement'?pe.evidence:null;
  const canonical=new Map<string,InstancePlacement[]>();
  for(const p of placementEvidence?.placements||[]){const key=physicalCanonicalIdentity(p.instanceName);if(key===null)continue;const list=canonical.get(key)||[];list.push(p);canonical.set(key,list);}
  const unique=[...canonical.values()].filter(p=>p.length===1).map(p=>p[0]);
  const instances:InstanceBottleneck[]=[],hotspots:HotspotPriority[]=[];
  for(const group of groups){const associated=new Map<string,TimingPath[]>(),violating=(group.name!==null&&group.scope!=='unknown'?grouped.get(group.key)!.paths:[]).filter(p=>(slack(p)??0)<0);
    for(const path of violating)for(const instance of pathInstances.get(path.id!)||[]){const list=associated.get(instance)||[];list.push(path);associated.set(instance,list);}
    for(const [id,ps]of associated){const node=bound.nodes.get(id)!,placement=bound.nodes.get(instancePlacement.get(id)!),name=node.properties.physicalName;
      if(node.type!=='instance'||typeof name!=='string'||placement?.type!=='placement'||!Number.isFinite(placement.properties.xMicrons)||!Number.isFinite(placement.properties.yMicrons))continue;
      const values=ps.map(p=>slack(p)!);instances.push({groupKey:group.key,graphNodeId:id,instanceName:name,canonicalIdentity:physicalCanonicalIdentity(name)!,pointMicrons:[Number(placement.properties.xMicrons),Number(placement.properties.yMicrons)],sources:placement.sources||[],pathIds:ps.map(p=>p.id!),distinctNegativePaths:ps.length,worstCapturedSlackNs:Math.min(...values),capturedPathNegativeSlackSumNs:stableNegativeSum(values)});
    }
    for(const hotspot of view.hotspots){const node=graph.nodes.find(n=>n.type==='hotspot'&&n.label===hotspot.id);if(!node)throw Error('Capture profiler refused: hotspot graph binding unavailable.');const bbox=hotspot.bboxMicrons,inside=(p:readonly number[])=>p.every(Number.isFinite)&&p[0]>=bbox[0]&&p[0]<=bbox[2]&&p[1]>=bbox[1]&&p[1]<=bbox[3];
      const all=unique.filter(p=>inside(p.locationMicrons)),visited=new Set<string>(),ps=violating.filter(p=>pathHotspots.get(graph.pathNodes[p.id!])?.has(node.id));
      for(const p of violating)for(const instance of pathInstances.get(p.id!)||[]){const loc=bound.nodes.get(instancePlacement.get(instance)!);if(loc&&inside([Number(loc.properties.xMicrons),Number(loc.properties.yMicrons)]))visited.add(instance);}
      hotspots.push({groupKey:group.key,graphNodeId:node.id,hotspotId:hotspot.id,bboxMicrons:[...bbox],sources:node.sources||[],pathIds:ps.map(p=>p.id!),distinctNegativePaths:ps.length,allAssociatedPlacedInstances:all.length,violatingPathVisitedInstances:visited.size,layer:null,severity:null});
    }
  }
  instances.sort((a,b)=>compare(a.groupKey,b.groupKey)||b.distinctNegativePaths-a.distinctNegativePaths||a.worstCapturedSlackNs-b.worstCapturedSlackNs||compare(a.canonicalIdentity,b.canonicalIdentity));
  hotspots.sort((a,b)=>compare(a.groupKey,b.groupKey)||b.distinctNegativePaths-a.distinctNegativePaths||b.violatingPathVisitedInstances-a.violatingPathVisitedInstances||compare(a.hotspotId,b.hotspotId));
  return {policy:CAPTURE_PROFILER_POLICY,captureId:view.capture.captureId,manifestSha256:view.capture.manifestSha256,captureKey:graph.captureKey,state,totalCapturedPaths:paths.length,supportedSlackPaths,negativeSlackPaths,unclassifiedPaths:paths.filter(p=>capturedPathGroup(p)===null||capturedAnalysisScope(p)==='unknown').length,missingSlackPaths:paths.length-supportedSlackPaths,groups,
    minimumObservedCapturedSlackNs:single?.minimumObservedCapturedSlackNs??null,capturedSubsetNegativeSlackSumNs:single?.capturedSubsetNegativeSlackSumNs??null,instances,hotspots,
    coverage:{unresolvedOccurrences:graph.nodes.filter(n=>n.type==='occurrence'&&n.properties.resolution==='UNRESOLVED').length,ambiguousOccurrences:graph.nodes.filter(n=>n.type==='occurrence'&&n.properties.resolution==='AMBIGUOUS').length,canonicalPlacedInstances:unique.length,ambiguousPlacementNames:[...canonical.values()].filter(p=>p.length!==1).length,physicalEvidenceComplete:view.complete},
    limitations:['Captured-subset observations are not authoritative design WNS/TNS. Groups and setup/hold scopes remain separate; unknown group classification is withheld.','Instance ranks measure association frequency with distinct negative-slack captured paths, not electrical causality. Reported clock pins can be included.','Cumulative associated-path slack is a ranking metric, not independently additive instance delay.','Origin-in-box overlap does not establish routing utilization, overflow, detour, layer, severity or timing cause.']};
}
