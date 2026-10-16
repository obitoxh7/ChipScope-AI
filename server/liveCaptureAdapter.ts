import { randomUUID } from 'node:crypto';
import { parseReportLocally } from '../src/lib/parser';
import type { EdaAdapter, ExecutionRequest, ExecutionResult, ToolCapability } from './edaBroker';
import { DiagnosticCaptureRegistry, type RegisteredCaptureSource } from './diagnosticCapture';
import { canonical, immutable, sha256 } from './phase4Target';
import { LIVE_CAPTURE_OPERATION, LIVE_CAPTURE_CAPABILITY, nativeParserEnvelope, sealCollectedRegistration, sealCollectedResult, verifyLiveOutput, sealFailedCollectedResult, readObservationBytes, type LiveObservation } from './liveCapture';
import { Phase4Authorization } from './phase4Authorization';
import { LiveCaptureStore } from './liveCaptureStore';

/** Observation of a composed owned process only. Cannot launch Docker, load
 * inputs, reconstruct state, prepare analysis or execute caller commands. */
export class LiveCaptureAdapter implements EdaAdapter {
  constructor(private readonly authority:Phase4Authorization,private readonly store:LiveCaptureStore) {}
  async capability():Promise<ToolCapability> {return {tool:'openroad',available:!!this.authority.captureSessions,operations:[LIVE_CAPTURE_OPERATION],reason:'Requires an approved exclusively managed live session.'};}
  async execute(request:ExecutionRequest):Promise<ExecutionResult> {
    const id=randomUUID(),startedAt=new Date().toISOString();let observation:LiveObservation|undefined;
    try {
      if(request.operation!==LIVE_CAPTURE_OPERATION||!this.authority.captureSessions)throw new Error('Unsupported or unavailable capture operation.');
      observation=await this.authority.captureSessions.observe(request,this.authority);
      if(!observation.continuityVerified)throw new Error('Analysis state changed during the capture lease.');
      const channels=readObservationBytes(observation);
      const {action,native,sequence,finishedAt}=observation,{report,units}=verifyLiveOutput(action,native);
      const parserInput=nativeParserEnvelope(report,units),parsed=parseReportLocally(parserInput,'timing.rpt'),paths=parsed.metrics.timing_paths||[];
      if(paths.length!==1||paths[0].startpoint!==action.target.startpoint||paths[0].endpoint!==action.target.endpoint||paths[0].group!==action.target.group)throw new Error('Parsed observation has missing or ambiguous selected identity.');
      const registration=canonical({schemaVersion:1,actionId:action.id,bindingDigest:action.bindingDigest,approval:action.approval,
        state:action.state,witness:action.witness,sequence,capturedAt:finishedAt,planVersion:1,capability:LIVE_CAPTURE_CAPABILITY.id});
      const files:Record<string,Buffer>={
        'native-report.rpt':Buffer.from(report),'timing.rpt':Buffer.from(parserInput),'units.log':Buffer.from(units),
        'observation.tcl':Buffer.from(action.command),'stdout.txt':channels.stdout,'stderr.txt':channels.stderr,'registration.json':Buffer.from(registration)};
      const roles=[['NATIVE_REPORT','native-report.rpt'],['TIMING_REPORT','timing.rpt'],['UNIT_LOG','units.log'],['RECIPE','observation.tcl'],['STDOUT','stdout.txt'],['STDERR','stderr.txt'],['REGISTRATION','registration.json']] as const;
      const source:RegisteredCaptureSource={reference:'capture6-'+id,ownerId:request.ownerId,format:'OPENSTA_FIXED_TEXT',selection:{reportId:parsed.id,path:paths[0]},
        state:{...structuredClone(action.state),registrationSha256:sha256(registration),captureId:'live-'+id,event:{capturedAt:finishedAt,sequence,executedPlanVersion:1}},
        artifacts:roles.map(([role,fileName])=>({role,fileName,sha256:sha256(files[fileName])})),read:name=>files[name]};
      const receipt=sealCollectedRegistration(observation,source),stored=this.store.preserve(receipt,files);source.read=stored.read;
      const bundle=new DiagnosticCaptureRegistry(source,receipt).resolve(request.ownerId,{sourceRef:source.reference});
      if(bundle.artifacts.some(a=>a.status!=='VERIFIED')||bundle.completeness.some(e=>e.required&&e.status!=='CAPTURED'))throw new Error('Required capture evidence failed deterministic validation.');
      const ref='capture6-'+receipt.id;
      const result:ExecutionResult=immutable({id,state:'completed',tool:'openroad',startedAt,finishedAt:new Date().toISOString(),exitCode:0,
        stdout:native.stdout,stderr:native.stderr,artifacts:[ref],captureReceipt:receipt});
      sealCollectedResult(result,request,receipt,bundle,()=>this.store.commit(request.ownerId,bundle,stored.directory));return result;
    } catch(error) {
      const reason=error instanceof Error?error.message:'Live capture failed.',bound=(text:string)=>text.slice(0,LIVE_CAPTURE_CAPABILITY.maximumOutput);
      const result:ExecutionResult=immutable({id,state:'failed',tool:'openroad',startedAt,finishedAt:new Date().toISOString(),exitCode:1,
        stdout:bound(observation?.native.stdout||''),stderr:bound(observation?.native.stderr||''),artifacts:[],reason});
      if(observation){try{this.store.preserveFailure(observation,reason);}catch{/* A storage failure cannot yield trusted evidence. */}sealFailedCollectedResult(result,request,observation);}
      return result;
    }
  }
}
