import {existsSync,lstatSync} from 'node:fs';
import {join} from 'node:path';
import {LOCAL_PHASE4_REGISTRATION,readVerifiedCapture,verifiedCaptureExecutionContext} from '../../server/phase4Evidence';
import {FileReportRepository,localReportStoreRoot} from '../../server/fileReportRepository';
(async()=>{
  const capture=readVerifiedCapture(LOCAL_PHASE4_REGISTRATION);
  verifiedCaptureExecutionContext(capture,LOCAL_PHASE4_REGISTRATION.context.ownerId);
  const root=localReportStoreRoot(),key=join(root,'integrity.key');
  // Never create/replace a missing store or integrity key during release preflight.
  if(!existsSync(key)||!lstatSync(key).isFile())throw Error('Existing private store required');
  const records=await new FileReportRepository(root).list(LOCAL_PHASE4_REGISTRATION.context.ownerId,100);
  const saved=records.filter(r=>r.report.captureProvenance?.captureId===capture.manifest.capture.captureId);
  const complete=saved.length===3&&(['timing','placement','congestion'] as const).every(role=>saved.filter(r=>r.report.fileName===capture.manifest.artifacts[role].file&&r.artifactChecksum===capture.manifest.artifacts[role].sha256&&r.report.captureProvenance?.manifestSha256===capture.manifestSha256).length===1);
  console.log(JSON.stringify({ready:true,verifiedInputs:true,savedTripletAvailable:complete,savedReports:saved.length}));
})().catch(()=>{console.error('Release preflight refused: verified registered inputs and an intact private report store are required. No data was replaced.');process.exitCode=1;});
