import assert from 'node:assert/strict';
import test from 'node:test';
import { diagnosticNameLiteral, validatedDiagnosticProfiles, validateDiagnosticExport } from '../src/lib/diagnosticTcl';
import { tclLiteral } from '../server/phase4Template';
const selection={captureId:'capture',manifestSha256:'a'.repeat(64),reportId:'report',timingPathId:'path'};
for(const name of ['$name[0]/A','a; exec malicious','a{b}\\c','line\nname','a*b?[]','网/κ[3]','a\r\nb','😀/$x'])test(`literal-safe serialization preserves exact bytes: ${JSON.stringify(name)}`,()=>{
  const literal=diagnosticNameLiteral(name);assert.equal(literal,tclLiteral(name));const hex=literal.match(/\{([a-f0-9]+)\}/)![1];assert.equal(Buffer.from(hex,'hex').toString('utf8'),name);assert.ok(!literal.includes(name));
});
test('empty, NUL, oversized and invalid Unicode names are refused without replacement identities',()=>{for(const value of ['',String.fromCharCode(0),'x'.repeat(4097),'\ud800','\udc00'])assert.throws(()=>diagnosticNameLiteral(value));});
for(const [command,kind]of [['report_checks','path'],['report_instance','instance'],['report_net','net']] as const)test(`${command}: exact source binding still cannot bypass the empty verified-profile registry`,()=>{
  const target={kind,name:'exact$[0]'},context={selection,objects:[target]},result=validateDiagnosticExport({...selection,command,target},context);
  assert.equal(result.requestState,'SOURCE_BOUND');assert.equal(result.refusal,'NO_VALIDATED_LOCAL_TOOL_PROFILE');assert.equal(result.enabled,false);assert.equal(result.state,'BLOCKED_COMPATIBILITY_VALIDATION');assert.equal(result.script,null);assert.equal(result.commandCompatibilityVerified,false);
});
test('wrong capture, injected Tcl/options/profile claims, wildcard substitutions and report_net instance targeting are refused',()=>{
  const context={selection,objects:[{kind:'instance' as const,name:'u[0]'}]},request={...selection,command:'report_instance',target:context.objects[0]};
  for(const bad of [{...request,captureId:'other'},{...request,tcl:'exec bad'},{...request,flags:['-hier']},{...request,profile:{validated:true}},{...request,target:{kind:'instance',name:'u*'}},{...request,command:'report_net'},{...request,command:'exec'},{...request,target:{...request.target,glob:true}}]){const result=validateDiagnosticExport(bad,context);assert.equal(result.requestState,'REJECTED');assert.equal(result.script,null);assert.equal(result.enabled,false);}
  assert.deepEqual(validatedDiagnosticProfiles,[]);assert.ok(Object.isFrozen(validatedDiagnosticProfiles));
});
