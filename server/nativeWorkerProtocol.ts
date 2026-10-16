import { sha256 } from './phase4Target';
import type { WorkerIdentity } from './managedWorker';

export const NATIVE_PROTOCOL='CSW1';
export const NATIVE_HEADER_LIMIT=2048;
export const NATIVE_BODY_LIMIT=65536;
export const EMPTY_DIGEST=sha256('');
export const ZERO_BINDING='0'.repeat(64);
// Exact bytes previously recorded for this pinned image. No generic banner filter.
export const NATIVE_BANNER=Buffer.from('OpenROAD unknown \nFeatures included (+) or not (-): -GPU +GUI -Python\nThis program is licensed under the BSD-3 license. See the LICENSE file for details.\nComponents of this program may be licensed under more restrictive licenses which must be honored.\n');
export interface WireBinding {
  identity:WorkerIdentity;container:string;stagingId:string;bootstrapSha256:string;
  requestId:string;kind:'START'|'PREPARE'|'OBSERVE'|'CLOSE';sequence:number;epochStart:number;epochEnd:number;commandSha256:string;bindingDigest:string;
}
export function wireHeader(b:WireBinding,phase:'HELLO'|'REQUEST'|'BEGIN'|'END',channel:'stdout'|'stderr'|'stdin',status:string):string {
  const i=b.identity;
  const fields=[NATIVE_PROTOCOL,phase,channel,b.requestId,i.workerId,i.generation,i.processStart,i.transportId,b.container,b.stagingId,
    b.bootstrapSha256,i.imageId,i.executableSha256,i.pid,b.kind,b.sequence,b.epochStart,b.epochEnd,b.commandSha256,status,b.bindingDigest];
  if(fields.some(f=>!/^[-A-Za-z0-9_:]+$/.test(String(f)))||fields.join('|').length>NATIVE_HEADER_LIMIT)throw new Error('Invalid wire identities.');
  return fields.join('|');
}
export const controlFrame=(header:string):Buffer=>Buffer.from('\0'+header+'\0','ascii');

/** NUL is a reserved transport byte, never a native evidence byte. Headers
 * are canonical ASCII between two NULs, independently on each channel.
 * Report bodies preserve every other byte; UTF-8 is checked only at END.
 * A body containing NUL cannot be published: it is refused as framing.
 * No newline parsing, trim, channel merging or growing unbounded buffer. */
export class NativeStreamParser {
  #control=false;#header:Buffer[]=[];#headerSize=0;#body:Buffer[]=[];#bodySize=0;
  #startup:Buffer[]=[];#startupSize=0;#stage:'START'|'IDLE'|'BEGIN'|'BODY'|'END'='START';
  #expected?:WireBinding;
  constructor(readonly channel:'stdout'|'stderr',readonly hello:(header:string)=>void,
    readonly ended:(status:number,body:Buffer)=>void,readonly fail:(reason:string)=>void){}
  expect(binding:WireBinding):void {
    if(!['IDLE','END'].includes(this.#stage)||this.#control)throw new Error('Concurrent or partial native frame.');
    this.#expected=binding;this.#stage='BEGIN';this.#body=[];this.#bodySize=0;
  }
  idle():void {if(this.#stage!=='END')throw new Error('Incomplete native reply.');this.#stage='IDLE';this.#expected=undefined;}
  push(chunk:Uint8Array):void {
    try {
      if(!(chunk instanceof Uint8Array))throw new Error('Native stream encoding changed.');
      // Views do not copy an oversized incoming chunk before its bounds are checked.
      const bytes=Buffer.from(chunk.buffer,chunk.byteOffset,chunk.byteLength);
      let offset=0;
      while(offset<bytes.length) {
        const nul=bytes.indexOf(0,offset),end=nul<0?bytes.length:nul,part=bytes.subarray(offset,end);
        if(this.#control) {
          if(this.#headerSize+part.length>NATIVE_HEADER_LIMIT)throw new Error('Native header overflow.');
          if(part.some(byte=>byte<0x20||byte>0x7e))throw new Error('Non-ASCII native header.');
          if(part.length){this.#header.push(Buffer.from(part));this.#headerSize+=part.length;}
        } else if(part.length) {
          if(this.#stage==='START') {
            // Stderr has no allowed startup banner. Reject before allocation and
            // classify native errors consistently across chunk boundaries.
            if(this.channel!=='stdout')throw new Error('Unframed native stderr before HELLO.');
            if(this.#startupSize+part.length>NATIVE_BANNER.length)throw new Error('Startup output overflow.');
            this.#startup.push(Buffer.from(part));this.#startupSize+=part.length;
            const prefix=Buffer.concat(this.#startup,this.#startupSize);
            if(!NATIVE_BANNER.subarray(0,prefix.length).equals(prefix))throw new Error('Unexpected startup bytes.');
          } else if(this.#stage==='BODY') {
            if(this.#bodySize+part.length>NATIVE_BODY_LIMIT)throw new Error('Native body overflow.');
            this.#body.push(Buffer.from(part));this.#bodySize+=part.length;
          } else throw new Error('Unsolicited bytes or body after END.');
        }
        if(nul<0)break;
        if(this.#control) {
          const header=Buffer.concat(this.#header,this.#headerSize).toString('ascii');
          this.#control=false;this.#header=[];this.#headerSize=0;this.header(header);
        } else this.#control=true;
        offset=nul+1;
      }
    } catch(error){this.fail(error instanceof Error?error.message:'Invalid native stream.');}
  }
  eof(allowClosed=false):void {
    if(this.#control||!allowClosed||this.#stage!=='END')this.fail('Unexpected EOF or partial native frame.');
  }
  private header(header:string):void {
    if(this.#stage==='START') {
      const banner=Buffer.concat(this.#startup,this.#startupSize);
      if(banner.length&&!banner.equals(NATIVE_BANNER))throw new Error('Partial startup banner.');
      this.#stage='IDLE';this.hello(header);return;
    }
    const b=this.#expected;if(!b)throw new Error('Unsolicited native control frame.');
    if(this.#stage==='BEGIN') {
      if(header!==wireHeader(b,'BEGIN',this.channel,'-'))throw new Error('Wrong or malformed BEGIN binding.');
      this.#stage='BODY';return;
    }
    if(this.#stage!=='BODY')throw new Error('Duplicate or unsolicited native frame.');
    const status=header.split('|')[19];
    if(!/^[0-4]$/.test(status)||header!==wireHeader(b,'END',this.channel,status))throw new Error('Wrong or malformed END binding/status.');
    const body=Buffer.concat(this.#body,this.#bodySize);
    if(!Buffer.from(body.toString('utf8'),'utf8').equals(body))throw new Error('Invalid native body UTF-8.');
    this.#stage='END';this.ended(Number(status),body);
  }
}
