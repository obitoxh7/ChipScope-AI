import type { ParsedReport } from '../../types';
import { EVIDENCE_SCHEMA_VERSION, METRIC_POLICY_VERSION, METRIC_DEFINITIONS, normalizeEngineeringQuantity, validateCanonicalMetric } from '../evidenceContract';
import { canonicalIngestionContextBinding, canonicalIngestionContextIdentity } from '../ingestionIdentity';
import { createRun } from './evidence';
import { type EngineeringMemory, type EngineeringRun, type WorkflowAction, MAX_RUNS, MAX_STORE_BYTES, MEMORY_KEY, emptyMemory } from './model';
import { validReceipt, validateOutcome } from './workflow';

export interface MemoryStorage { getItem(key: string): string | null; setItem(key: string, value: string): void; removeItem(key: string): void }
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const string = (value: unknown, max = 1000): value is string => typeof value === 'string' && value.length <= max;
const nonBlank = (value: unknown, max = 1000): value is string => string(value, max) && value.trim().length > 0;
const require: (condition: unknown, message?: string) => asserts condition = (condition, message = 'required condition failed') => { if (!condition) throw new Error(`Invalid evidence memory: ${message}`); };
const onlyKeys = (value: unknown, allowed: readonly string[], label: string): void => {
  require(object(value), `${label} must be an object`);
  require(Object.keys(value).every(key => allowed.includes(key)), `unexpected ${label} property`);
};
const validatedSlack = (value: unknown, label: string, canonical = false): { value: number; unit: string | null } => {
  require(object(value), `invalid ${label}`);
  onlyKeys(value, ['value', 'unit'], label);
  const numericValue = value.value;
  const unit = value.unit;
  if (typeof numericValue !== 'number' || !Number.isFinite(numericValue) || (unit !== null && typeof unit !== 'string') || (canonical && unit !== 'ns')) {
    throw new Error(`Invalid evidence memory: invalid ${label}`);
  }
  if (unit === null) return { value: numericValue, unit: null };
  if (typeof unit !== 'string') throw new Error(`Invalid evidence memory: invalid ${label}`);
  return { value: numericValue, unit };
};
const TYPES = new Set(['timing', 'setup', 'hold', 'congestion', 'drc', 'ir', 'power', 'cts', 'qor', 'clock', 'noise', 'crosstalk', 'area', 'utilization', 'constraint', 'lvs', 'antenna', 'routing', 'log', 'unknown']);
const METRIC_KEYS = ['wns','tns','whs','ths','congestion','ir_drop','drc_count','violating_paths','setup_violations','hold_violations','placement_density','congestion_percent','health_score','max_fanout','utilization','core_area','cell_area','leakage_power','dynamic_power','total_power','clock_skew','clock_latency','drc_categories','routing_overflow','cts_statistics','qor_metrics','cell_count','buffer_count','macro_count','worst_slack','transition_violations','cap_violations','timing_paths','timing_clusters','hotspots','coordinates','confidence','confidence_score','confidence_explanations','parser_logs','metric_sources','metric_resolutions'];

