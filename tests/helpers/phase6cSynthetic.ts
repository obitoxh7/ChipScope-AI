import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, relative, isAbsolute } from 'node:path';
import assert from 'node:assert/strict';
import { diagnosticFixture } from './phase5bSynthetic';
import { captureFixture } from './phase6bSynthetic';
import { LiveCaptureSessions, type LiveWorkerWitness, type NativeCaptureOutput, type LiveSessionRegistration, type LiveCaptureAction } from '../../server/liveCapture';
import { LiveCaptureAdapter } from '../../server/liveCaptureAdapter';
import { LiveCaptureStore } from '../../server/liveCaptureStore';
import { Phase4Authorization } from '../../server/phase4Authorization';
import { LocalPhase4EvidenceResolver } from '../../server/phase4Evidence';
import { EdaBroker, type ExecutionRequest, type ExecutionResult } from '../../server/edaBroker';
import { ValidatedActionService } from '../../server/validatedActions';
import { sha256 } from '../../server/phase4Target';
import { parseReportLocally } from '../../src/lib/parser';

/** Deterministic synthetic transport. No native process or EDA invocation. */
export function liveFixture(origin:LiveWorkerWitness['origin']='MANAGED_LIVE') {
  const f=diagnosticFixture('ps','fF'),base=captureFixture(),h=sha256('synthetic live preparation');
  const sourceFile=base.source.artifacts.find(a=>a.role==='TIMING_REPORT')!;
  const sourceText=base.bytes[sourceFile.fileName].toString().replace('register clocked','flip-flop clocked');
  base.bytes[sourceFile.fileName]=Buffer.from(sourceText);sourceFile.sha256=sha256(sourceText);
  const sourceReport=parseReportLocally(sourceText,sourceFile.fileName);base.source.selection={reportId:sourceReport.id,path:sourceReport.metrics.timing_paths![0]};
  const evidence=base.resolve();
  const state=structuredClone(base.source.state);state.origin=origin==='MANAGED_LIVE'?'MANAGED_LIVE_CAPTURE':origin==='REOPENED_DIAGNOSTIC'?'REOPENED_DIAGNOSTIC':origin==='PARTIAL_RECONSTRUCTION'?'PARTIAL_RECONSTRUCTION':'AUTHORITATIVE_CAPTURE';
  state.preparation.recipeVersion='synthetic-controlled-v1';
  const witness:LiveWorkerWitness={processNonce:'synthetic-process-lease',generation:1,stateEpoch:3,preparationReceiptSha256:h,
    imageId:state.tool.imageId!,executableSha256:state.tool.executableSha256!,context:{...f.input.run.context} as LiveWorkerWitness['context'],origin,alive:true,exclusive:true};
  let calls=0,mutate:(n:NativeCaptureOutput)=>NativeCaptureOutput=n=>n;
  let after=()=>{};let wait:Promise<void>|undefined;
  const nativeReport=f.parserInput.text.slice(f.parserInput.text.indexOf('Startpoint:')).replace('register clocked','flip-flop clocked');
  const registration:LiveSessionRegistration={reference:'synthetic-owned-session',state,evidence,target:{reportId:evidence.target.reportId,pathId:evidence.target.pathId,startpoint:evidence.target.startpoint,endpoint:evidence.target.endpoint,
    group:evidence.target.group,timingScope:'setup',startpointKind:'instance',endpointKind:'port',evidenceRefs:['sha256:'+sourceFile.sha256]},
    worker:{witness:()=>structuredClone(witness),observe:async command=>{
      calls++;if(wait)await wait;const digest=command.match(/CHIPSCOPE_CAPTURE_OBJECT:([a-f0-9]{64}):/)![1],t=registration.target;
      const stdout=[`CHIPSCOPE_CAPTURE_OBJECT:${digest}:startpoint:${t.startpointKind}:${Buffer.from(t.startpoint).toString('hex')}`,
        `CHIPSCOPE_CAPTURE_OBJECT:${digest}:endpoint:${t.endpointKind}:${Buffer.from(t.endpoint).toString('hex')}`,
        `CHIPSCOPE_CAPTURE_UNITS_BEGIN:${digest}`,' time 1ps',' capacitance 1fF',`CHIPSCOPE_CAPTURE_UNITS_END:${digest}`,
        `CHIPSCOPE_CAPTURE_REPORT_BEGIN:${digest}`,nativeReport,`CHIPSCOPE_CAPTURE_REPORT_END:${digest}`].join('\n');
      const result=mutate({exitCode:0,stdout,stderr:''});after();return {...result,stdoutBytes:Buffer.from(result.stdout),stderrBytes:Buffer.from(result.stderr)};
    }}};
  const root=resolve(tmpdir()),temp=mkdtempSync(join(root,'chipscope-phase6c-'));
  const cleanup=()=>{const rel=relative(root,resolve(temp));assert.ok(rel&&!rel.startsWith('..')&&!isAbsolute(rel));rmSync(temp,{recursive:true,force:true});};
  let sessions:LiveCaptureSessions;
  try{sessions=new LiveCaptureSessions([registration]);}catch(error){cleanup();throw error;}
  let clock=Date.now();
  const authority=new Phase4Authorization(new LocalPhase4EvidenceResolver(),()=>new Date(clock).toISOString(),sessions),store=new LiveCaptureStore(temp);
  const adapter=new LiveCaptureAdapter(authority,store),broker=new EdaBroker(new Map([['openroad',adapter]]),()=>new Date().toISOString(),authority),service=new ValidatedActionService(broker,authority);
  const owner=witness.context.ownerId;
  const prepare=()=>{const p=service.prepareCapture(owner,{sessionRef:registration.reference});assert.equal(p.status,'VALIDATED_TEMPLATE','reason' in p?p.reason:'');return (p as {action:LiveCaptureAction}).action;};
  const approval=(action:LiveCaptureAction)=>({approved:true,context:action.context,targetDigest:action.bindingDigest});
  const authorize=(action=prepare()):ExecutionRequest=>authority.authorizeCapture(owner,action.id,approval(action)).request;
  const collect=async()=>{const action=prepare(),r=await service.approveCaptureAndDispatch(owner,action.id,approval(action));assert.ok('execution' in r, 'reason' in r?r.reason:'');return (r as {execution:ExecutionResult}).execution;};
  return {state,witness,registration,temp,sessions,authority,store,adapter,broker,service,owner,prepare,approval,authorize,collect,cleanup,base,
    calls:()=>calls,advanceClock:(ms:number)=>{clock+=ms;},setOutput:(fn:typeof mutate)=>{mutate=fn;},afterObservation:(fn:typeof after)=>{after=fn;},waitFor:(p:Promise<void>)=>{wait=p;}};
}
