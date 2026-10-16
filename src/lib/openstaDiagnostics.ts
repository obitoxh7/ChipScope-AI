import type { TimingPath } from '../types';
import { contextForAssertion, contextsComparable } from './contextPolicy';
import { normalizeEngineeringQuantity, normalizeMetricValue, NUMBER_TOKEN } from './evidenceContract';
import { entityId, type DiagnosticMeasurement, type DiagnosticMetric, type DiagnosticPathEvidence, type DiagnosticSource, type DiagnosticUnitSource, type RunContext } from './engineering/model';

const METHOD = 'opensta-fixed-path-diagnostics-v1';
const numeric = new RegExp(`^${NUMBER_TOKEN}$`);
const digest = (s: unknown): s is string => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s);
const stable = (v: unknown): string => JSON.stringify(v, (_key, value) => {
  // JSON normally aliases NaN/Infinity to null. Unknown slots must contain
  // actual null, so reject nonfinite values before consistency comparison.
  if (typeof value === 'number' && !Number.isFinite(value)) throw new Error('Nonfinite diagnostic value.');
  return value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.keys(value).sort().map(k => [k,value[k]])) : value;
});
const clean = (s: unknown): s is string => typeof s === 'string' && !!s.trim() && !/[\x00-\x1f\x7f]/.test(s);

/** Runtime report_units declarations, not a PDK/name or default-unit inference.
 * Only a single explicit scale-one declaration per quantity is supported. */
export function parseOpenstaDiagnosticUnits(text: string, fileName: string, artifactSha256: string): DiagnosticPathEvidence['unitSources'] {
  const result: DiagnosticPathEvidence['unitSources'] = {};
  for (const quantity of ['time','capacitance'] as const) {
    const matches = text.split(/\r?\n/).map((text,i)=>({text,line:i+1})).filter(r=>new RegExp(`^\\s*${quantity}\\s+`).test(r.text));
    if (matches.length !== 1 || !clean(fileName) || !digest(artifactSha256)) continue;
    const row = matches[0], match = row.text.match(new RegExp(`^\\s*${quantity}\\s+1(${quantity === 'time' ? 'ns|ps|us' : 'pF|fF|nF|uF|F'})\\s*$`,'i'));
    if (match) result[quantity] = {fileName,artifactSha256,line:row.line,text:row.text,quantity,unit:match[1]};
  }
  return result;
}

export interface OpenstaDiagnosticInput {
  /** Trusted adapter supplies checksum-verified bytes and the existing parsed path. */
  text: string; fileName: string; artifactSha256: string; reportId: string;
  path: TimingPath; context: RunContext; units: DiagnosticPathEvidence['unitSources'];
  freshness: DiagnosticPathEvidence['freshness'];
}
const columns = ['fanout','capacitance','slew','incremental','cumulative'] as const;
const pinMetrics: DiagnosticMetric[] = ['pin_fanout','pin_capacitance','pin_slew','pin_step_delay','pin_cumulative_time'];

/** Bounded parser for the captured full_clock_expanded fixed-width format.
 * Delay means reported pin-step delay; no cell/net arc classification is made. */
