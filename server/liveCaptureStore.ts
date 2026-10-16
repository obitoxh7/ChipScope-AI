import { mkdirSync, readFileSync, writeFileSync, lstatSync, existsSync } from 'node:fs';
import { join, resolve, relative, isAbsolute } from 'node:path';
import { canonical, immutable, sha256, exactKeys } from './phase4Target';
import { readCapturedRaw } from './diagnosticCapture';
import type { CaptureExecutionReceipt, DiagnosticCaptureBundle } from '../src/lib/engineering/captureContract';
import { LIVE_CAPTURE_CAPABILITY, readObservationBytes, type LiveObservation } from './liveCapture';

/** Local content-addressed files and process-local reference authority. A disk
 * receipt is an audit record, never a portable execution/origin grant. */
export class LiveCaptureStore {
  readonly #root:string;
  readonly #issued=new Map<string,{owner:string;bundle:DiagnosticCaptureBundle;files:Record<string,string>;directory:string;document:string;bundleObject:string}>();
  constructor(root:string) {this.#root=resolve(root);}
  private contained(directory:string):void {
    const rel=relative(this.#root,resolve(directory));if(rel.startsWith('..')||isAbsolute(rel))throw new Error('Capture storage containment failure.');
    for(const dir of [this.#root,join(this.#root,'objects'),directory])if(existsSync(dir)&&(!lstatSync(dir).isDirectory()||lstatSync(dir).isSymbolicLink()))throw new Error('Capture storage directory must not be a link.');
  }
  private write(directory:string,name:string,bytes:Uint8Array):void {
    this.contained(directory);const file=join(directory,name);
    if(existsSync(file)){if(lstatSync(file).isSymbolicLink()||sha256(readFileSync(file))!==sha256(bytes))throw new Error('Immutable capture artifact conflict.');}
    else writeFileSync(file,bytes,{flag:'wx',mode:0o400});
  }
  preserve(receipt:CaptureExecutionReceipt,files:Record<string,Uint8Array>):{directory:string;read:(name:string)=>Uint8Array} {
    if(!/^[a-f0-9]{64}$/.test(receipt.id)||canonical(Object.keys(files).sort())!==canonical(Object.keys(receipt.artifactHashes).sort()))throw new Error('Capture storage manifest mismatch.');
    const directory=join(this.#root,'objects',receipt.id);this.contained(directory);
    for(const [name,data]of Object.entries(files))if(!/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(name)||['bundle.json','receipt.json'].includes(name)||sha256(data)!==receipt.artifactHashes[name])throw new Error('Capture storage hash/name mismatch.');
    mkdirSync(directory,{recursive:true});this.contained(directory);
    for(const [name,data]of Object.entries(files))this.write(directory,name,data);
    const read=(name:string)=>{this.contained(directory);if(!Object.hasOwn(receipt.artifactHashes,name))throw new Error('Unregistered raw artifact.');const file=join(directory,name);if(lstatSync(file).isSymbolicLink())throw new Error('Linked raw artifact refused.');return readFileSync(file);};
    return {directory,read};
  }
  commit(owner:string,bundle:DiagnosticCaptureBundle,directory:string):string {
    const receipt=bundle.collection;if(!receipt||receipt.approval.approvedBy!==owner)throw new Error('No issued collection receipt for this owner.');
    for(const artifact of bundle.artifacts)readCapturedRaw(owner,bundle,artifact.id);
    this.contained(directory);if(directory!==join(this.#root,'objects',receipt.id))throw new Error('Content address mismatch.');
    for(const [name,hash]of Object.entries(receipt.artifactHashes))if(lstatSync(join(directory,name)).isSymbolicLink()||sha256(readFileSync(join(directory,name)))!==hash)throw new Error('Raw artifact changed before commit.');
    const document=canonical(bundle),ref='capture6-'+receipt.id,bundleObject='bundle-'+sha256(document)+'.json';
    this.write(directory,'receipt.json',Buffer.from(canonical(receipt)));this.write(directory,'bundle.json',Buffer.from(document));
    this.write(directory,bundleObject,Buffer.from(document));
    this.#issued.set(ref,{owner,bundle,files:immutable({...receipt.artifactHashes}),directory,document,bundleObject});return ref;
  }
  resolve(owner:string,input:unknown):DiagnosticCaptureBundle {
    if(!exactKeys(input,['captureRef']))throw new Error('Capture lookup is reference-only.');
    const e=typeof input.captureRef==='string'&&this.#issued.get(input.captureRef);
    if(!e||e.owner!==owner)throw new Error('Capture reference is not issued for this authenticated owner.');
    this.contained(e.directory);
    for(const [name,hash]of Object.entries(e.files))if(lstatSync(join(e.directory,name)).isSymbolicLink()||sha256(readFileSync(join(e.directory,name)))!==hash)throw new Error('Stored raw evidence changed.');
    if(lstatSync(join(e.directory,'bundle.json')).isSymbolicLink()||lstatSync(join(e.directory,'receipt.json')).isSymbolicLink()
      ||lstatSync(join(e.directory,e.bundleObject)).isSymbolicLink()||readFileSync(join(e.directory,e.bundleObject),'utf8')!==e.document
      ||readFileSync(join(e.directory,'bundle.json'),'utf8')!==e.document||readFileSync(join(e.directory,'receipt.json'),'utf8')!==canonical(e.bundle.collection))throw new Error('Capture document changed.');
    return e.bundle;
  }
  preserveFailure(observation:LiveObservation,reason:string):void {
    const {action,native}=observation,max=LIVE_CAPTURE_CAPABILITY.maximumOutput;
    const raw=readObservationBytes(observation,false),stdout=raw.stdout.subarray(0,max),stderr=raw.stderr.subarray(0,max);
    const record=canonical({schemaVersion:1,status:'FAILED',actionId:action.id,approval:action.approval,context:action.context,target:action.target,
      state:action.state,witness:action.witness,commandSha256:action.commandSha256,sequence:observation.sequence,startedAt:observation.startedAt,finishedAt:observation.finishedAt,
      exitCode:native.exitCode,reason,stdoutSha256:sha256(stdout),stderrSha256:sha256(stderr),truncated:!!native.truncated||raw.stdout.length>max||raw.stderr.length>max,
      timedOut:!!native.timedOut,continuityVerified:observation.continuityVerified,normalizedEvidence:false});
    const directory=join(this.#root,'objects','failed-'+sha256(record));this.contained(directory);mkdirSync(directory,{recursive:true});
    this.write(directory,'stdout.txt',stdout);this.write(directory,'stderr.txt',stderr);this.write(directory,'failure.json',Buffer.from(record));
  }
}
