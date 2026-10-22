import fs from 'node:fs';
import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { basename, dirname, join, resolve } from 'node:path';
import { localReportStoreRoot } from './fileReportRepository';
import { privateReportDirectory } from './privateReportDirectory';
import { canonical } from './phase4Target';
import type { InvestigationRecord } from '../src/lib/engineering/investigationMemory';

const hash=(value:string)=>createHash('sha256').update(value).digest('hex');
// Existing genuine accepted preview artifacts are approximately 4–6 MB as
// formatted JSON. The signed envelope also escapes their serialized payload.
export const MAX_INVESTIGATION_RECORD_BYTES=16*1024*1024;
const MAX_RECORD=MAX_INVESTIGATION_RECORD_BYTES, MAX_OWNER_BYTES=128*1024*1024, MAX_RECORDS=100;
export class InvestigationStorageError extends Error { constructor(cause?:unknown){super('Investigation history unavailable or integrity check failed; records withheld.',{cause});} }
export function localInvestigationStoreRoot(){const reports=localReportStoreRoot();return join(dirname(dirname(reports)),'investigation-store-v1',basename(reports));}
export function investigationRecordId(record: Omit<InvestigationRecord,'id'|'createdAt'>){return 'investigation-'+hash(canonical(record));}
function validate(record:InvestigationRecord,owner:string){
  if(!record || Object.keys(record).sort().join(',')!=='algorithms,capture,context,createdAt,id,ownerId,path,result,schemaVersion,selection,validatedOutcome'
    || record.schemaVersion!==1 || record.ownerId!==owner || typeof record.createdAt!=='string' || !Number.isFinite(Date.parse(record.createdAt)) || record.validatedOutcome!==null
    || !record.context || !record.capture || !record.path || !record.algorithms || !record.selection
    || record.result?.status!=='RESOLVED' || !record.result.binding || !record.result.preview
    || record.result.code!==record.result.preview.state || record.result.preview.causation!=='unverified'
    || Object.entries(record.selection).some(([k,v])=>record.result.binding![k as keyof typeof record.selection]!==v)
    || record.capture.captureId!==record.selection.captureId || record.capture.manifestSha256!==record.selection.manifestSha256
    || record.capture.artifacts.timing.sha256!==record.result.binding.timingArtifactSha256
    || record.path.sourceLineStart!==record.result.binding.sourceLineStart || record.path.sourceLineEnd!==record.result.binding.sourceLineEnd
    || record.algorithms.investigation!==record.result.preview.policy || record.algorithms.hypotheses!==(record.result.preview.assessment?.policy||'unknown')
    || ['design','runId','stage','corner','mode','scenario'].some(k=>record.context[k as keyof typeof record.context]!==record.capture.sourceContext[k as keyof typeof record.capture.sourceContext])
    || record.result.preview.previews.some(p=>p.executable!==false||p.expectedImpact!==null||p.causation!=='unverified')
    || (record.path.slackNs!==null&&!Number.isFinite(record.path.slackNs)))throw new InvestigationStorageError();
  JSON.stringify(record,(_k,v)=>{if(typeof v==='number'&&!Number.isFinite(v))throw new InvestigationStorageError();return v;});
  const {id,createdAt,...material}=record;if(id!==investigationRecordId(material))throw new InvestigationStorageError();
}

/** Same local durability/privacy discipline as FileReportRepository, separate
 * schema, partition and key. Single local backend; no multi-process database. */
