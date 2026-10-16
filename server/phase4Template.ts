import { assertTarget, nativeHeader, nativeKind, sha256, targetDigest, type NativeKind, type Phase4Target } from './phase4Target';
import { PathIdentityError, reportPathDiscriminators, verifyOriginalPath, type IdentityVerification } from './phase4PathIdentity';
import { extendReconstructionScript, RECONSTRUCTION_MAX_OUTPUT } from './phase4Reconstruction';

export const PHASE4_OPENROAD = '/OpenROAD-flow-scripts/tools/install/OpenROAD/bin/openroad';
export const PHASE4_MAX_OUTPUT = 10000;
export const PHASE4_TIMEOUT_MS = 120000;

/** The only interpolated alphabet in TCL source is hexadecimal. Decoding a
 * value does not evaluate it, even when it contains $, [], braces or backslash.
 * This handles literal spaces and EDA escapes without constructing TCL words. */
export const tclLiteral = (value: string): string => `[encoding convertfrom utf-8 [binary decode hex {${Buffer.from(value, 'utf8').toString('hex')}}]]`;

export const EXACT_NATIVE_RESOLVER = `
proc chipscope_exact {kind name} {
  switch -- $kind {
    port { set candidates [get_ports *]; set native_class Port }
    pin { set candidates [get_pins -hierarchical *]; set native_class Pin }
    instance { set candidates [get_cells -hierarchical *]; set native_class Instance }
    default { error {Unsupported native object kind} }
  }
  set matches {}
  foreach candidate $candidates {
    if {[get_full_name $candidate] eq $name} {
      if {[sta::object_type $candidate] ne $native_class} { error {Native object class mismatch} }
      lappend matches $candidate
    }
  }
  if {[llength $matches] != 1} { error {Target must resolve to exactly one literal native object} }
  return $matches
}
`;

// Tcl exec normally captures stderr in a temporary file. Explicit redirection
// keeps checksum verification compatible with a fully read-only container.
export const PHASE4_HASH_VERIFIER = `
proc chipscope_hash {path expected} {
  set actual [lindex [exec sha256sum $path 2>@1] 0]
  if {$actual ne $expected} { error {Execution input/tool checksum mismatch} }
}
`;

export function buildPhase4Script(target: Phase4Target): string {
  assertTarget(target);
  const digest = targetDigest(target);
  const file = (key: 'liberty' | 'snapshot' | 'sdc' | 'rc') => `/work/${target.artifacts[key].file}`;
  const checks = () => (['liberty','snapshot','sdc','rc'] as const).map(key =>
    `chipscope_hash ${tclLiteral(file(key))} ${tclLiteral(target.artifacts[key].sha256)}`);
  const script = [
    target.identity ? '# Phase 4B: original-path identity; timing/parasitic equivalence is NOT established.' : '# Phase 4A: reopened capture diagnostic; timing/parasitic equivalence is NOT established.',
    EXACT_NATIVE_RESOLVER,
    PHASE4_HASH_VERIFIER,
    'if {[catch {',
    `chipscope_hash ${tclLiteral(PHASE4_OPENROAD)} ${tclLiteral(target.executableSha256)}`,
    ...checks(),
    `read_liberty ${tclLiteral(file('liberty'))}`,
    `read_db -hier ${tclLiteral(file('snapshot'))}`,
    `read_sdc ${tclLiteral(file('sdc'))}`,
    `source ${tclLiteral(file('rc'))}`,
    `set from_name ${tclLiteral(target.startpoint)}`,
    `set to_name ${tclLiteral(target.endpoint)}`,
    `set from_objects [chipscope_exact ${target.startpointKind} $from_name]`,
    `set to_objects [chipscope_exact ${target.endpointKind} $to_name]`,
    `set path_groups [list ${tclLiteral(target.group)}]`,
    `puts "CHIPSCOPE_PHASE4_OBJECT:${digest}:startpoint:[sta::object_type [lindex $from_objects 0]]:[binary encode hex [encoding convertto utf-8 [get_full_name [lindex $from_objects 0]]]]"`,
    `puts "CHIPSCOPE_PHASE4_OBJECT:${digest}:endpoint:[sta::object_type [lindex $to_objects 0]]:[binary encode hex [encoding convertto utf-8 [get_full_name [lindex $to_objects 0]]]]"`,
    `puts {CHIPSCOPE_PHASE4_REPORT_BEGIN:${digest}}`,
    `report_checks -path_delay max -from $from_objects -to $to_objects -path_group $path_groups -sort_by_slack -group_path_count 1 -endpoint_path_count 1${target.identity ? ' -fields {input}' : ''} -format full -no_line_splits`,
    `puts {CHIPSCOPE_PHASE4_REPORT_END:${digest}}`,
    ...checks(),
    '} failure]} { puts stderr $failure; exit 1 }',
    'exit 0',
    '',
  ].join('\n');
  return target.reconstruction ? extendReconstructionScript(target, script) : script;
}

export interface NativeTargetIdentity {
  startpoint: string;
  startpointKind: NativeKind;
  endpoint: string;
  endpointKind: NativeKind;
  group: string;
  pathType: 'max';
}
export interface TargetedResultProof {
  targetDigest: string;
  commandSha256: string;
  stdoutSha256: string;
  nativeIdentity: NativeTargetIdentity;
  analysisState: 'reopened-capture-not-equivalent' | 'original-recipe-replayed-equivalence-unproven';
  identityVerification: IdentityVerification;
}
/** Channels remain separate. Warnings are allowed; error diagnostics and any
 * Phase-4 proof on stderr cannot contribute to a successful result. */