function validateReport(value: unknown): ParsedReport {
  require(object(value), 'report must be an object');
  // The fields are validated individually below before this parsed transport
  // object crosses into the typed application model.
  const report = value as unknown as ParsedReport;
  onlyKeys(report, ['id', 'fileName', 'type', 'content', 'designName', 'corner', 'mode', 'runId', 'stage', 'timestamp', 'tool', 'toolVersion', 'scenario', 'parserVersion', 'evidenceSchemaVersion', 'metricPolicyVersion', 'ingestionIdentity', 'uploadProvenance', 'status', 'warnings', 'metricIssues', 'observations', 'metrics'], 'report');
  require(string(report.id) && !!report.id && string(report.fileName) && !!report.fileName && TYPES.has(report.type), 'invalid report identity or domain');
  require(object(report.metrics), 'invalid report metrics'); onlyKeys(report.metrics, METRIC_KEYS, 'metrics');
  for (const field of ['designName', 'corner', 'mode', 'runId', 'stage', 'scenario', 'tool', 'toolVersion', 'timestamp', 'parserVersion'] as const) require(report[field] === undefined || string(report[field]), `invalid ${field}`);
  require(report.evidenceSchemaVersion === undefined || report.evidenceSchemaVersion === EVIDENCE_SCHEMA_VERSION, 'unsupported report evidence schema');
  require(report.metricPolicyVersion === undefined || report.metricPolicyVersion === METRIC_POLICY_VERSION, 'unsupported metric policy');
  require(report.uploadProvenance === undefined || Array.isArray(report.uploadProvenance) && report.uploadProvenance.length <= 1000 && report.uploadProvenance.every(item => object(item) && Object.keys(item).every(key => ['fileName','receivedAt'].includes(key)) && string(item.fileName, 255) && !!item.fileName && string(item.receivedAt, 100) && Number.isFinite(Date.parse(item.receivedAt))), 'invalid upload provenance');
  if (report.ingestionIdentity !== undefined) {
    const identity = report.ingestionIdentity;
    require(object(identity) && identity.schemaVersion === 1 && string(identity.artifactChecksum, 128) && /^[a-f0-9]{64}$/.test(identity.artifactChecksum)
      && string(identity.engineeringIdentity, 128) && /^[a-f0-9]{64}$/.test(identity.engineeringIdentity) && string(identity.eventId, 128) && string(identity.contextIdentity, 4096)
      && (identity.ownerId === undefined || string(identity.ownerId, 256)) && object(identity.context), 'invalid ingestion identity');
    require(Object.keys(identity).every(key => ['schemaVersion', 'artifactChecksum', 'engineeringIdentity', 'ownerId', 'context', 'contextIdentity', 'contextBinding', 'eventId'].includes(key)), 'unexpected ingestion identity property');
    require(identity.eventId === `ingest-${identity.engineeringIdentity.slice(0, 24)}`, 'inconsistent ingestion event identity');
    require(identity.contextIdentity === canonicalIngestionContextIdentity(identity.ownerId, identity.context), 'inconsistent ingestion context identity');
    // Legacy v1 envelopes had no binding. They remain readable only after
    // identity is quarantined below; a supplied binding must bind both values.
    require(identity.contextBinding === undefined || identity.contextBinding === identity.contextIdentity || identity.contextBinding === canonicalIngestionContextBinding(identity.contextIdentity, identity.engineeringIdentity), 'stale or unverifiable ingestion context binding');
    require(report.id === `report-${identity.engineeringIdentity.slice(0, 24)}`, 'inconsistent report identity');
    onlyKeys(identity.context, ['projectId', 'workspaceId', 'design', 'runId', 'stage', 'corner', 'mode', 'scenario'], 'ingestion context');
    for (const [key, item] of Object.entries(identity.context)) require(['projectId', 'workspaceId', 'design', 'runId', 'stage', 'corner', 'mode', 'scenario'].includes(key) && nonBlank(item, 200), 'invalid ingestion context');
    for (const [header, key] of [['designName', 'design'], ['runId', 'runId'], ['stage', 'stage'], ['corner', 'corner'], ['mode', 'mode'], ['scenario', 'scenario']] as const) require(!report[header] || !identity.context[key] || report[header] === identity.context[key], `ingestion context conflicts with ${header}`);
  }
  require(report.status === undefined || ['parsed', 'partial', 'unsupported', 'rejected'].includes(report.status), 'invalid parser status');
  require(report.warnings === undefined || Array.isArray(report.warnings) && report.warnings.every(item => string(item, 10000)), 'invalid warnings');
  require(report.metricIssues === undefined || Array.isArray(report.metricIssues) && report.metricIssues.every(issue => object(issue) && string(issue.metric) && Number.isSafeInteger(issue.line) && issue.line > 0 && string(issue.text, 10000) && string(issue.reason, 10000) && ['unsupported', 'rejected'].includes(issue.state as string)), 'invalid metric issues');
  for (const [key, metric] of Object.entries(report.metrics)) {
    if (['timing_paths', 'critical_paths', 'coordinates', 'timing_clusters', 'parser_logs', 'confidence_explanations', 'metric_sources', 'cts_statistics', 'qor_metrics', 'drc_categories'].includes(key)) continue;
    require(typeof metric === 'number' && Number.isFinite(metric) || string(metric), `invalid metric ${key}`);
  }
  require(report.metrics.confidence === undefined || ['MINIMAL', 'LOW', 'MEDIUM', 'HIGH'].includes(String(report.metrics.confidence)), 'invalid report confidence');
  require(report.metrics.confidence_score === undefined || typeof report.metrics.confidence_score === 'number' && Number.isFinite(report.metrics.confidence_score) && report.metrics.confidence_score >= 0 && report.metrics.confidence_score <= 100, 'invalid report confidence score');
  for (const [pathKey, paths] of [['timing_paths', report.metrics.timing_paths], ['critical_paths', (report.metrics as Record<string, unknown>).critical_paths]] as const) {
    if (paths !== undefined) {
      require(Array.isArray(paths) && paths.length <= 10000, `invalid ${pathKey}`);
      for (const path of paths as unknown[]) {
      require(object(path) && string(path.endpoint) && string(path.group) && (string(path.slack) || typeof path.slack === 'number' && Number.isFinite(path.slack)), 'invalid timing path');
      const timingPath = path;
      onlyKeys(timingPath, ['id','slack','endpoint','startpoint','depth','group','clockDomain','pathType','launchClock','captureClock','arrivalTime','requiredTime','clockLatency','clockUncertainty','dataPathDelay','clockSkew','derate','totalDelay','reportSource','action','status','fanout','cellDelay','netDelay','transition','capacitance','criticality','relatedPaths','clusterId','violatingHotspots','pathElements','provenance'], 'timing path');
      for (const key of ['startpoint', 'launchClock', 'captureClock', 'clockDomain', 'pathType'] as const) require(timingPath[key] === undefined || string(timingPath[key]), `invalid path ${key}`);
      if (timingPath.provenance !== undefined) {
        require(object(timingPath.provenance), 'invalid timing path provenance');
        const provenance = timingPath.provenance;
        onlyKeys(provenance, ['parserVersion','sourceLineStart','sourceLineEnd','slackSourceLine','excerpt','timingScope','timeUnitContext','originalSlack','canonicalSlack'], 'timing path provenance');
        require(string(provenance.parserVersion) && Number.isSafeInteger(provenance.sourceLineStart) && (provenance.sourceLineStart as number) > 0
          && Number.isSafeInteger(provenance.sourceLineEnd) && (provenance.sourceLineEnd as number) >= (provenance.sourceLineStart as number)
          && (provenance.slackSourceLine === null || Number.isSafeInteger(provenance.slackSourceLine))
          && string(provenance.excerpt, 1000) && ['setup', 'hold', 'unknown'].includes(provenance.timingScope as string)
          && (provenance.timeUnitContext === null || ['ps', 'ns', 'us'].includes(provenance.timeUnitContext as string)), 'invalid timing path provenance');
        const originalSlack = provenance.originalSlack === undefined ? undefined : validatedSlack(provenance.originalSlack, 'original path slack');
        const canonicalSlack = provenance.canonicalSlack === undefined ? undefined : validatedSlack(provenance.canonicalSlack, 'canonical path slack', true);
        if (provenance.slackSourceLine !== null) require((provenance.slackSourceLine as number) >= (provenance.sourceLineStart as number) && (provenance.slackSourceLine as number) <= (provenance.sourceLineEnd as number), 'timing slack source outside path range');
        if (canonicalSlack && originalSlack) {
          const normalized = normalizeEngineeringQuantity(`${originalSlack.value}${originalSlack.unit || ''}`, 'ns', provenance.timeUnitContext as string || 'ns');
          require(!!normalized && normalized.value === canonicalSlack.value, 'timing slack provenance contradiction');
        }
        if (canonicalSlack && timingPath.slack !== 'N/A') {
          const displayed = normalizeEngineeringQuantity(timingPath.slack, 'ns', 'ns');
          require(!!displayed && displayed.value === canonicalSlack.value, 'displayed timing slack contradicts canonical evidence');
        }
      }
      if (timingPath.pathElements !== undefined) {
        require(Array.isArray(timingPath.pathElements) && timingPath.pathElements.length <= 10000, 'invalid path elements');
        for (const element of timingPath.pathElements as unknown[]) require(object(element) && string(element.pin) && string(element.type) && Number.isFinite(element.incr) && Number.isFinite(element.path), 'invalid path element');
      }
    }
    }
  }
  if (report.metrics.coordinates !== undefined) {
    require(Array.isArray(report.metrics.coordinates) && report.metrics.coordinates.length <= 10000, 'invalid regions');
    for (const region of report.metrics.coordinates) {
      require(object(region) && string(region.type), 'invalid region');
      for (const key of ['source', 'layer', 'description'] as const) require(region[key] === undefined || string(region[key], 10000), `invalid region ${key}`);
      for (const [key, count] of [['bbox', 4], ['point', 2]] as const) require(region[key] === undefined || Array.isArray(region[key]) && region[key].length === count && region[key].every(Number.isFinite), `invalid region ${key}`);
    }
  }
  if (report.observations !== undefined) {
    require(Array.isArray(report.observations) && report.observations.length <= 10000, 'invalid observations');
    for (const observation of report.observations) {
      require(object(observation)); onlyKeys(observation, ['schemaVersion','metric','quantity','value','unit','original','state','kind','measurement','source'], 'observation');
      require(observation.schemaVersion === EVIDENCE_SCHEMA_VERSION && string(observation.metric) && Number.isFinite(observation.value) && string(observation.unit)
        && object(observation.original) && Number.isFinite(observation.original.value) && (observation.original.unit === null || string(observation.original.unit))
        && observation.state === 'observed' && ['OBSERVED_FACT', 'DERIVED_FACT'].includes(observation.kind), 'invalid observation');
      onlyKeys(observation.original, ['value','unit'], 'observation original');
      const definition = METRIC_DEFINITIONS[observation.metric as string];
      require(!!definition && observation.quantity === definition.quantity && validateCanonicalMetric(observation.metric as string, observation.value as number, observation.unit as string), 'invalid observation metric contract');
      const original = normalizeEngineeringQuantity(`${observation.original.value}${observation.original.unit || ''}`, definition.canonicalUnit, observation.original.unit || observation.measurement?.declaredUnit || definition.canonicalUnit);
      require(!!original && original.value === observation.value, 'observation original/canonical contradiction');
      require(object(observation.source)); onlyKeys(observation.source, ['fileName','line','text','domain','method','parserVersion'], 'observation source');
      require(nonBlank(observation.source.fileName) && Number.isSafeInteger(observation.source.line) && observation.source.line > 0
        && nonBlank(observation.source.text, 32768) && nonBlank(observation.source.method) && nonBlank(observation.source.parserVersion) && TYPES.has(observation.source.domain), 'invalid observation provenance');
      require(observation.source.domain === report.type, 'observation provenance domain contradicts report');
      if (observation.measurement !== undefined) {
        require(object(observation.measurement)); onlyKeys(observation.measurement, ['policyVersion','timingScope','statistic','countBasis','unitBasis','declaredUnit','quality','reasons'], 'measurement qualifiers');
        require(observation.measurement.policyVersion === METRIC_POLICY_VERSION
          && ['setup', 'hold', 'shared', 'not_applicable', 'unknown'].includes(observation.measurement.timingScope as string)
          && ['reported', 'minimum', 'maximum', 'negative_total', 'total', 'average', 'limit'].includes(observation.measurement.statistic as string)
          && ['explicit', 'declared', 'documented_convention', 'missing'].includes(observation.measurement.unitBasis as string)
          && (observation.measurement.declaredUnit === null || string(observation.measurement.declaredUnit))
          && ['complete', 'partial'].includes(observation.measurement.quality as string)
          && Array.isArray(observation.measurement.reasons) && observation.measurement.reasons.every((reason: unknown) => string(reason, 10000)), 'invalid measurement qualifiers');
        require(observation.measurement.countBasis === undefined || ['paths','endpoints','pins','nets','markers','cells','macros','clock_buffers','loads','unspecified'].includes(observation.measurement.countBasis), 'invalid count population');
        require(observation.measurement.timingScope === definition.timingScope, 'observation timing scope contradicts metric contract');
        require(observation.measurement.statistic === definition.statistic || observation.metric === 'clock_latency' && observation.measurement.statistic === 'maximum', 'observation statistic contradicts metric contract');
      }
    }
  }
  const stored = structuredClone(report);
  // Pre-binding v1 imports are readable, but their editable identity envelope
  // is deliberately quarantined rather than promoted as verified identity.
  if (stored.ingestionIdentity && stored.ingestionIdentity.contextBinding === undefined) delete stored.ingestionIdentity;
  return { ...stored, content: '' };
}

