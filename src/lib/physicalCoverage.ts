import type { importedSpatialEvidence } from './importedSpatialEvidence';
import type { DefPhysicalSnapshot } from './defPhysicalSnapshot';
import type { PlacementSpan } from './placementSpan';

export interface PhysicalCoverageRow { domain:string; state:string; count:number|null; evidence:'SOURCE_OBSERVATION'|'DERIVED_GEOMETRY'|'ILLUSTRATIVE'|'UNAVAILABLE'; detail:string }
export function physicalCoverage(view:NonNullable<ReturnType<typeof importedSpatialEvidence>>,snapshot:DefPhysicalSnapshot|null,span:PlacementSpan|null):PhysicalCoverageRow[]{
  if(snapshot&&(snapshot.binding.captureId!==view.capture.captureId||snapshot.binding.manifestSha256!==view.capture.manifestSha256))throw Error('Coverage refused: incompatible physical snapshot.');
  if(span&&(span.captureId!==view.capture.captureId||span.manifestSha256!==view.capture.manifestSha256||!view.paths.some(p=>p.id===span.timingPathId)))throw Error('Coverage refused: incompatible placement span.');
  const source=(domain:string,count:number,detail:string):PhysicalCoverageRow=>({domain,state:count?'AVAILABLE':'UNAVAILABLE',count:count||null,evidence:count?'SOURCE_OBSERVATION':'UNAVAILABLE',detail});
  const unavailable=(domain:string,detail:string):PhysicalCoverageRow=>({domain,state:'UNAVAILABLE',count:null,evidence:'UNAVAILABLE',detail});
  const masters=snapshot?.cellMasters,die=snapshot?.geometry;
  return [source('Timing paths',view.paths.length,'Parsed paths in the authenticated capture.'),source('Physical placement origins',view.placedInstances,'Reported DEF origins; no cell boundaries inferred.'),source('Congestion markers',view.hotspots.length,'Reported region boxes; layer and severity remain unknown where absent.'),
    {domain:'Die boundary',state:die?.state||'UNAVAILABLE',count:die?.die?1:null,evidence:die?.state==='AVAILABLE'?'SOURCE_OBSERVATION':'UNAVAILABLE',detail:die?.die?'Verified rectangular DEF DIEAREA, distinct from core and padded view bounds.':'Load compatible source-backed DEF evidence.'},
    unavailable('Core boundary','No independently verified core-boundary contract is present.'),
    {domain:'Cell master identities',state:masters?.state||'UNAVAILABLE',count:masters?.instances.length||null,evidence:masters?.instances.length?'SOURCE_OBSERVATION':'UNAVAILABLE',detail:masters?`${masters.instances.length} supported instance/master associations; ${masters.distinctMasters.length} distinct masters. Name tokens do not establish electrical drive.`:'Load compatible DEF master evidence.'},
    unavailable('Physical cell footprints','Footprint coverage is not assessed by this matrix or its Markdown export. Physical Explorer can show separate LEF-derived placement boxes when compatible evidence is loaded; pin and obstruction geometry remain unavailable.'),
    unavailable('Routed-wire geometry','Placement origins and report-order overlays do not establish routed wires.'),
    unavailable('Extracted SPEF parasitics','No parsed source-backed SPEF contract in this capture projection.'),
    unavailable('Cell/net delay split','Reported pin increments do not classify active cell/net contributions.'),
    unavailable('Validated ECO results','No validated optimization outcome or execution receipt is established.'),
    {domain:'Instance-origin Manhattan span',state:span?.state||'UNAVAILABLE',count:span?.supportedHops??null,evidence:span&&span.state!=='UNAVAILABLE'?'DERIVED_GEOMETRY':'UNAVAILABLE',detail:span?`${span.unavailableHops} unavailable hops; supported sum is not complete routed length.`:'Select a supported timing path.'},
    {domain:'Selected-path overlay',state:span?'ILLUSTRATIVE':'UNAVAILABLE',count:null,evidence:span?'ILLUSTRATIVE':'UNAVAILABLE',detail:'Dashed reported-order origin sequence; unclassified clock/data scope and gaps retained.'}];
}