export function assertPhase4Channels(stdout: string, stderr: string, maximum = PHASE4_MAX_OUTPUT): void {
  const fatal = /^\s*(?:\[(?:ERROR|FATAL)\b|(?:error|fatal)(?:\s|:)|couldn't\b|invalid command name\b)/mi;
  if (typeof stdout !== 'string' || typeof stderr !== 'string' || stderr.length > maximum
    || /[\x00-\x08\x0e-\x1f\x7f]/.test(stderr) || stderr.includes('[OUTPUT_TRUNCATED]')
    || fatal.test(stdout) || fatal.test(stderr)) throw new Error('Native output contains an error or incomplete diagnostic channel.');
  if (stderr.includes('CHIPSCOPE_PHASE4_')) throw new Error('Phase-4 proof must appear exclusively on stdout; stderr proof is refused.');
}
export function verifyPhase4Output(stdout: string, target: Phase4Target, stderr = ''): TargetedResultProof {
  const maximum = target.reconstruction ? RECONSTRUCTION_MAX_OUTPUT : PHASE4_MAX_OUTPUT;
  assertPhase4Channels(stdout, stderr, maximum);
  assertTarget(target);
  if (!stdout || stdout.length > maximum || stdout.includes('[OUTPUT_TRUNCATED]')
    || /^\s*(?:\[ERROR\b|Error:)/mi.test(stdout)) throw new Error('Incomplete or failed native output.');
  const digest = targetDigest(target);
  const begin = `CHIPSCOPE_PHASE4_REPORT_BEGIN:${digest}`;
  const end = `CHIPSCOPE_PHASE4_REPORT_END:${digest}`;
  const lines = stdout.split(/\r?\n/);
  const objectLines = lines.filter(line => line.startsWith('CHIPSCOPE_PHASE4_OBJECT:'));
  const classes: Record<NativeKind, string> = { port: 'Port', pin: 'Pin', instance: 'Instance' };
  const expectedObjects = [
    `CHIPSCOPE_PHASE4_OBJECT:${digest}:startpoint:${classes[target.startpointKind]}:${Buffer.from(target.startpoint).toString('hex')}`,
    `CHIPSCOPE_PHASE4_OBJECT:${digest}:endpoint:${classes[target.endpointKind]}:${Buffer.from(target.endpoint).toString('hex')}`,
  ];
  const allMarkers = lines.filter(line => line.trimStart().startsWith('CHIPSCOPE_PHASE4_'));
  if (allMarkers.length !== 4 || allMarkers.some(line => ![...expectedObjects, begin, end].includes(line))) throw new Error('Malformed or conflicting native proof markers.');
  if (objectLines.length !== 2 || expectedObjects.some(line => objectLines.filter(item => item === line).length !== 1)) throw new Error('Missing or conflicting exact native object proof.');
  if (lines.filter(l => l === begin).length !== 1 || lines.filter(l => l === end).length !== 1) throw new Error('Missing unique target-bound report boundaries.');
  const first = lines.indexOf(begin), last = lines.indexOf(end);
  if (last <= first) throw new Error('Invalid native report boundary order.');
  if (expectedObjects.some(line => lines.indexOf(line) >= first)) throw new Error('Native object proof must precede the targeted report.');
  const report = lines.slice(first + 1, last).join('\n');
  // Reject any extra timing path outside the bounded diagnostic as well.
  const start = nativeHeader(stdout, 'Startpoint');
  const endpoint = nativeHeader(stdout, 'Endpoint');
  nativeHeader(report, 'Startpoint'); nativeHeader(report, 'Endpoint');
  const groups = [...report.matchAll(/^Path Group:[ \t]*(.+)$/gm)];
  const types = [...report.matchAll(/^Path Type:[ \t]*(.+)$/gm)];
  const slack = [...report.matchAll(/^\s*([-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?)\s+slack\s+\((?:MET|VIOLATED)\)\s*$/gmi)];
  if (start.name !== target.startpoint || endpoint.name !== target.endpoint || nativeKind(start.description) !== target.startpointKind || nativeKind(endpoint.description) !== target.endpointKind
    || groups.length !== 1 || groups[0][1].trim() !== target.group
    || types.length !== 1 || types[0][1].trim() !== 'max' || slack.length !== 1 || !Number.isFinite(Number(slack[0][1]))
    || /unconstrained/i.test(report)) throw new Error('Native output does not prove the approved setup target.');
  let identityVerification: IdentityVerification = { policyVersion: 1, level: 'ENDPOINT_TARGET_VERIFIED' };
  if (target.identity) {
    try { identityVerification = verifyOriginalPath(target.identity, reportPathDiscriminators(report, target)); }
    catch (error) { if (error instanceof PathIdentityError) error.endpointTargetVerified = true; throw error; }
  }
  return { targetDigest: digest, commandSha256: sha256(buildPhase4Script(target)), stdoutSha256: sha256(stdout),
    nativeIdentity: { startpoint: start.name, startpointKind: target.startpointKind, endpoint: endpoint.name, endpointKind: target.endpointKind, group: groups[0][1].trim(), pathType: 'max' },
    analysisState: target.reconstruction ? 'original-recipe-replayed-equivalence-unproven' : 'reopened-capture-not-equivalent', identityVerification };
}
