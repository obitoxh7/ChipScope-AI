import type { Express } from 'express';
import { contextForAssertion, contextForReport, contextsComparable } from '../src/lib/contextPolicy';
import { DEF_PHYSICAL_POLICY, parseDefDieGeometry, type DefPhysicalSnapshot } from '../src/lib/defPhysicalSnapshot';
import type { ReportIngestionService, StoredReport } from './ingestion';
import { LOCAL_PHASE4_REGISTRATION, readVerifiedCapture, verifiedCaptureExecutionContext, type CaptureRegistration } from './phase4Evidence';
import { exactKeys } from './phase4Target';
import { parseDefCellMasters } from '../src/lib/defCellMasters';
import { validatePhysicalSnapshot } from '../src/lib/defPhysicalSnapshot';
import { readLocalLefGeometry } from './lefGeometrySource';

export function physicalSnapshot(owner:string,input:unknown,records:readonly StoredReport[],registration:CaptureRegistration=LOCAL_PHASE4_REGISTRATION):DefPhysicalSnapshot {
  if(owner!==registration.context.ownerId||!exactKeys(input,['captureId','manifestSha256']))throw Error('Physical capture selection refused.');
  const capture=readVerifiedCapture(registration),manifest=capture.manifest,grant=verifiedCaptureExecutionContext(capture,owner);
  if(input.captureId!==manifest.capture.captureId||input.manifestSha256!==capture.manifestSha256)throw Error('Physical capture binding refused.');
  const saved=records.filter(r=>r.report.captureProvenance?.captureId===input.captureId);
  if(saved.length!==3)throw Error('Complete saved capture required.');
  for(const role of ['timing','placement','congestion'] as const){const a=manifest.artifacts[role],matches=saved.filter(r=>r.report.fileName===a.file);
    if(matches.length!==1||matches[0].ownerId!==owner||matches[0].artifactChecksum!==a.sha256||matches[0].report.captureProvenance?.manifestSha256!==capture.manifestSha256
      || !contextsComparable(contextForReport(matches[0].report),contextForAssertion(grant)))throw Error('Saved physical evidence mismatch.');
  }
  const artifact=manifest.artifacts.placement,placement=saved.find(r=>r.report.fileName===artifact.file)!;
  const text=capture.bytes[artifact.file].toString('utf8');
  const snapshot:DefPhysicalSnapshot={schemaVersion:1,policy:DEF_PHYSICAL_POLICY,binding:{captureId:manifest.capture.captureId,manifestSha256:capture.manifestSha256,placementReportId:placement.report.id,placementArtifactSha256:artifact.sha256,contextIdentity:placement.report.ingestionIdentity!.contextIdentity},fileName:artifact.file,geometry:parseDefDieGeometry(text),cellMasters:parseDefCellMasters(text)};
  const lef=readLocalLefGeometry();if(lef&&snapshot.cellMasters?.distinctMasters.every(name=>lef.masters.some(m=>m.name===name)))snapshot.lefGeometry=lef;
  return validatePhysicalSnapshot(snapshot,saved.map(r=>r.report));
}

export function installPhysicalSnapshotRoute(app:Express,reports:ReportIngestionService,enabled:boolean){
  app.get('/api/reports/physical-snapshot',async(req,res)=>{
    if(!enabled)return res.status(409).json({code:'PHYSICAL_SNAPSHOT_UNAVAILABLE'});
    // Express query dictionaries have a null prototype. Copy transport fields
    // into a plain object before the existing strict exact-key validation.
    try{const snapshot=physicalSnapshot(res.locals.uid,{...req.query},await reports.list(res.locals.uid,100));return res.json(snapshot);}
    catch{return res.status(409).json({code:'PHYSICAL_SNAPSHOT_EVIDENCE_UNAVAILABLE'});}
  });
}
