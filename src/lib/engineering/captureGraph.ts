import type { ParsedReport } from '../../types';
import type { importedSpatialEvidence } from '../importedSpatialEvidence';
import { contextForAssertion, contextForReport, contextsComparable } from '../contextPolicy';
import { canonicalIngestionContextBinding, canonicalIngestionContextIdentity } from '../ingestionIdentity';
import { entityId, type EvidenceGraph, type GraphEdge, type GraphNode, type GraphSource } from './model';

export const CAPTURE_GRAPH_POLICY='CAPTURE_EVIDENCE_GRAPH_V1' as const;
type View=NonNullable<ReturnType<typeof importedSpatialEvidence>>;
export interface CaptureEvidenceGraph extends EvidenceGraph {
  policy: typeof CAPTURE_GRAPH_POLICY;
  captureKey: string;
  pathNodes: Record<string,string>;
}

/**
 * Builds a deterministic, source-bearing graph from saved capture reports and
 * their existing spatial projection; this browser view grants no execution or
 * storage authority and does not authenticate raw file bytes itself.
 *
 * Report role/checksum/context bindings and exact path object identities must
 * match. Capture-bound keys distinguish a path's reported pin stages, consecutive
 * same-instance occurrences and canonical physical instances. Later revisits
 * remain separate occurrences; ports break occurrence ordering. Unresolved
 * identities receive no invented instance/placement edges.
 *
 * Placements retain both DBU and micrometers with DEF provenance. Origin-in-box
 * edges use inclusive micron bounds, not optional LEF footprint intersections.
 * Stage sources remain path ranges, not fabricated individual timing-row lines;
 * clock/data classification and causation remain unverified. Derived edges keep
 * method/version metadata and do not prove routed connectivity or timing cause.
 *
 * @returns Graph nodes/edges plus the saved-path-to-graph-node lookup.
 * @throws On stale paths, ambiguous report roles or source/context mismatches.
 */
