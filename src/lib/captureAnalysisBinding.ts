import type { ParsedReport } from '../types';
import type { importedSpatialEvidence } from './importedSpatialEvidence';
import { CAPTURE_GRAPH_POLICY, type CaptureEvidenceGraph } from './engineering/captureGraph';
import { entityId } from './engineering/model';
import { contextForAssertion, contextForReport, contextsComparable } from './contextPolicy';
import { canonicalIngestionContextBinding, canonicalIngestionContextIdentity } from './ingestionIdentity';

export type CaptureView=NonNullable<ReturnType<typeof importedSpatialEvidence>>;
/** Validate the existing projection/graph without parsing or deriving a second
 * capture. This is a browser evidence guard, never server authorization. */
export function bindCaptureAnalysis(reports:readonly ParsedReport[],view:CaptureView,graph:CaptureEvidenceGraph){
  const capture=view.capture,timing=reports.find(r=>r.fileName===capture.artifacts.timing.file),context=timing&&contextForReport(timing);
  if(!timing||!context?.complete||!contextsComparable(contextForAssertion(capture.sourceContext),contextForAssertion(timing.captureProvenance?.sourceContext||{}))
    ||timing.metrics.timing_paths?.length!==view.paths.length||timing.metrics.timing_paths.some((p,i)=>p!==view.paths[i])
    ||reports.some(r=>{const identity=r.ingestionIdentity,artifact=Object.values(capture.artifacts).find(a=>a.file===r.fileName);return !identity||!artifact
      ||JSON.stringify(r.captureProvenance)!==JSON.stringify(capture)||!contextsComparable(context,contextForReport(r))
      ||identity.artifactChecksum!==artifact.sha256||r.id!==`report-${identity.engineeringIdentity.slice(0,24)}`
      ||identity.contextIdentity!==canonicalIngestionContextIdentity(identity.ownerId,identity.context)
      ||identity.contextBinding!==canonicalIngestionContextBinding(identity.contextIdentity,identity.engineeringIdentity);})
    ||graph.policy!==CAPTURE_GRAPH_POLICY||graph.captureKey!==entityId(CAPTURE_GRAPH_POLICY,capture.captureId,capture.manifestSha256,timing.ingestionIdentity!.engineeringIdentity))throw Error('Capture analysis refused: source/context/graph binding mismatch.');
  const nodes=new Map(graph.nodes.map(n=>[n.id,n])),byReport=new Map(reports.map(r=>[r.id,r]));
  const placementReport=reports.find(r=>r.spatialEvidence?.kind==='placement'),pe=placementReport?.spatialEvidence;
  const placed=new Map(pe?.kind==='placement'?pe.evidence.placements.map(p=>[p.instanceName,p]):[]);
  if(nodes.size!==graph.nodes.length)throw Error('Capture analysis refused: duplicate graph identity.');
  for(const node of graph.nodes)for(const ref of node.sources||[])if(byReport.get(ref.reportId)?.ingestionIdentity?.artifactChecksum!==ref.artifactSha256||byReport.get(ref.reportId)?.fileName!==ref.fileName)throw Error('Capture analysis refused: graph source mismatch.');
  for(const edge of graph.edges){if(!nodes.has(edge.from)||!nodes.has(edge.to)||edge.causation!=='unverified')throw Error('Capture analysis refused: invalid graph relationship.');for(const ref of edge.sources||[])if(byReport.get(ref.reportId)?.ingestionIdentity?.artifactChecksum!==ref.artifactSha256||byReport.get(ref.reportId)?.fileName!==ref.fileName)throw Error('Capture analysis refused: graph relationship source mismatch.');
    if(edge.relation==='INSTANCE_HAS_PLACEMENT'){const instance=nodes.get(edge.from)!,location=nodes.get(edge.to)!,name=instance.properties.physicalName,p=typeof name==='string'?placed.get(name):undefined;
      if(!p||instance.id!==entityId(graph.captureKey,'instance',p.instanceName)||location.id!==entityId(graph.captureKey,'placement',p.instanceName)
        ||location.properties.xMicrons!==p.locationMicrons[0]||location.properties.yMicrons!==p.locationMicrons[1]||location.properties.xDbu!==p.locationDbu[0]||location.properties.yDbu!==p.locationDbu[1]
        ||!location.sources?.some(s=>s.reportId===placementReport.id&&s.lineStart===p.provenance.line&&s.lineEnd===p.provenance.line))throw Error('Capture analysis refused: placement source/coordinates mismatch.');}}
  for(const path of view.paths){const node=path.id&&nodes.get(graph.pathNodes[path.id]),p=path.provenance;
    if(!path.id||!p||node?.type!=='path'||node.properties.timingPathId!==path.id||!Object.is(node.properties.slackNs,p.canonicalSlack?.value??null)||node.properties.timingScope!==p.timingScope
      ||!node.sources?.some(s=>s.reportId===timing.id&&s.artifactSha256===capture.artifacts.timing.sha256&&s.lineStart===p.sourceLineStart&&s.lineEnd===p.sourceLineEnd))throw Error('Capture analysis refused: selected source path mismatch.');}
  for(const hotspot of view.hotspots){const matches=graph.nodes.filter(n=>n.type==='hotspot'&&n.label===hotspot.id),node=matches[0];if(matches.length!==1||node.properties.bboxMicrons!==JSON.stringify(hotspot.bboxMicrons)||!node.sources?.some(s=>s.lineStart===hotspot.provenance.line))throw Error('Capture analysis refused: hotspot source/geometry mismatch.');}
  return {timing,nodes,placement:reports.find(r=>r.spatialEvidence?.kind==='placement'),congestion:reports.find(r=>r.spatialEvidence?.kind==='congestion')};
}
