import type { SavedInvestigationSelection } from './engineering/investigation';
export type DiagnosticObject={kind:'instance'|'pin'|'net'|'path';name:string};
export type DiagnosticCommand='report_checks'|'report_instance'|'report_net';
// No profile in the permitted evidence establishes the local binary's command
// signatures, read-only behavior and exact loaded-state/path discrimination.
export const validatedDiagnosticProfiles:readonly string[]=Object.freeze([]);
const missing=Object.freeze(['RECORDED_TOOL_VERSION_UNKNOWN','COMMAND_AND_OPTIONS_NOT_PROFILE_VERIFIED','LOADED_DESIGN_AND_TIMING_STATE_UNVERIFIED','EXACT_NATIVE_OBJECT_CLASS_RESOLUTION_UNVERIFIED','ARCHIVED_PATH_IDENTITY_NOT_PROVEN_BY_ENDPOINT_EQUALITY','READ_ONLY_SIDE_EFFECTS_AND_OUTPUT_BOUND_NOT_PROFILE_VERIFIED']);
/** No executable script is generated from an unvalidated profile. */
export const diagnosticTcl = Object.freeze({
  state: 'BLOCKED_COMPATIBILITY_VALIDATION',
  enabled: false,
  reason: 'Tool version and command/options, loaded design and timing context, and exact source-path target resolution have not been independently verified. Executable TCL export is unavailable.',
  missingPrerequisites:missing,
} as const);

/** Literal serialization is only one necessary property, not compatibility
 * proof. No arbitrary value becomes Tcl source and no script is exported. */
export function diagnosticNameLiteral(value:string):string{
  if(typeof value!=='string'||!value||value.includes('\0'))throw Error('Unsupported diagnostic object name.');
  for(let i=0;i<value.length;i++){const c=value.charCodeAt(i);if(c>=0xd800&&c<=0xdbff){const next=value.charCodeAt(++i);if(!(next>=0xdc00&&next<=0xdfff))throw Error('Invalid Unicode identity.');}else if(c>=0xdc00&&c<=0xdfff)throw Error('Invalid Unicode identity.');}
  const bytes=new TextEncoder().encode(value);if(bytes.length>4096)throw Error('Diagnostic object name too long.');
  return `[encoding convertfrom utf-8 [binary decode hex {${Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('')}}]]`;
}
const exact=(input:unknown,keys:string[]):input is Record<string,unknown>=>!!input&&Object.getPrototypeOf(input)===Object.prototype&&Object.keys(input).sort().join('|')===[...keys].sort().join('|');
/** Callers cannot supply profile claims, Tcl, flags or substitute object
 * classes. The supplied context must come from the authenticated capture;
 * this pure browser guard does not itself authenticate any request. Every
 * outcome remains blocked while the verified profile registry is empty. */
export function validateDiagnosticExport(input:unknown,context:{selection:SavedInvestigationSelection;objects:readonly DiagnosticObject[]}){
  let refusal='INVALID_DIAGNOSTIC_REQUEST';
  if(exact(input,['captureId','manifestSha256','reportId','timingPathId','command','target'])&&exact(input.target,['kind','name'])
    &&Object.entries(context.selection).every(([k,v])=>input[k]===v)&&typeof input.command==='string'&&typeof input.target.name==='string'){
    const object=input.target,kindForCommand:Record<DiagnosticCommand,DiagnosticObject['kind']>={report_checks:'path',report_instance:'instance',report_net:'net'};
    if(Object.hasOwn(kindForCommand,input.command)&&object.kind===kindForCommand[input.command as DiagnosticCommand]){
      if(!context.objects.some(o=>o.kind===object.kind&&o.name===object.name))refusal='EXACT_SOURCE_OBJECT_BINDING_UNAVAILABLE';
      else {try{diagnosticNameLiteral(object.name as string);refusal='NO_VALIDATED_LOCAL_TOOL_PROFILE';}catch{refusal='UNSUPPORTED_OBJECT_SERIALIZATION';}}
    }else refusal='COMMAND_OBJECT_CLASS_MISMATCH';
  }
  return {...diagnosticTcl,requestState:refusal==='NO_VALIDATED_LOCAL_TOOL_PROFILE'?'SOURCE_BOUND' as const:'REJECTED' as const,refusal,script:null,commandCompatibilityVerified:false as const};
}