export function parseOpenstaPathDiagnostics(input: OpenstaDiagnosticInput): DiagnosticPathEvidence {
  const {path,context,units} = input, p = path.provenance;
  const start = p?.sourceLineStart || 0, end = p?.sourceLineEnd || 0;
  const lines = input.text.split(/\r?\n/).slice(start-1,end);
  const scope = path.pathType === 'Hold' ? 'hold' : 'setup';
  const out: DiagnosticPathEvidence = {schemaVersion:1,policy:'PATH_DIAGNOSTICS_V1',method:METHOD,context:structuredClone(context),freshness:input.freshness,
    path:{reportId:input.reportId,pathId:path.id || '',startpoint:path.startpoint || '',endpoint:path.endpoint,group:path.group,timingScope:scope,sourceLineStart:start,sourceLineEnd:end},
    artifact:{fileName:input.fileName,sha256:input.artifactSha256},sourceBlock:lines.join('\n'),unitSources:structuredClone(units),
    boundaries:{arrivalLine:null,requiredLine:null},state:'unsupported',measurements:[],reasons:[],
    limitations:['REPORTED_PIN_STEP_IS_NOT_CLASSIFIED_CELL_OR_NET_ARC','ADJACENT_NET_LABEL_IS_NOT_VERIFIED_ARC_TOPOLOGY','CLOCK_FRAME_IS_NOT_DATA_CLOCK_ARC_CLASSIFICATION',
      'NO_EFFECTIVE_PIN_TRANSITION_LIMIT','NO_FANOUT_REFERENCE','NO_ROUTE_LENGTH_OR_DETOUR_REFERENCE','NO_CLOCK_ANOMALY_REFERENCE','CAPTURE_IS_NOT_LIVE_STATE']};
  const bad = (reason: string) => {out.reasons.push(reason);};
  if (!contextForAssertion(context).complete || !clean(input.reportId) || !clean(path.id) || !clean(input.fileName) || !digest(input.artifactSha256)
    || !p || !Number.isSafeInteger(start) || start < 1 || !Number.isSafeInteger(end) || end < start || lines.length !== end-start+1
    || p.timingScope !== scope || !['Setup','Hold'].includes(path.pathType || '') || path.reportSource !== input.fileName) bad('PATH_SOURCE_OR_CONTEXT_INVALID');
  for (const [label,expected] of [['Startpoint',path.startpoint],['Endpoint',path.endpoint],['Path Group',path.group],['Path Type',scope === 'setup' ? 'max' : 'min']]) {
    const matches = lines.filter(l=>l.startsWith(`${label}:`)).map(l=>l.slice(label!.length+1).trim());
    const value = label === 'Startpoint' || label === 'Endpoint' ? matches[0]?.replace(/\s+\(.*$/,'') : matches[0];
    if (matches.length !== 1 || !clean(expected) || value !== expected) bad('NATIVE_PATH_IDENTITY_MISMATCH');
  }
  if (!p?.excerpt || !out.sourceBlock.trim().startsWith(p.excerpt.trim())) bad('PARSED_SOURCE_EXCERPT_MISMATCH');
  const unitValid = (quantity: 'time'|'capacitance', u?: DiagnosticUnitSource) => {
    if (!u || u.quantity !== quantity || !clean(u.fileName) || !digest(u.artifactSha256) || !Number.isSafeInteger(u.line) || u.line < 1) return false;
    const parsed = parseOpenstaDiagnosticUnits(u.text,u.fileName,u.artifactSha256)[quantity];
    return !!parsed && parsed.unit === u.unit;
  };
  if (!unitValid('time',units.time)) bad('TIME_UNIT_UNAVAILABLE_OR_INVALID');
  if (p?.timeUnitContext && units.time?.unit.toLowerCase() !== p.timeUnitContext) bad('TIME_UNIT_CONTEXT_MISMATCH');
  const headings = lines.map((line,i)=>({line,i})).filter(r=>/^\s*Fanout\s+Cap\s+Slew\s+Delay\s+Time\s+Description\s*$/.test(r.line));
  if (headings.length !== 1) bad('FIXED_WIDTH_HEADING_MISSING_OR_AMBIGUOUS');
  if (out.reasons.length) {out.reasons = [...new Set(out.reasons)].sort(); return out;}
  const h = headings[0], ends = [...h.line.matchAll(/Fanout|Cap|Slew|Delay|Time/g)].map(m=>m.index!+m[0].length);
  const source = (i: number): DiagnosticSource => ({fileName:input.fileName,artifactSha256:input.artifactSha256,line:start+i,text:lines[i]});
  const heading = source(h.i);
  let region: DiagnosticMeasurement['association']['region'] = 'arrival_side';
  let clock: string | undefined, clockSource: DiagnosticSource | undefined, requiredSeen = false;
  const seen = new Set<string>(), clockFrames = new Set<string>(), pinFrames = new Set<string>();
  const emit = (i: number, metric: DiagnosticMetric, field: typeof columns[number], association: DiagnosticMeasurement['association'], netSource?: DiagnosticSource) => {
    const index = columns.indexOf(field), token = lines[i].slice(index ? ends[index-1] : 0,ends[index]).trim() || null;
    const quantity = field === 'fanout' ? 'count' : field === 'capacitance' ? 'capacitance' : 'time';
    const unit = quantity === 'count' ? 'count' : quantity === 'capacitance' ? 'pF' : 'ns';
    const unitSource = quantity === 'count' ? undefined : units[quantity];
    const originalUnit = quantity === 'count' ? 'count' : unitSource?.unit || null;
    const normalized = token && numeric.test(token) && (quantity === 'count' || unitValid(quantity,unitSource))
      ? quantity === 'count' ? normalizeMetricValue('max_fanout',token,'count') : normalizeEngineeringQuantity(token,unit,originalUnit!) : null;
    const invalid = !!token && (!normalized || (['fanout','capacitance','slew'].includes(field) && normalized.value < 0));
    if (invalid) bad('MEASUREMENT_NUMERIC_OR_UNIT_INVALID');
    const identity = stable([metric,association]);
    if (seen.has(identity)) {bad('DUPLICATE_OR_CONFLICTING_MEASUREMENT');out.state = 'conflicting';}
    seen.add(identity);
    out.measurements.push({schemaVersion:1,id:entityId(METHOD,input.artifactSha256,contextForAssertion(context).key,path.id!,metric,String(start+i)),metric,quantity,unit,
      value:invalid ? null : normalized?.value ?? null,
      original:{token,value:normalized?.originalValue ?? (token && numeric.test(token) ? normalizeEngineeringQuantity(token,'count','count')?.originalValue ?? null : null),unit:originalUnit},
      state:token === null ? 'unknown' : invalid ? 'unsupported' : 'observed',context:structuredClone(context),timingScope:scope,association,
      provenance:{source:source(i),method:METHOD,field,heading,...(netSource ? {netSource} : {}),...(clockSource ? {clockSource} : {}),...(unitSource ? {unitSource} : {})}});
  };
  const netAt = (i: number) => {
    const line = lines[i]; if (!line) return undefined;
    const m = line.slice(ends[4]).trim().match(/^(.+) \(net\)$/);
    return m && !line.slice(0,ends[4]).trim() ? m[1] : undefined;
  };
  for (let i=h.i+1;i<lines.length;i++) {
    const line = lines[i], description = line.slice(ends[4]).trim();
    if (requiredSeen) break; // Repeated signed summary arrival is not the main arrival.
    if (!line.trim() || /^-+$/.test(line.trim())) continue;
    const edge = description.match(/^clock (.+) \((rise|fall) edge\)$/);
    if (edge) {
      if (clockFrames.has(region)) {bad('AMBIGUOUS_CLOCK_FRAME');out.state = 'conflicting';}
      clockFrames.add(region);
      clock = edge[1]; clockSource = source(i);
      const expected = region === 'arrival_side' ? path.launchClock : path.captureClock;
      if (!clean(expected) || expected === 'Unavailable' || clock !== expected) bad('CLOCK_ROLE_IDENTITY_MISMATCH');
      emit(i,'clock_edge_time','cumulative',{pathId:path.id!,region,clock,clockRole:region === 'arrival_side' ? 'launch' : 'capture',edge:edge[2] as 'rise'|'fall'});
      continue;
    }
    const point = description.match(/^([\^v]) (.+) \(([^()]+)\)$/);
    if (point) {
      if (point[3] === 'net' || !clean(point[2])) {bad('POINT_IDENTITY_INVALID');continue;}
      // Structural pathElements intentionally stop at data arrival time.
      // Required-side pins belong to the explicitly matched capture-clock
      // frame in this bound block, not to the arrival-side structural list.
      const pin = point[2], member = region === 'arrival_side' ? path.pathElements?.find(e=>e.pin === pin) : undefined;
      const captureFrame = region === 'required_side' && clockFrames.has(region) && clock === path.captureClock;
      // Frozen structural parsing omits bare port rows. Their membership is
      // established by the explicit (in)/(out) row in this bound native block.
      if (!member && !captureFrame && pin !== path.endpoint && pin !== path.startpoint && !['in','out'].includes(point[3])) bad('PIN_NOT_IN_PARSED_PATH');
      if (!clock) bad('CLOCK_ASSOCIATION_MISSING');
      const pinFrame = stable([region,pin]);
      if (pinFrames.has(pinFrame)) {bad('AMBIGUOUS_PIN_OCCURRENCE');out.state = 'conflicting';}
      pinFrames.add(pinFrame);
      const following = netAt(i+1), preceding = netAt(i-1), net = following || preceding;
      const association: DiagnosticMeasurement['association'] = {pathId:path.id!,region,pin,edge:point[1] === '^' ? 'rise' : 'fall',
        ...(net ? {net,netPosition:following ? 'following' : 'preceding'} : {}),...(clock ? {clock,clockRole:region === 'arrival_side' ? 'launch' : 'capture'} : {})};
      for (let c=0;c<5;c++) emit(i,pinMetrics[c],columns[c],association,net ? source(following ? i+1 : i-1) : undefined);
      if (member) {
        const measurements = out.measurements.slice(-5);
        if (measurements[3].value !== member.incr || measurements[4].value !== member.path) bad('PARSED_PIN_TIMING_MISMATCH');
      }
      continue;
    }
    if (netAt(i)) continue;
    const association: DiagnosticMeasurement['association'] = {pathId:path.id!,region,...(clock ? {clock,clockRole:region === 'arrival_side' ? 'launch' : 'capture'} : {})};
    const scalar: DiagnosticMetric | undefined = description === 'clock source latency' ? 'clock_source_latency'
      : /^clock network delay \((ideal|propagated)\)$/.test(description) ? 'clock_network_latency'
      : description === 'clock reconvergence pessimism' ? 'clock_crpr_adjustment'
      : description === 'clock uncertainty' ? 'clock_uncertainty_adjustment'
      : description === 'clock skew' ? 'explicit_clock_skew' : undefined;
    if (scalar) {
      if (!clock) bad('CLOCK_ASSOCIATION_MISSING');
      emit(i,scalar,'incremental',association); emit(i,'clock_cumulative_time','cumulative',association);
      // Cumulative times belong to each scalar row, not one aggregate observation.
      seen.delete(stable(['clock_cumulative_time',association]));
    } else if (description === 'data arrival time' && region === 'arrival_side') {
      emit(i,'data_arrival','cumulative',{pathId:path.id!,region}); out.boundaries.arrivalLine = start+i;
      region = 'required_side'; clock = undefined; clockSource = undefined;
    } else if (description === 'data required time' && region === 'required_side') {
      emit(i,'data_required','cumulative',{pathId:path.id!,region}); out.boundaries.requiredLine = start+i; requiredSeen = true;
    } else if (description === 'output external delay' || description === 'input external delay' || description === 'library setup time' || description === 'library hold time') {
      // Deliberately not reclassified as clock latency or pin delay.
    } else bad('UNSUPPORTED_PATH_ROW');
  }
  if (!out.boundaries.arrivalLine || !out.boundaries.requiredLine || !out.measurements.some(m=>m.metric === 'pin_step_delay')) bad('PATH_DIAGNOSTIC_BOUNDARY_OR_POINTS_MISSING');
  out.reasons = [...new Set(out.reasons)].sort();
  if (out.state !== 'conflicting') out.state = out.reasons.length ? 'unsupported' : out.measurements.some(m=>m.state === 'unknown') ? 'partial' : 'observed';
  if (input.freshness !== 'CAPTURED_SNAPSHOT') {out.state = input.freshness === 'STALE' ? 'stale' : 'unsupported';out.reasons.push('DIAGNOSTIC_FRESHNESS_UNESTABLISHED');}
  return out;
}

/** Re-extraction binds every field, value, row, unit, role and ID. This internal
 * consistency check is NOT authentication. Only the trusted reference resolver
 * may obtain inputs; callers cannot import serialized diagnostic objects. */
export function validatePathDiagnostics(d: DiagnosticPathEvidence, expected: {path: TimingPath; reportId: string; context: RunContext}): string[] {
  try {
    if (!contextsComparable(contextForAssertion(d.context),contextForAssertion(expected.context))) return ['DIAGNOSTIC_CONTEXT_MISMATCH'];
    if (!['observed','partial'].includes(d.state) || d.freshness !== 'CAPTURED_SNAPSHOT') return ['DIAGNOSTIC_EVIDENCE_UNUSABLE'];
    if (!expected.path.provenance || d.path.sourceLineStart !== expected.path.provenance.sourceLineStart || d.path.sourceLineEnd !== expected.path.provenance.sourceLineEnd) return ['DIAGNOSTIC_PATH_MISMATCH'];
    const prefix = '\n'.repeat(d.path.sourceLineStart-1);
    const rebuilt = parseOpenstaPathDiagnostics({text:prefix+d.sourceBlock,fileName:d.artifact.fileName,artifactSha256:d.artifact.sha256,reportId:expected.reportId,
      path:expected.path,context:expected.context,units:d.unitSources,freshness:d.freshness});
    if (!['observed','partial'].includes(rebuilt.state) || stable(rebuilt) !== stable(d)) return ['DIAGNOSTIC_BINDING_INVALID'];
    return [];
  } catch {return ['DIAGNOSTIC_BINDING_INVALID'];}
}