/** Strict import boundary: size, schema, relationships, and deterministically recomputed outcomes. */
export function parseMemory(serialized: string, externalImport = false): EngineeringMemory {
  if (new TextEncoder().encode(serialized).length > MAX_STORE_BYTES) throw new Error('Evidence memory exceeds the 4 MiB limit.');
  const parsed = JSON.parse(serialized, (key, value) => {
    if (['__proto__', 'constructor', 'prototype'].includes(key)) throw new Error('Unsafe property in evidence memory.');
    return value;
  });
  require(object(parsed) && parsed.schemaVersion === 1, 'unsupported schema version');
  onlyKeys(parsed, ['schemaVersion','runs','actions','outcomes'], 'memory root');
  require(Array.isArray(parsed.runs) && parsed.runs.length <= MAX_RUNS && Array.isArray(parsed.actions) && parsed.actions.length <= 1000 && Array.isArray(parsed.outcomes) && parsed.outcomes.length <= 1000, 'invalid collection sizes');
  const runs: EngineeringRun[] = parsed.runs.map((run: unknown) => {
    require(object(run), 'invalid run'); onlyKeys(run, ['id','label','createdAt','context','contextOrigin','reports'], 'run');
    const item = run as unknown as EngineeringRun;
    require(string(item.id) && string(item.label) && string(item.createdAt) && object(item.context) && item.contextOrigin === 'user_asserted' && Array.isArray(item.reports), 'invalid run fields');
    onlyKeys(item.context, ['design','runId','stage','corner','mode','scenario','ownerId','projectId','workspaceId'], 'run context');
    for (const [key, value] of Object.entries(item.context)) require(['design','runId','stage','corner','mode','scenario','ownerId','projectId','workspaceId'].includes(key) && nonBlank(value, 200), 'invalid run context');
    return createRun(item.reports.map(validateReport), item.context, item.id, item.label, item.createdAt);
  });
  require(new Set(runs.map(run => run.id)).size === runs.length, 'duplicate run IDs');
  const actions: WorkflowAction[] = parsed.actions.map((action: WorkflowAction) => {
    require(object(action)); onlyKeys(action, ['id','runId','decisionId','title','state','evidenceIds','reason','receipt'], 'action');
    require(string(action.id) && string(action.runId) && string(action.decisionId) && string(action.title)
      && ['proposed', 'approved', 'blocked', 'executed', 'validated', 'failed'].includes(action.state)
      && Array.isArray(action.evidenceIds) && action.evidenceIds.every(id => string(id)) && runs.some(run => run.id === action.runId), 'invalid action');
    require(action.reason === undefined || string(action.reason, 10000), 'invalid action reason');
    if (action.receipt !== undefined) { require(object(action.receipt)); onlyKeys(action.receipt, ['adapter','executionId','finishedAt','exitCode','artifactRefs'], 'execution receipt'); }
    if (['executed', 'validated'].includes(action.state)) require(validReceipt(action.receipt) && action.receipt.exitCode === 0, 'successful execution needs receipt');
    if (externalImport && ['executed', 'validated'].includes(action.state)) return { ...action, state: 'blocked', receipt: undefined, reason: 'Imported execution claims require independent adapter verification; excluded from learning.' };
    return action;
  });
  require(new Set(actions.map(action => action.id)).size === actions.length, 'duplicate action IDs');
  const outcomes = externalImport ? [] : parsed.outcomes.map((outcome: unknown) => {
    require(object(outcome), 'invalid outcome'); onlyKeys(outcome, ['id','actionId','beforeRunId','afterRunId','validation','deltas','causation'], 'outcome');
    const item = outcome as unknown as EngineeringMemory['outcomes'][number];
    const action = actions.find(action => action.id === item.actionId);
    const before = runs.find(run => run.id === item.beforeRunId);
    const after = runs.find(run => run.id === item.afterRunId);
    require(action?.state === 'validated' && before && after && item.validation === 'observed_delta_after_execution' && item.causation === 'unverified', 'invalid outcome references');
    const verified = validateOutcome({ ...action!, state: 'executed' }, before!, after!).outcome;
    require(item.id === verified.id, 'invalid outcome ID');
    return verified;
  });
  require(new Set(outcomes.map(item => item.id)).size === outcomes.length, 'duplicate outcome IDs');
  return { schemaVersion: 1, runs, actions, outcomes };
}