export function buildCaptureGraph(reports: readonly ParsedReport[], view: View): CaptureEvidenceGraph {
  const capture=view.capture, first=reports[0], context=first && contextForReport(first);
  if(!first || !context?.complete || !reports.every(r=>r.captureProvenance===capture || JSON.stringify(r.captureProvenance)===JSON.stringify(capture)))throw Error('Graph refused: capture binding mismatch.');
  const roles=new Map<string,ParsedReport>();
  for(const r of reports){
    const role=Object.entries(capture.artifacts).find(([,a])=>a.file===r.fileName),i=r.ingestionIdentity;
    if(!role || roles.has(role[0]) || !i || !/^[a-f0-9]{64}$/.test(i.engineeringIdentity)
      || i.artifactChecksum!==role[1].sha256 || r.id!==`report-${i.engineeringIdentity.slice(0,24)}`
      || i.contextIdentity!==canonicalIngestionContextIdentity(i.ownerId,i.context)
      || i.contextBinding!==canonicalIngestionContextBinding(i.contextIdentity,i.engineeringIdentity)
      || !contextsComparable(context,contextForReport(r))
      || (r.spatialEvidence && !contextsComparable(contextForAssertion(capture.sourceContext),r.spatialEvidence.evidence.context)))throw Error('Graph refused: source/hash/context mismatch.');
    roles.set(role[0],r);
  }
  const timing=roles.get('timing');if(!timing)throw Error('Graph refused: timing source unavailable.');
  const paths=timing.metrics.timing_paths || [];
  if(paths.length!==view.paths.length || paths.some((p,i)=>p!==view.paths[i] || !p.id || paths.findIndex(q=>q.id===p.id)!==i))throw Error('Graph refused: stale or ambiguous path projection.');
  const captureKey=entityId(CAPTURE_GRAPH_POLICY,capture.captureId,capture.manifestSha256,timing.ingestionIdentity!.engineeringIdentity);
  const id=(...parts:string[])=>entityId(captureKey,...parts), nodes=new Map<string,GraphNode>(),edges:GraphEdge[]=[],pathNodes:Record<string,string>={};
  const ref=(report:ParsedReport,start:number|null=null,end:number|null=start):GraphSource=>({reportId:report.id,fileName:report.fileName,artifactSha256:report.ingestionIdentity!.artifactChecksum,lineStart:start,lineEnd:end});
  const add=(type:GraphNode['type'],key:string,label:string,properties:GraphNode['properties'],sources:GraphSource[],kind:GraphNode['kind']='observed')=>{
    if(!nodes.has(key))nodes.set(key,{id:key,type,label,runId:capture.sourceContext.runId!,kind,properties,sources});return key;
  };
  const link=(from:string,to:string,relation:string,sources:GraphSource[],method?:string)=>edges.push({from,to,relation,kind:method?'derived':'observed',sources,derivation:method?{method,version:1}:undefined,causation:'unverified'});
  const root=add('capture',id('capture'),capture.captureId,{manifestSha256:capture.manifestSha256,contextIdentity:timing.ingestionIdentity!.contextIdentity,policy:CAPTURE_GRAPH_POLICY},[]);
  for(const [role,r]of [...roles].sort(([a],[b])=>a.localeCompare(b))){add('report',id('report',r.id),r.fileName,{role,reportId:r.id,sha256:r.ingestionIdentity!.artifactChecksum,parserVersion:r.parserVersion||null},[ref(r)]);link(root,id('report',r.id),'CAPTURE_REFERENCES_REPORT',[ref(r)]);}
  const placement=roles.get('placement'), pe=placement?.spatialEvidence;
  const placed=pe?.kind==='placement' && pe.evidence.state==='observed'?new Map(pe.evidence.placements.map(p=>[p.instanceName,p])):new Map();
  const resolutions=new Map(view.resolutions.map(r=>[r.staName,r]));
  const congestion=roles.get('congestion'), ce=congestion?.spatialEvidence;
  const hotspots=ce?.kind==='congestion' && ce.evidence.state==='observed'?ce.evidence.hotspots:[];
  const hotspotRef=(h:typeof hotspots[number])=>ref(congestion!,h.provenance.line,h.provenance.line+(h.provenance.method==='openroad-congestion-tr-v1'?3:0));
  for(const h of hotspots){const s=[hotspotRef(h)];const n=add('hotspot',id('hotspot',h.id),h.id,{bboxMicrons:JSON.stringify(h.bboxMicrons),layer:null,severity:null},s);link(id('report',congestion!.id),n,'REPORT_CONTAINS_HOTSPOT',s);}
  for(const path of paths){
    const provenance=path.provenance;
    if(!provenance)throw Error('Graph refused: timing path provenance unavailable.');
    const source=[ref(timing,provenance.sourceLineStart,provenance.sourceLineEnd)],pn=id('path',path.id!);pathNodes[path.id!]=pn;
    add('path',pn,`${path.startpoint || 'Unavailable'} → ${path.endpoint}`,{timingPathId:path.id!,nativeIndex:view.nativeIndices.get(path.id!)??null,slackNs:provenance.canonicalSlack?.value??null,timingScope:provenance.timingScope},source);
    link(id('report',timing.id),pn,'REPORT_CONTAINS_PATH',source);
    let previousName='',occurrence='',previousOccurrence='';
    for(const [ordinal,stage]of (path.pathElements || []).entries()){
      const sn=add('stage',id('stage',path.id!,String(ordinal)),stage.pin,{ordinal,pin:stage.pin,cellType:stage.type,classification:'CLOCK_OR_DATA_UNCLASSIFIED',individualSourceLine:null},source);
      link(pn,sn,'PATH_CONTAINS_STAGE',source);
      const slash=stage.pin.lastIndexOf('/'),name=slash>0&&slash<stage.pin.length-1?stage.pin.slice(0,slash):null;
      if(!name){previousName='';occurrence='';previousOccurrence='';continue;}
      if(name!==previousName){
        occurrence=add('occurrence',id('occurrence',path.id!,String(ordinal)),name,{firstStageOrdinal:ordinal,staName:name,resolution:resolutions.get(name)?.state||'UNRESOLVED'},source,'derived');
        if(previousOccurrence)link(previousOccurrence,occurrence,'OCCURRENCE_PRECEDES_OCCURRENCE',source,'reported-pin-order-no-gap');
        previousOccurrence=occurrence;previousName=name;
        const resolution=resolutions.get(name),physical=resolution?.physicalName?placed.get(resolution.physicalName):undefined;
        if(physical && placement && resolution && ['EXACT','NORMALIZED'].includes(resolution.state)){
          const ps=[ref(placement,physical.provenance.line)],instance=add('instance',id('instance',physical.instanceName),physical.instanceName,{physicalName:physical.instanceName},ps);
          link(occurrence,instance,'OCCURRENCE_RESOLVES_TO_INSTANCE',[...source,...ps],resolution.rule);
          const loc=add('placement',id('placement',physical.instanceName),`${physical.instanceName} placement`,{xMicrons:physical.locationMicrons[0],yMicrons:physical.locationMicrons[1],xDbu:physical.locationDbu[0],yDbu:physical.locationDbu[1],dbuPerMicron:physical.unitsPerMicron},ps);
          link(instance,loc,'INSTANCE_HAS_PLACEMENT',ps);
          for(const h of hotspots)if(physical.locationMicrons[0]>=h.bboxMicrons[0]&&physical.locationMicrons[0]<=h.bboxMicrons[2]&&physical.locationMicrons[1]>=h.bboxMicrons[1]&&physical.locationMicrons[1]<=h.bboxMicrons[3])
            link(instance,id('hotspot',h.id),'INSTANCE_ORIGIN_OVERLAPS_HOTSPOT',[...ps,hotspotRef(h)],'inclusive-origin-in-bbox-microns-noncausal');
        }
      }
      link(sn,occurrence,'STAGE_BELONGS_TO_OCCURRENCE',source,'consecutive-instance-pin-group');
    }
    for(const finding of view.findings.filter(f=>f.timingPathId===path.id))for(const hid of finding.hotspotIds){const h=hotspots.find(h=>h.id===hid);if(!h)throw Error('Graph refused: hotspot binding mismatch.');
      const placementSources=finding.identityResolutions?.filter(r=>finding.matchingInstances.includes(r.staName)&&r.placementSource).map(r=>ref(placement!,r.placementSource!.line))||[];
      link(pn,id('hotspot',hid),'PATH_HAS_GEOMETRIC_ASSOCIATION',[...source,...placementSources,hotspotRef(h)],'existing-batch-spatial-finding-noncausal');}
  }
  const unique=new Map(edges.map(e=>[JSON.stringify(e),e]));
  return {policy:CAPTURE_GRAPH_POLICY,captureKey,pathNodes,nodes:[...nodes.values()],edges:[...unique.values()]};
}
