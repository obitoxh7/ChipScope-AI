import { resolve } from 'node:path';
import type { VerifiedCapture } from './phase4Evidence';
import { canonical, exactKeys, immutable, sameContext, sha256, targetDigest, type Phase4Target } from './phase4Target';
import { tclLiteral } from './phase4Template';

export const RECONSTRUCTION_POLICY = 'ORIGINAL_CAPTURE_RECIPE_V1' as const;
export const RECONSTRUCTION_MAX_OUTPUT = 64000;
export const RECONSTRUCTION_TIMEOUT_MS = 600000;
export const RECONSTRUCTION_SOURCE_FILE = 'source-4_cts.odb';
export const LOCAL_RECONSTRUCTION_SOURCE = resolve(process.cwd(), '..', '..', 'OpenROAD-flow-scripts', 'flow', 'results', 'sky130hd', 'ibex', 'base', '4_cts.odb');
export const RECONSTRUCTION_STEPS = ['inputs_verified','liberty_loaded','source_loaded','sdc_loaded','rc_loaded','router_settings_accepted','pin_access_complete','global_route_complete','route_prerequisites_verified','parasitics_estimated','timing_report_generated'] as const;
const UNRESOLVED = Object.freeze(['ORIGINAL_ESTIMATED_SPEF_MISSING','ORIGINAL_SEGMENT_EXPORT_MISSING','ORIGINAL_RUNTIME_INVENTORY_AMBIGUOUS','ROUTE_AND_PARASITIC_EQUIVALENCE_UNPROVEN','ORIGINAL_PATH_IDENTITY_UNPROVEN']);
const ROUTER = Object.freeze({ adjustmentLayers: 'met1-met5', adjustment: 0.2, signalLayers: 'met1-met5', clockLayers: 'met3-met5', congestionIterations: 1, allowCongestion: true });
const RECIPE_LINES = [
  'read_liberty $liberty','read_db -hier $input_odb','read_sdc $input_sdc','source $rc',
  'set_global_routing_layer_adjustment met1-met5 0.2','set_routing_layers -signal met1-met5 -clock met3-met5','pin_access',
  'global_route -congestion_iterations 1 -allow_congestion -congestion_report_file $out/openroad-phase2-congestion.rpt',
  'estimate_parasitics -global_routing',
  'report_checks -path_delay max -group_path_count 100 -endpoint_path_count 1 -fields {slew cap input net fanout} -format full_clock_expanded -digits 4 -no_line_splits > $out/openroad-phase2-timing.rpt',
] as const;
const ORIGINAL_SOURCE_PATH = '/input/results/sky130hd/ibex/base/4_cts.odb';
export interface ReconstructionContract {
  policy: typeof RECONSTRUCTION_POLICY;
  version: 1;
  state: 'RECONSTRUCTION_REQUESTED';
  sourceCheckpoint: { file: typeof RECONSTRUCTION_SOURCE_FILE; originalPath: typeof ORIGINAL_SOURCE_PATH; stage: 'cts'; sha256: string };
  inputs: { liberty: string; sdc: string; rc: string };
  tool: { imageId: string; executableSha256: string };
  context: Phase4Target['context'];
  recipe: { id: string; scriptSha256: string; logSha256: string; threads: 1; noInit: true; noSettings: true };
  router: typeof ROUTER;
  parasiticMethod: 'global_routing';
  routePrerequisite: 'NATIVE_HAVE_ROUTES_AND_GUIDE_COVERAGE_AFTER_ORIGINAL_ROUTE';
  persistedState: { sourceCheckpoint: 'AVAILABLE'; originalEstimatedSpef: 'MISSING'; originalSegments: 'MISSING'; runtimeInventory: 'AMBIGUOUS' };
  unresolved: readonly string[];
}
export interface ReconstructionResult {
  policy: typeof RECONSTRUCTION_POLICY;
  version: 1;
  level: 'PARTIAL_STATE_RECONSTRUCTED' | 'RECONSTRUCTION_UNSUPPORTED';
  states: string[];
  recipeId: string;
  verifiedInputs: Array<{ file: string; sha256: string }>;
  executedSteps: string[];
  nativePrerequisites?: { haveRoutes: true; design: string; nets: number; netsWithGuides: number; guides: number; routingSettings: 'COMMANDS_ACCEPTED' };
  parasiticMethod: 'global_routing';
  timing?: { arrival: number; required: number; slack: number; unit: 'ns'; source: 'native-selected-report' };
  nativeReportSha256?: string;
  pathIdentity: 'ENDPOINT_TARGET_VERIFIED' | 'UNVERIFIED';
  evidenceRefs: string[];
  unresolved: readonly string[];
  reason?: string;
}
const recipeId = () => sha256(canonical({ policy: RECONSTRUCTION_POLICY, lines: RECIPE_LINES, router: ROUTER, threads: 1, noInit: true, noSettings: true }));
function expectedContract(target: Phase4Target, sourceSha256: string): ReconstructionContract {
  return { policy: RECONSTRUCTION_POLICY, version: 1, state: 'RECONSTRUCTION_REQUESTED',
    sourceCheckpoint: { file: RECONSTRUCTION_SOURCE_FILE, originalPath: ORIGINAL_SOURCE_PATH, stage: 'cts', sha256: sourceSha256 },
    inputs: { liberty: target.artifacts.liberty.sha256, sdc: target.artifacts.sdc.sha256, rc: target.artifacts.rc.sha256 },
    tool: { imageId: target.imageId, executableSha256: target.executableSha256 }, context: structuredClone(target.context),
    recipe: { id: recipeId(), scriptSha256: target.artifacts.script.sha256, logSha256: target.artifacts.log.sha256, threads: 1, noInit: true, noSettings: true },
    router: { ...ROUTER }, parasiticMethod: 'global_routing', routePrerequisite: 'NATIVE_HAVE_ROUTES_AND_GUIDE_COVERAGE_AFTER_ORIGINAL_ROUTE',
    persistedState: { sourceCheckpoint: 'AVAILABLE', originalEstimatedSpef: 'MISSING', originalSegments: 'MISSING', runtimeInventory: 'AMBIGUOUS' }, unresolved: [...UNRESOLVED] };
}
export function assertReconstruction(target: Phase4Target): void {
  const contract = target.reconstruction;
  if (!contract || target.identity || !/^[a-f0-9]{64}$/.test(contract.sourceCheckpoint?.sha256 || '')
    || canonical(contract) !== canonical(expectedContract(target, contract.sourceCheckpoint.sha256))) throw new Error('RECONSTRUCTION_UNSUPPORTED: altered or unsupported reconstruction contract.');
}
export function deriveReconstructionContract(target: Phase4Target, capture: VerifiedCapture): ReconstructionContract {
  if (!sameContext(target.context, capture.context) || target.packageManifestSha256 !== capture.manifestSha256) throw new Error('Reconstruction evidence context mismatch.');
  const text = (key: 'script'|'log'|'sdc'|'liberty'|'rc') => {
    const ref = target.artifacts[key], bytes = capture.bytes[ref.file];
    if (!bytes || sha256(bytes) !== ref.sha256) throw new Error(`Reconstruction ${key} checksum mismatch.`);
    return bytes.toString('utf8');
  };
  const script = text('script'), log = text('log');
  const lines = script.split(/\r?\n/);
  let previous = -1;
  for (const command of RECIPE_LINES) {
    const indexes = lines.map((line, i) => line === command ? i : -1).filter(i => i >= 0);
    if (indexes.length !== 1 || indexes[0] <= previous) throw new Error('Original recipe is missing, altered or out of order.');
    previous = indexes[0];
  }
  if (!lines.includes(`set input_odb ${ORIGINAL_SOURCE_PATH}`) || !lines.includes('set input_sdc /input/results/sky130hd/ibex/base/4_cts.sdc')
    || lines.filter(l => /^global_route\b/.test(l)).length !== 1 || lines.filter(l => /^estimate_parasitics\b/.test(l)).length !== 1) throw new Error('Unsupported original source or parasitic recipe.');
  const loggedHash = (label: string) => {
    const matches = [...log.matchAll(new RegExp(`^${label} ([a-f0-9]{64})\\r?$`, 'gm'))];
    if (matches.length !== 1) throw new Error(`Original ${label} is not uniquely bound.`);
    return matches[0][1];
  };
  for (const [key,label] of [['sdc','INPUT_SDC_SHA'],['liberty','LIBERTY_SHA'],['rc','RC_SHA']] as const) {
    text(key); if (loggedHash(label) !== target.artifacts[key].sha256) throw new Error(`Original ${key} differs from exported input.`);
  }
  if (loggedHash('EXECUTABLE_SHA') !== target.executableSha256 || !log.includes('Using 1 thread(s).')) throw new Error('Original tool/thread evidence differs.');
  const events = ['LOADED_CTS','ROUTE_BEGIN','ROUTE_RETURN','PARASITICS_ESTIMATED','TIMING_EXPORTED','PLACEMENT_AND_STATE_EXPORTED'];
  previous = -1;
  for (const event of events) {
    const matches = [...log.matchAll(new RegExp(`^CAPTURE_EVENT [0-9]+ ${event}(?:[^\\r\\n]*)\\r?$`, 'gm'))];
    if (matches.length !== 1 || matches[0].index! <= previous) throw new Error('Original process event sequence is incomplete.');
    previous = matches[0].index!;
  }
  return immutable(expectedContract(target, loggedHash('INPUT_ODB_SHA')));
}
export function verifyReconstructionInputs(target: Phase4Target, capture: VerifiedCapture, source: Buffer): void {
  assertReconstruction(target);
  if (canonical(deriveReconstructionContract(target, capture)) !== canonical(target.reconstruction)) throw new Error('Reconstruction recipe differs from authoritative evidence.');
  if (sha256(source) !== target.reconstruction!.sourceCheckpoint.sha256) throw new Error('Original 4_cts.odb checksum mismatch.');
}