export const exportMemory = (memory: EngineeringMemory): string => JSON.stringify(parseMemory(JSON.stringify(memory)), null, 2);
export function readMemory(storage: MemoryStorage): EngineeringMemory {
  const serialized = storage.getItem(MEMORY_KEY);
  return serialized === null ? emptyMemory() : parseMemory(serialized);
}
export function writeMemory(storage: MemoryStorage, memory: EngineeringMemory): void {
  // Fail visibly on browser quota/privacy failures; do not claim a successful save.
  storage.setItem(MEMORY_KEY, JSON.stringify(parseMemory(JSON.stringify(memory))));
}
export function addRun(memory: EngineeringMemory, run: EngineeringRun): EngineeringMemory {
  if (memory.runs.some(item => item.id === run.id)) throw new Error('Run IDs are immutable; save a new run instead.');
  if (memory.runs.length >= MAX_RUNS) throw new Error(`Local memory holds at most ${MAX_RUNS} runs. Export and remove an old run first.`);
  return parseMemory(JSON.stringify({ ...memory, runs: [...memory.runs, run] }));
}
export function removeRun(memory: EngineeringMemory, id: string): EngineeringMemory {
  const actions = memory.actions.filter(action => action.runId !== id);
  const actionIds = new Set(actions.map(action => action.id));
  return { ...memory, runs: memory.runs.filter(run => run.id !== id), actions,
    outcomes: memory.outcomes.filter(item => item.beforeRunId !== id && item.afterRunId !== id && actionIds.has(item.actionId)) };
}
