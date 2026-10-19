import type { TimingPath } from '../types';
import type { importedSpatialEvidence } from './importedSpatialEvidence';

export const PLACEMENT_SPAN_POLICY='INSTANCE_ORIGIN_MANHATTAN_V1' as const;
type View=NonNullable<ReturnType<typeof importedSpatialEvidence>>;
export interface PlacementSpan {
  policy:typeof PLACEMENT_SPAN_POLICY;
  captureId:string; manifestSha256:string; timingPathId:string;
  state:'COMPLETE'|'PARTIAL'|'UNAVAILABLE';
  supportedHops:number; unavailableHops:number; sameInstanceStageTransitions:number;
  totalSupportedMicrons:number|null; maxSupportedMicrons:number|null;
  hops:Array<{from:string;to:string;fromStage:number|null;toStage:number|null;distanceMicrons:number|null;reason:string|null}>;
  source:{timingSha256:string;placementSha256:string;timingLineStart:number;timingLineEnd:number};
  limitations:string[];
}

/** Reported instance-origin visits, including clock pins. No route, pin
 * geometry, active arc or delay is reconstructed. Gaps never gain coordinates. */
export function derivePlacementSpan(view:View,path:TimingPath):PlacementSpan {
  if(!path.id||view.paths.filter(p=>p.id===path.id).length!==1||!view.paths.includes(path)||!path.provenance)throw Error('Placement span refused: selected path binding unavailable.');
  const resolutions=new Map(view.resolutions.map(r=>[r.staName,r])),points=new Map(view.coordinates.filter(c=>c.type==='PLACEMENT').map(c=>[c.id,c.point]));
  const visits:Array<{label:string;instance:string|null;stage:number|null;point:readonly[number,number]|null;reason:string|null}>=[];
  let sameInstanceStageTransitions=0;
  for(const [stage,element]of (path.pathElements||[]).entries()){
    const slash=element.pin.lastIndexOf('/'),instance=slash>0&&slash<element.pin.length-1?element.pin.slice(0,slash):null;
    if(instance&&visits.at(-1)?.instance===instance){sameInstanceStageTransitions++;continue;}
    const resolution=instance?resolutions.get(instance):undefined,point=resolution?.physicalName?points.get(resolution.physicalName):undefined;
    const supported=!!point&&point.length===2&&point.every(Number.isFinite)&&!!resolution&&['EXACT','NORMALIZED'].includes(resolution.state);
    visits.push({label:instance||element.pin,instance,stage,point:supported?point!:null,reason:supported?null:instance?'UNRESOLVED_OR_AMBIGUOUS_INSTANCE_ORIGIN':'PORT_OR_UNSUPPORTED_PIN_STAGE'});
  }
  // The structural parser omits port rows. Add only explicitly reported port
  // boundary gaps; never classify a bare instance name as a port by syntax.
  for(const role of ['Startpoint','Endpoint'] as const){
    const name=role==='Startpoint'?path.startpoint:path.endpoint;
    const line=path.provenance.excerpt.split(/\r?\n/).find(l=>l.startsWith(role+':'));
    const match=line?.match(/^(?:Startpoint|Endpoint):\s*(.*?)\s+\((?:input|output) port\b/);
    if(name&&match?.[1]===name){const edge=role==='Startpoint'?visits[0]:visits.at(-1);if(edge?.label===name)continue;
      const gap={label:name,instance:null,stage:null,point:null,reason:'REPORTED_PORT_ORIGIN_UNAVAILABLE'};
      if(role==='Startpoint')visits.unshift(gap);else visits.push(gap);
    }
  }
  const hops:PlacementSpan['hops']=[];
  for(let i=1;i<visits.length;i++){const a=visits[i-1],b=visits[i];hops.push({from:a.label,to:b.label,fromStage:a.stage,toStage:b.stage,
    distanceMicrons:a.point&&b.point?Math.abs(b.point[0]-a.point[0])+Math.abs(b.point[1]-a.point[1]):null,reason:a.reason||b.reason});}
  const distances=hops.flatMap(h=>h.distanceMicrons===null?[]:[h.distanceMicrons]),unavailableHops=hops.length-distances.length;
  const state:PlacementSpan['state']=unavailableHops?(distances.length?'PARTIAL':'UNAVAILABLE'):visits.some(v=>v.point)?'COMPLETE':'UNAVAILABLE';
  return {policy:PLACEMENT_SPAN_POLICY,captureId:view.capture.captureId,manifestSha256:view.capture.manifestSha256,timingPathId:path.id,state,
    supportedHops:distances.length,unavailableHops,sameInstanceStageTransitions,totalSupportedMicrons:state==='UNAVAILABLE'?null:distances.reduce((a,b)=>a+b,0),maxSupportedMicrons:state==='UNAVAILABLE'?null:Math.max(0,...distances),hops,
    source:{timingSha256:view.capture.artifacts.timing.sha256,placementSha256:view.capture.artifacts.placement.sha256,timingLineStart:path.provenance.sourceLineStart,timingLineEnd:path.provenance.sourceLineEnd},
    limitations:['Coverage describes supported reported origin visits, not complete routed connectivity.','Reported clock pins may be included; no data-only classification.','Same-instance consecutive pins are collapsed; repeated later visits remain.','Unresolved identities and ports break coverage; no bridging.','No physical pin-to-pin distance, routed-wire length, net delay or timing-cause inference.']};
}
