/** Optional installed-Tcl self-attack. Synthetic objects only; no EDA package
 * is loaded. This proves serialization/resolver behavior, not real targeting. */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LOCAL_PHASE4_REGISTRATION } from '../server/phase4Evidence';
import { sha256 } from '../server/phase4Target';
import { EXACT_NATIVE_RESOLVER, PHASE4_HASH_VERIFIER, PHASE4_OPENROAD, tclLiteral } from '../server/phase4Template';

const manifestBytes = readFileSync(join(LOCAL_PHASE4_REGISTRATION.directory, 'openroad-phase2.provenance.json'));
assert.equal(sha256(manifestBytes), LOCAL_PHASE4_REGISTRATION.manifestSha256);
const imageId: string = JSON.parse(manifestBytes.toString('utf8')).tool.imageId;
const executableSha256: string = JSON.parse(manifestBytes.toString('utf8')).tool.executableSha256;
assert.match(imageId, /^sha256:[a-f0-9]{64}$/);
const values = ['out[3]$', 'a;b', '[exec whoami]', '{a}', 'a"b', 'a\\b', 'a*b?', '-option', 'a b', 'line\nbreak', 'µ_数据'];
const script = [
  'if {[catch {',
  'proc demand {condition message} { if {!$condition} { error $message } }',
  'set checked 0',
  PHASE4_HASH_VERIFIER,
  `chipscope_hash ${tclLiteral(PHASE4_OPENROAD)} ${tclLiteral(executableSha256)}`,
  'incr checked',
  `demand [catch {chipscope_hash ${tclLiteral(PHASE4_OPENROAD)} ${tclLiteral('0'.repeat(64))}}] {Checksum mismatch accepted}`,
  'incr checked',
  ...values.flatMap(value => [
    `set value ${tclLiteral(value)}`,
    `demand [expr {[binary encode hex [encoding convertto utf-8 $value]] eq {${Buffer.from(value).toString('hex')}}}] {Literal roundtrip failed}`,
    'incr checked',
  ]),
  'demand [expr {[llength [info commands sta::object_type]] == 1}] {Installed native class command unavailable}',
  'rename get_ports chipscope_original_get_ports',
  'rename get_pins chipscope_original_get_pins',
  'rename get_cells chipscope_original_get_cells',
  'rename get_full_name chipscope_original_get_full_name',
  'rename sta::object_type sta::chipscope_original_object_type',
  'proc get_ports {args} { return $::ports }',
  'proc get_pins {args} { return $::pins }',
  'proc get_cells {args} { return $::instances }',
  'proc get_full_name {object} { return [dict get $::names $object] }',
  'proc sta::object_type {object} { return [dict get $::classes $object] }',
  EXACT_NATIVE_RESOLVER,
  `set exact_name ${tclLiteral('bus[3]$_literal;{x}"\\ value')}`,
  'set names [dict create p $exact_name p2 $exact_name i $exact_name n $exact_name near bus3]',
  'set classes [dict create p Port p2 Port i Instance n Pin near Port]',
  'set ports {p near}; set pins {n}; set instances {i}',
  'demand [expr {[chipscope_exact port $exact_name] eq {p}}] {Exact port failed}; incr checked',
  'demand [expr {[chipscope_exact pin $exact_name] eq {n}}] {Exact pin failed}; incr checked',
  'demand [expr {[chipscope_exact instance $exact_name] eq {i}}] {Exact instance failed}; incr checked',
  'demand [catch {chipscope_exact port absent}] {Zero native matches accepted}; incr checked',
  'set ports {p p2}',
  'demand [catch {chipscope_exact port $exact_name}] {Multiple native matches accepted}; incr checked',
  'set ports {near}',
  'demand [catch {chipscope_exact port $exact_name}] {Pattern near-match accepted}; incr checked',
  'set ports {p}; dict set classes p Pin',
  'demand [catch {chipscope_exact port $exact_name}] {Wrong native class accepted}; incr checked',
  'demand [catch {chipscope_exact clock $exact_name}] {Unsupported native kind accepted}; incr checked',
  'puts "PHASE_4A_TCL_SELF_ATTACK_VERIFIED:$checked"',
  '} failure]} { puts stderr $failure; exit 1 }',
  'exit 0', '',
].join('\n');
const result = spawnSync('docker', ['run','--rm','-i','--pull=never','--network','none','--read-only','--entrypoint',PHASE4_OPENROAD,imageId,'-no_init','-exit','/dev/stdin'],
  { input: script, encoding: 'utf8', shell: false, windowsHide: true, timeout: 15000, maxBuffer: 10000 });
if (result.error || result.status !== 0) throw new Error(result.error?.message || result.stderr || result.stdout);
assert.match(result.stdout, /^PHASE_4A_TCL_SELF_ATTACK_VERIFIED:21\s*$/m);
console.log(result.stdout.trim());
