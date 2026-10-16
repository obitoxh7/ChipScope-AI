/** Installed native behavior only: no Tcl object mocks, no flow, no network. */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, relative, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { LOCAL_PHASE4_REGISTRATION, readVerifiedCapture } from '../server/phase4Evidence';
import { phase4DockerArgs, runPhase4Docker } from '../server/phase4Executor';
import { EXACT_NATIVE_RESOLVER, PHASE4_HASH_VERIFIER, PHASE4_OPENROAD, tclLiteral } from '../server/phase4Template';
import { sha256 } from '../server/phase4Target';

async function main() {
  const capture = readVerifiedCapture(LOCAL_PHASE4_REGISTRATION), manifest = capture.manifest;
  const directory = mkdtempSync(join(tmpdir(), 'chipscope-phase4b-native-'));
  const containerName = 'chipscope-phase4-' + randomUUID();
  let nativeStarted = false, nativeFinished = false;
  try {
    const checks = ['liberty','snapshot','sdc','rc'].map(key => {
      const ref = manifest.artifacts[key as 'liberty'];
      writeFileSync(join(directory, ref.file), capture.bytes[ref.file], { flag: 'wx', mode: 0o400 });
      return `chipscope_hash ${tclLiteral('/work/' + ref.file)} ${tclLiteral(ref.sha256)}`;
    });
    const categories = { hierarchy: '/', brackets: '[\\[\\]]', dollar: '\\$', spaces: ' ', backslashes: '\\\\', braces: '[{}]', semicolons: ';', quotes: '"', wildcards: '[*?]' };
    const script = [EXACT_NATIVE_RESOLVER, PHASE4_HASH_VERIFIER, 'if {[catch {',
      `chipscope_hash ${tclLiteral(PHASE4_OPENROAD)} ${tclLiteral(manifest.tool.executableSha256)}`, ...checks,
      `read_liberty ${tclLiteral('/work/' + manifest.artifacts.liberty.file)}`,
      `read_db -hier ${tclLiteral('/work/' + manifest.artifacts.snapshot.file)}`,
      `read_sdc ${tclLiteral('/work/' + manifest.artifacts.sdc.file)}`,
      `source ${tclLiteral('/work/' + manifest.artifacts.rc.file)}`,
      // Installed help was retained by the initial bounded inspection. Keep
      // this behavior probe focused so help text cannot truncate its proof.
      `set categories [list ${Object.entries(categories).map(([key, regex]) => `[list ${key} ${tclLiteral(regex)}]`).join(' ')}]`,
      'set checked 0; set seen [dict create]',
      'foreach kind {port pin instance} {',
      ' switch -- $kind { port {set objects [get_ports *]} pin {set objects [get_pins -hierarchical *]} instance {set objects [get_cells -hierarchical *]} }',
      ' if {[llength $objects] == 0} { error {Required real native class unavailable} }',
      ' foreach object $objects {',
      '  set name [get_full_name $object]',
      '  foreach category [concat [list [list class .*]] $categories] {',
      '   lassign $category label pattern',
      '   if {![dict exists $seen $kind $label] && [regexp -- $pattern $name]} {',
      '    set exact [lindex [chipscope_exact $kind $name] 0]',
      '    if {[get_full_name $exact] ne $name} { error {Real exact native name mismatch} }',
      '    dict set seen $kind $label 1; incr checked',
      '    puts "CHIPSCOPE_PHASE4B_LOOKUP:$kind:$label:[sta::object_type $exact]:[binary encode hex [encoding convertto utf-8 [get_full_name $exact]]]"',
      '   }', '  }', ' }',
      ' if {![catch {chipscope_exact $kind {__CHIPSCOPE_PHASE4B_ABSENT_[3]$*?;{}"}}]} { error {Literal absent metacharacter name unexpectedly resolved} }; incr checked',
      '}', ...checks,
      'puts "PHASE_4B_REAL_NATIVE_LOOKUP_VERIFIED:$checked"',
      '} failure]} { puts stderr $failure; exit 1 }', 'exit 0', '',
    ].join('\n');
    writeFileSync(join(directory, 'diagnostic.tcl'), script, { flag: 'wx', mode: 0o400 });
    nativeStarted = true;
    const result = await runPhase4Docker(phase4DockerArgs(manifest.tool.imageId, directory, containerName), 120000);
    nativeFinished = !result.timedOut && !result.error;
    mkdirSync('.verification', { recursive: true });
    const record = mkdtempSync(join('.verification','phase4b-native-'));
    writeFileSync(join(record,'native.json'), JSON.stringify({ imageId: manifest.tool.imageId, manifestSha256: capture.manifestSha256, scriptSha256: sha256(script), ...result }, null, 2) + '\n', { flag: 'wx' });
    console.log('Saved installed native inspection:', record);
    if (result.exitCode !== 0 || result.error || result.truncated || result.timedOut) throw new Error(result.stderr || result.stdout || result.error || 'Native probe failed.');
    assert.match(result.stdout, /^PHASE_4B_REAL_NATIVE_LOOKUP_VERIFIED:\d+$/m);
    console.log(result.stdout);
    const observed = new Set([...result.stdout.matchAll(/^CHIPSCOPE_PHASE4B_LOOKUP:[^:]+:([^:]+):/gm)].map(m => m[1]));
    console.log('Unproven native name categories:', Object.keys(categories).filter(key => !observed.has(key)));
  } finally {
    if (nativeStarted && !nativeFinished) await runPhase4Docker(['rm','-f',containerName], 10000);
    const rel = relative(resolve(tmpdir()), resolve(directory));
    assert.equal(rel, basename(directory)); assert.ok(rel.startsWith('chipscope-phase4b-native-'));
    rmSync(directory, { recursive: true, force: true });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