/** Extend the existing serializer, object resolver and hash guards. Only the
 * recorded source and original preparation/report recipe are substituted. */
export function extendReconstructionScript(target: Phase4Target, base: string): string {
  assertReconstruction(target);
  const digest = targetDigest(target), step = (name: string) => `puts {CHIPSCOPE_RECONSTRUCTION_STEP:${digest}:${name}}`;
  const source = `/work/${RECONSTRUCTION_SOURCE_FILE}`;
  let script = base.replace(/^#.*\n/, '# Phase 4C: original recipe replay; exact state and original path identity remain unproven.\n');
  const liberty = `read_liberty ${tclLiteral('/work/' + target.artifacts.liberty.file)}`;
  script = script.replace(liberty, `chipscope_hash ${tclLiteral(source)} ${tclLiteral(target.reconstruction!.sourceCheckpoint.sha256)}\n${step('inputs_verified')}\n${liberty}\n${step('liberty_loaded')}`);
  const db = `read_db -hier ${tclLiteral('/work/' + target.artifacts.snapshot.file)}`;
  script = script.replace(db, `read_db -hier ${tclLiteral(source)}\nset reconstruction_block [[[ord::get_db] getChip] getBlock]\nif {[$reconstruction_block getName] ne ${tclLiteral(target.context.design)}} { error {Reconstruction design mismatch} }\n${step('source_loaded')}`);
  const sdc = `read_sdc ${tclLiteral('/work/' + target.artifacts.sdc.file)}`;
  script = script.replace(sdc, `${sdc}\n${step('sdc_loaded')}`);
  const rc = `source ${tclLiteral('/work/' + target.artifacts.rc.file)}`;
  script = script.replace(rc, [rc,'report_units',step('rc_loaded'),RECIPE_LINES[4],RECIPE_LINES[5],step('router_settings_accepted'),'pin_access',step('pin_access_complete'),
    'global_route -congestion_iterations 1 -allow_congestion -congestion_report_file /capture/openroad-phase2-congestion.rpt',step('global_route_complete'),
    'if {![llength [info commands grt::have_routes]] || ![grt::have_routes]} { error {RECONSTRUCTION_UNSUPPORTED: native global routes unavailable} }',
    'set reconstruction_nets [llength [$reconstruction_block getNets]]; set reconstruction_guides 0; set reconstruction_routed 0',
    'foreach net [$reconstruction_block getNets] { set guides [$net getGuides]; incr reconstruction_guides [llength $guides]; if {[llength $guides] > 0} { incr reconstruction_routed } }',
    'if {$reconstruction_routed == 0 || $reconstruction_guides == 0} { error {RECONSTRUCTION_UNSUPPORTED: native guide coverage unavailable} }',
    `puts "CHIPSCOPE_RECONSTRUCTION_ROUTES:${digest}:1:$reconstruction_nets:$reconstruction_routed:$reconstruction_guides:[binary encode hex [encoding convertto utf-8 [$reconstruction_block getName]]]"`,
    step('route_prerequisites_verified'),'estimate_parasitics -global_routing',step('parasitics_estimated')].join('\n'));
  const reportCommand = script.split('\n').find(line => line.startsWith('report_checks '))!;
  script = script.replace(reportCommand, [
    RECIPE_LINES[9].replace('$out/', '/capture/'),step('timing_report_generated'),
    `puts "CHIPSCOPE_RECONSTRUCTION_REPORT_SHA:${digest}:[lindex [exec sha256sum /capture/openroad-phase2-timing.rpt 2>@1] 0]"`,
    'set reconstruction_file [open /capture/openroad-phase2-timing.rpt r]; set reconstruction_text [read $reconstruction_file]; close $reconstruction_file',
    'set reconstruction_blocks {}; set reconstruction_current {}',
    'foreach line [split $reconstruction_text "\\n"] { if {[string first {Startpoint: } $line] == 0 && $reconstruction_current ne {}} { lappend reconstruction_blocks $reconstruction_current; set reconstruction_current {} }; append reconstruction_current $line "\\n" }',
    'if {$reconstruction_current ne {}} { lappend reconstruction_blocks $reconstruction_current }',
    'set reconstruction_selected {}',
    'foreach block $reconstruction_blocks {',
    ' set reconstruction_from 0; set reconstruction_to 0; set reconstruction_group 0; set reconstruction_max 0',
    ' foreach line [split $block "\\n"] {',
    '  if {[string first [format {Startpoint: %s (} $from_name] $line] == 0} { set reconstruction_from 1 }',
    '  if {[string first [format {Endpoint: %s (} $to_name] $line] == 0} { set reconstruction_to 1 }',
    '  if {$line eq [format {Path Group: %s} [lindex $path_groups 0]]} { set reconstruction_group 1 }',
    '  if {$line eq {Path Type: max}} { set reconstruction_max 1 }',
    ' }',
    ' if {$reconstruction_from && $reconstruction_to && $reconstruction_group && $reconstruction_max} { lappend reconstruction_selected $block }',
    '}',
    'if {[llength $reconstruction_selected] != 1} { error {RECONSTRUCTION_UNSUPPORTED: selected native evidence path absent or ambiguous} }',
    'puts [lindex $reconstruction_selected 0]',
  ].join('\n'));
  return script.replace('} failure]} { puts stderr $failure; exit 1 }',
    `chipscope_hash ${tclLiteral(source)} ${tclLiteral(target.reconstruction!.sourceCheckpoint.sha256)}\n} failure]} { puts stderr $failure; exit 1 }`);
}

function observations(stdout: string, target: Phase4Target, complete: boolean) {
  assertReconstruction(target);
  const digest = targetDigest(target), lines = stdout.split(/\r?\n/), prefix = `CHIPSCOPE_RECONSTRUCTION_`;
  const markers = lines.filter(line => line.trimStart().startsWith(prefix));
  const executedSteps: string[] = [];
  let nativePrerequisites: ReconstructionResult['nativePrerequisites'], nativeReportSha256: string | undefined;
  for (const marker of markers) {
    const stepPrefix = `CHIPSCOPE_RECONSTRUCTION_STEP:${digest}:`;
    if (marker.startsWith(stepPrefix)) {
      const step = marker.slice(stepPrefix.length);
      if (step !== RECONSTRUCTION_STEPS[executedSteps.length]) throw new Error('Altered, duplicate or unordered reconstruction step proof.');
      if (step === 'route_prerequisites_verified' && !nativePrerequisites) throw new Error('Missing native route observations.');
      executedSteps.push(step); continue;
    }
    const route = marker.match(new RegExp(`^CHIPSCOPE_RECONSTRUCTION_ROUTES:${digest}:1:([0-9]+):([0-9]+):([0-9]+):([a-f0-9]+)$`));
    if (route && executedSteps.length === 8 && !nativePrerequisites) {
      const [nets,netsWithGuides,guides] = route.slice(1,4).map(Number), design = Buffer.from(route[4], 'hex').toString('utf8');
      if (![nets,netsWithGuides,guides].every(n => Number.isSafeInteger(n) && n > 0) || netsWithGuides > nets || guides < netsWithGuides || design !== target.context.design) throw new Error('Invalid native route coverage/design.');
      nativePrerequisites = { haveRoutes: true, nets, netsWithGuides, guides, design, routingSettings: 'COMMANDS_ACCEPTED' }; continue;
    }
    const report = marker.match(new RegExp(`^CHIPSCOPE_RECONSTRUCTION_REPORT_SHA:${digest}:([a-f0-9]{64})$`));
    if (report && executedSteps.length === RECONSTRUCTION_STEPS.length && !nativeReportSha256) { nativeReportSha256 = report[1]; continue; }
    throw new Error('Malformed or conflicting reconstruction proof.');
  }
  if (complete && (executedSteps.length !== RECONSTRUCTION_STEPS.length || !nativeReportSha256 || !nativePrerequisites)) throw new Error('Incomplete reconstruction native proof.');
  return { executedSteps, nativePrerequisites, nativeReportSha256 };
}
export function reconstructionResult(stdout: string, stderr: string, target: Phase4Target): ReconstructionResult {
  if (stderr.includes('CHIPSCOPE_RECONSTRUCTION_')) throw new Error('Reconstruction proof on stderr is refused.');
  const observed = observations(stdout, target, true), digest = targetDigest(target);
  if ([...stdout.matchAll(/^\s*time 1ns\s*$/gm)].length !== 1) throw new Error('Native nanosecond unit observation missing or ambiguous.');
  const report = stdout.replaceAll('\r\n','\n').split(`CHIPSCOPE_PHASE4_REPORT_BEGIN:${digest}\n`)[1]?.split(`CHIPSCOPE_PHASE4_REPORT_END:${digest}`)[0];
  if (!report) throw new Error('Selected native reconstruction report missing.');
  const oneValue = (label: string) => {
    const pattern = new RegExp(`^\\s*([-+]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:e[-+]?\\d+)?)\\s+${label}\\s*$`, 'gmi');
    const values = [...report.matchAll(pattern)].map(m => Number(m[1]));
    if (!values.length || values.some(v => !Number.isFinite(v))) throw new Error('Missing finite native timing value.');
    if (label.startsWith('slack') ? values.length !== 1 : values.length !== 2
      || (label === 'data arrival time' ? values[1] !== -values[0] : values[1] !== values[0])) throw new Error('Ambiguous or contradictory native timing values.');
    return values[0];
  };
  const c = target.reconstruction!;
  return { policy: RECONSTRUCTION_POLICY, version: 1, level: 'PARTIAL_STATE_RECONSTRUCTED',
    states: ['RECONSTRUCTION_REQUESTED','RECONSTRUCTION_PREREQUISITES_VERIFIED','PARTIAL_STATE_RECONSTRUCTED'],
    recipeId: c.recipe.id, verifiedInputs: [c.sourceCheckpoint,...(['liberty','sdc','rc'] as const).map(k => target.artifacts[k])].map(({file,sha256}) => ({file,sha256})),
    ...observed, parasiticMethod: 'global_routing', timing: { arrival: oneValue('data arrival time'), required: oneValue('data required time'), slack: oneValue('slack \\((?:MET|VIOLATED)\\)'), unit: 'ns', source: 'native-selected-report' },
    pathIdentity: 'ENDPOINT_TARGET_VERIFIED', evidenceRefs: [...target.evidenceRefs,`sha256:${c.sourceCheckpoint.sha256}`,`sha256:${c.recipe.scriptSha256}`,`sha256:${c.recipe.logSha256}`].sort(), unresolved: [...UNRESOLVED] };
}
export function reconstructionFailure(target: Phase4Target, stdout: string, stderr: string, reason: string): ReconstructionResult {
  let observed: ReturnType<typeof observations> = { executedSteps: [], nativePrerequisites: undefined, nativeReportSha256: undefined };
  try { if (!stderr.includes('CHIPSCOPE_RECONSTRUCTION_')) observed = observations(stdout, target, false); } catch { /* No partial proof claim from malformed output. */ }
  return { policy: RECONSTRUCTION_POLICY, version: 1, level: 'RECONSTRUCTION_UNSUPPORTED', states: ['RECONSTRUCTION_REQUESTED','RECONSTRUCTION_UNSUPPORTED'],
    recipeId: target.reconstruction!.recipe.id, verifiedInputs: [], ...observed, parasiticMethod: 'global_routing', pathIdentity: 'UNVERIFIED', evidenceRefs: [...target.evidenceRefs], unresolved: [...UNRESOLVED], reason };
}