export class InvestigationStore {
  private readonly root:string;
  private readonly key:Buffer;
  /**
   * Opens a private local investigation partition and its fixed-length integrity
   * key. A new partition creates a key; an existing partition with a missing or
   * invalid key is refused rather than silently assigned a new history identity.
   * The directory and regular-file checks are part of the storage boundary.
   * @param root - Server-selected store directory, separate from saved reports.
   * @throws InvestigationStorageError when the partition/key cannot be trusted.
   */
  constructor(root:string){this.root=resolve(root);try{
    const creating=!fs.existsSync(this.root);privateReportDirectory(this.root,creating);
    const key=join(this.root,'integrity.key');if(creating)fs.writeFileSync(key,randomBytes(32),{flag:'wx',mode:0o600});
    this.key=this.readRegular(key,32);if(this.key.length!==32)throw Error('Key');
  }catch(error){throw new InvestigationStorageError(error);}}
  private readRegular(file:string,bound:number){
    const before=fs.lstatSync(file);if(!before.isFile()||before.isSymbolicLink()||before.nlink!==1||before.size>bound)throw new InvestigationStorageError();
    const fd=fs.openSync(file,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0));
    try{const s=fs.fstatSync(fd);if(s.ino!==before.ino||s.dev!==before.dev||s.size!==before.size||s.nlink!==1)throw new InvestigationStorageError();
      const bytes=fs.readFileSync(fd),after=fs.fstatSync(fd);if(bytes.length!==s.size||after.size!==s.size||after.mtimeMs!==s.mtimeMs)throw new InvestigationStorageError();return bytes;
    }finally{fs.closeSync(fd);}
  }
  private ownerDir(owner:string){if(typeof owner!=='string'||!owner||owner!==owner.trim()||owner.length>256||/[\x00-\x1f]/.test(owner))throw new InvestigationStorageError();return join(this.root,hash(JSON.stringify(['owner',owner])));}
  private files(owner:string){
    privateReportDirectory(this.root);if(!this.readRegular(join(this.root,'integrity.key'),32).equals(this.key))throw new InvestigationStorageError();
    const dir=this.ownerDir(owner);if(!fs.existsSync(dir))return [];
    const s=fs.lstatSync(dir);if(!s.isDirectory()||s.isSymbolicLink())throw new InvestigationStorageError();
    const names=fs.readdirSync(dir);if(names.length>MAX_RECORDS||names.some(n=>!/^investigation-[a-f0-9]{64}\.json$/.test(n)))throw new InvestigationStorageError();
    const files=names.map(n=>join(dir,n));if(files.reduce((sum,f)=>sum+fs.lstatSync(f).size,0)>MAX_OWNER_BYTES)throw new InvestigationStorageError();return files;
  }
  private decode(file:string,owner:string){
    const e=JSON.parse(this.readRegular(file,MAX_RECORD).toString('utf8'));
    if(Object.keys(e).sort().join(',')!=='mac,payload,version'||e.version!==1||typeof e.payload!=='string'||!/^[a-f0-9]{64}$/.test(e.mac))throw new InvestigationStorageError();
    const mac=createHmac('sha256',this.key).update(e.payload).digest();if(!timingSafeEqual(mac,Buffer.from(e.mac,'hex')))throw new InvestigationStorageError();
    const record=JSON.parse(e.payload);validate(record,owner);if(file!==join(this.ownerDir(owner),record.id+'.json'))throw new InvestigationStorageError();return record as InvestigationRecord;
  }
  /**
   * Reads and authenticates every record in one owner partition before returning
   * newest-first history with stable ID tie-breaking. HMAC, schema/source bindings,
   * file identity and quotas must pass; one invalid/pending record withholds the
   * collection instead of masquerading as an empty successful history.
   * Authentication protects integrity, not encryption or physical correctness.
   */
  list(owner:string){try{return this.files(owner).map(f=>this.decode(f,owner)).sort((a,b)=>b.createdAt.localeCompare(a.createdAt)||a.id.localeCompare(b.id));}catch(error){throw new InvestigationStorageError(error);}}
  /**
   * Stores a validated immutable investigation within existing byte/count quotas.
   * A duplicate content ID returns the authenticated original, preserving its
   * first creation time. Validated outcomes remain absent under this schema;
   * persistence does not turn a hypothesis into a measured optimization result.
   *
   * New records use an HMAC envelope, exclusive pending file, flush, rename and
   * readback verification. Interrupted pending writes cause later reads to fail
   * closed; this single-backend protocol is not a multi-process transaction store.
   * @returns The original/new record and whether it was already present.
   * @throws InvestigationStorageError on invalid evidence, storage or integrity.
   */
  put(record:InvestigationRecord){try{
    validate(record,record.ownerId);const current=this.list(record.ownerId),existing=current.find(r=>r.id===record.id);if(existing)return {record:existing,duplicate:true};
    const payload=JSON.stringify(record),bytes=Buffer.from(JSON.stringify({version:1,payload,mac:createHmac('sha256',this.key).update(payload).digest('hex')}));
    if(bytes.length>MAX_RECORD||current.length>=MAX_RECORDS||this.files(record.ownerId).reduce((sum,f)=>sum+fs.statSync(f).size,0)+bytes.length>MAX_OWNER_BYTES)throw new InvestigationStorageError();
    const dir=this.ownerDir(record.ownerId);if(!fs.existsSync(dir))fs.mkdirSync(dir,{mode:0o700});
    const temp=join(dir,record.id+'.'+randomUUID()+'.pending'),destination=join(dir,record.id+'.json'),fd=fs.openSync(temp,'wx',0o600);
    try{fs.writeFileSync(fd,bytes);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
    // Pending files from interrupted writes make later reads fail closed.
    fs.renameSync(temp,destination);
    if(process.platform!=='win32'){const d=fs.openSync(dir,'r');try{fs.fsyncSync(d);}finally{fs.closeSync(d);}}
    if(!this.readRegular(destination,MAX_RECORD).equals(bytes))throw new InvestigationStorageError();return {record,duplicate:false};
  }catch(error){throw new InvestigationStorageError(error);}}
}
