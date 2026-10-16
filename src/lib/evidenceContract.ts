/** Canonical numeric and semantic contract. Values normalize here once. */
export const EVIDENCE_SCHEMA_VERSION = 1 as const;
export const METRIC_POLICY_VERSION = 1 as const;

export type CanonicalUnit = 'ns' | 'mV' | 'mW' | '%' | 'count' | 'um2' | 'pF';
export type MetricQuantity = 'time' | 'voltage' | 'power' | 'count' | 'area' | 'capacitance'
  | 'congestion_percent' | 'routing_overflow_percent' | 'utilization_percent'
  | 'placement_density_percent' | 'generic_congestion_percent'
  | 'setup_violation_count' | 'hold_violation_count';
export type EngineeringDomain = 'timing' | 'constraint' | 'cts' | 'power' | 'area' | 'placement' | 'congestion' | 'ir' | 'drc';
export type TimingScope = 'setup' | 'hold' | 'shared' | 'not_applicable' | 'unknown';
export type MetricStatistic = 'reported' | 'minimum' | 'maximum' | 'negative_total' | 'total' | 'average' | 'limit';

export interface MetricDefinition {
  quantity: MetricQuantity;
  canonicalUnit: CanonicalUnit;
  domain: EngineeringDomain;
  semantic: string;
  timingScope: TimingScope;
  statistic: MetricStatistic;
  aggregation: 'exact_or_conflict';
  acceptedUnits: readonly string[];
  min?: number;
  max?: number;
  integer?: boolean;
  higherBetter?: boolean;
}

const time = (semantic: string, timingScope: TimingScope, statistic: MetricStatistic, higherBetter = true): MetricDefinition =>
  ({ quantity: 'time', canonicalUnit: 'ns', domain: timingScope === 'not_applicable' ? 'cts' : 'timing', semantic, timingScope, statistic, aggregation: 'exact_or_conflict', acceptedUnits: ['ps', 'ns', 'us'], higherBetter });
const count = (quantity: MetricQuantity, domain: EngineeringDomain, semantic: string, timingScope: TimingScope = 'not_applicable'): MetricDefinition =>
  ({ quantity, canonicalUnit: 'count', domain, semantic, timingScope, statistic: 'total', aggregation: 'exact_or_conflict', acceptedUnits: ['', 'count'], min: 0, integer: true, higherBetter: false });

/** Every entry below is emitted by a current authoritative adapter. */
export const METRIC_DEFINITIONS = {
  wns: time('setup_slack', 'setup', 'minimum'),
  tns: { ...time('setup_negative_slack_total', 'setup', 'negative_total'), max: 0 },
  whs: time('hold_slack', 'hold', 'minimum'),
  ths: { ...time('hold_negative_slack_total', 'hold', 'negative_total'), max: 0 },
  setup_violations: count('setup_violation_count', 'timing', 'violated_objects', 'setup'),
  hold_violations: count('hold_violation_count', 'timing', 'violated_objects', 'hold'),
  transition_violations: count('count', 'constraint', 'transition_violations', 'shared'),
  cap_violations: count('count', 'constraint', 'capacitance_violations', 'shared'),
  max_fanout: { quantity: 'count', canonicalUnit: 'count', domain: 'constraint', semantic: 'maximum_fanout', timingScope: 'shared', statistic: 'maximum', aggregation: 'exact_or_conflict', acceptedUnits: ['', 'count'], min: 0, integer: true, higherBetter: false },
  clock_skew: time('clock_skew', 'not_applicable', 'maximum', false),
  clock_latency: time('clock_latency', 'not_applicable', 'reported'),
  buffer_count: count('count', 'cts', 'clock_buffers'),
  total_power: { quantity: 'power', canonicalUnit: 'mW', domain: 'power', semantic: 'total_power', timingScope: 'not_applicable', statistic: 'total', aggregation: 'exact_or_conflict', acceptedUnits: ['nW', 'uW', 'mW', 'W'], min: 0, higherBetter: false },
  dynamic_power: { quantity: 'power', canonicalUnit: 'mW', domain: 'power', semantic: 'dynamic_power', timingScope: 'not_applicable', statistic: 'total', aggregation: 'exact_or_conflict', acceptedUnits: ['nW', 'uW', 'mW', 'W'], min: 0, higherBetter: false },
  leakage_power: { quantity: 'power', canonicalUnit: 'mW', domain: 'power', semantic: 'leakage_power', timingScope: 'not_applicable', statistic: 'total', aggregation: 'exact_or_conflict', acceptedUnits: ['nW', 'uW', 'mW', 'W'], min: 0, higherBetter: false },
  core_area: { quantity: 'area', canonicalUnit: 'um2', domain: 'area', semantic: 'core_area', timingScope: 'not_applicable', statistic: 'reported', aggregation: 'exact_or_conflict', acceptedUnits: ['um2', 'um^2', 'mm2', 'mm^2'], min: 0 },
  cell_area: { quantity: 'area', canonicalUnit: 'um2', domain: 'area', semantic: 'cell_area', timingScope: 'not_applicable', statistic: 'total', aggregation: 'exact_or_conflict', acceptedUnits: ['um2', 'um^2', 'mm2', 'mm^2'], min: 0 },
  cell_count: count('count', 'area', 'cell_count'),
  macro_count: count('count', 'area', 'macro_count'),
  utilization: { quantity: 'utilization_percent', canonicalUnit: '%', domain: 'placement', semantic: 'utilization', timingScope: 'not_applicable', statistic: 'reported', aggregation: 'exact_or_conflict', acceptedUnits: ['%'], min: 0, max: 100 },
  placement_density: { quantity: 'placement_density_percent', canonicalUnit: '%', domain: 'placement', semantic: 'placement_density', timingScope: 'not_applicable', statistic: 'reported', aggregation: 'exact_or_conflict', acceptedUnits: ['%'], min: 0, max: 100 },
  congestion: { quantity: 'congestion_percent', canonicalUnit: '%', domain: 'congestion', semantic: 'maximum_routing_overflow', timingScope: 'not_applicable', statistic: 'maximum', aggregation: 'exact_or_conflict', acceptedUnits: ['%'], min: 0 },
  routing_overflow: { quantity: 'routing_overflow_percent', canonicalUnit: '%', domain: 'congestion', semantic: 'average_routing_overflow', timingScope: 'not_applicable', statistic: 'average', aggregation: 'exact_or_conflict', acceptedUnits: ['%'], min: 0 },
  congestion_percent: { quantity: 'generic_congestion_percent', canonicalUnit: '%', domain: 'congestion', semantic: 'reported_congestion', timingScope: 'not_applicable', statistic: 'reported', aggregation: 'exact_or_conflict', acceptedUnits: ['%'], min: 0 },
  ir_drop: { quantity: 'voltage', canonicalUnit: 'mV', domain: 'ir', semantic: 'voltage_drop', timingScope: 'not_applicable', statistic: 'maximum', aggregation: 'exact_or_conflict', acceptedUnits: ['uV', 'mV', 'V'], min: 0, higherBetter: false },
  drc_count: count('count', 'drc', 'drc_markers'),
} as const satisfies Record<string, MetricDefinition>;
export type MetricKey = keyof typeof METRIC_DEFINITIONS;

export const NUMBER_TOKEN = '[+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:[eE][+-]?\\d+)?';
const UNIT_ALIASES: Record<CanonicalUnit, Record<string, number>> = {
  ns: { ns: 1, ps: .001, us: 1000 }, mV: { mv: 1, v: 1000, uv: .001 },
  mW: { mw: 1, w: 1000, uw: .001, nw: .000001 }, '%': { '%': 1 }, count: { count: 1, '': 1 },
  um2: { um2: 1, 'um^2': 1, mm2: 1e6, 'mm^2': 1e6 },
  pF: { pf: 1, ff: .001, nf: 1000, uf: 1e6, f: 1e12 },
};
export interface NormalizedQuantity { value: number; unit: CanonicalUnit; originalValue: number; originalUnit: string | null; }
const normalizeUnitToken = (value: string) => value.trim().toLowerCase().replace(/[\u00b5\u03bc]/g, 'u').replace(/\u00b2/g, '2');

/**
 * JavaScript numbers are the transport representation, not a measurement
 * tolerance.  Normalise arithmetic noise once at the contract boundary so
 * equivalent unit spellings do not become conflicting observations later.
 */
// This is evidence storage, not display formatting. Keep every distinguishable
// IEEE-754 value; precision formatting here silently merges valid observations.
export const canonicalNumber = (value: number): number => Object.is(value, -0) ? 0 : value;

/** Decimal lexical validation for count populations before Number() loses
 * information (for example, 2.00000000000000001 must not become count 2). */
const isMathematicallyIntegralToken = (token: string): boolean => {
  const match = token.match(/^([+-]?)(?:(\d+)(?:\.(\d*))?|\.(\d+))(?:[eE]([+-]?\d+))?$/);
  if (!match) return false;
  const coefficient = `${match[2] || ''}${match[3] ?? match[4] ?? ''}`.replace(/^0+/, '') || '0';
  const fractionalDigits = (match[3] ?? match[4] ?? '').length;
  const exponent = Number(match[5] || '0');
  const requiredTrailingZeros = fractionalDigits - exponent;
  return requiredTrailingZeros <= 0 || coefficient.slice(-requiredTrailingZeros).split('').every(char => char === '0');
};

export function normalizeEngineeringQuantity(raw: unknown, unit: CanonicalUnit, defaultUnit: string = unit): NormalizedQuantity | null {
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  const match = String(raw).trim().match(new RegExp(`^(${NUMBER_TOKEN})\\s*([a-zA-Z%\u00b5\u03bc\u00b20-9^]*)$`));
  if (!match) return null;
  const numericToken = match[1];
  const originalValue = Number(numericToken);
  if (!Number.isFinite(originalValue)) return null;
  const writtenUnit = normalizeUnitToken(match[2] || '');
  const factor = UNIT_ALIASES[unit][writtenUnit || normalizeUnitToken(defaultUnit)];
  if (factor === undefined) return null;
  // Do not round authoritative values here.  Rounding before semantic
  // validation can turn a fractional count into an observed integer.
  // Unit aliases in the supported contract are powers of ten. Recompose the
  // decimal exponent instead of multiplying binary floats (123.456 * .001
  // otherwise becomes 0.12345600000000001 and falsely conflicts with .123456).
  const factorExponent = Math.log10(factor);
  const isDecimalPower = Number.isInteger(factorExponent);
  const exponentMatch = numericToken.match(/^(.*?)(?:[eE]([+-]?\d+))?$/);
  const sourceExponent = Number(exponentMatch?.[2] || '0');
  const decimalValue = isDecimalPower && exponentMatch ? Number(`${exponentMatch[1]}e${sourceExponent + factorExponent}`) : originalValue * factor;
  const value = canonicalNumber(decimalValue);
  // Number() underflows values such as 1e-400 to zero.  That is not a
  // measured zero and must be rejected instead of manufacturing slack.
  const tokenIsNonZero = /[1-9]/.test(numericToken.replace(/[eE][+-]?\d+$/, ''));
  if (!Number.isFinite(value) || (tokenIsNonZero && value === 0)) return null;
  return { value: Object.is(value, -0) ? 0 : value, unit, originalValue, originalUnit: writtenUnit || null };
}

/** Stable engineering-comparison identity. Source spelling is provenance. */
export function qualifiedMeasurementKey(
  metric: string,
  unit: string | null | undefined,
  measurement?: { timingScope?: string; statistic?: string; countBasis?: string },
  domain?: string | null,
): string {
  return JSON.stringify({ metric, unit: unit || null, domain: domain || 'unknown',
    timingScope: measurement?.timingScope || 'unknown', statistic: measurement?.statistic || 'reported',
    countBasis: measurement?.countBasis || 'unspecified' });
}

export function isMetricKey(metric: string): metric is MetricKey { return Object.hasOwn(METRIC_DEFINITIONS, metric); }
export function validateCanonicalMetric(metric: string, value: number, unit: string): boolean {
  if (!isMetricKey(metric) || !Number.isFinite(value)) return false;
  const definition: MetricDefinition = METRIC_DEFINITIONS[metric];
  return unit === definition.canonicalUnit && (definition.min === undefined || value >= definition.min)
    && (definition.max === undefined || value <= definition.max) && (!definition.integer || Number.isSafeInteger(value));
}
export function normalizeMetricValue(metric: string, raw: unknown, defaultUnit?: string): NormalizedQuantity | null {
  if (!isMetricKey(metric)) return null;
  const definition: MetricDefinition = METRIC_DEFINITIONS[metric];
  const normalized = normalizeEngineeringQuantity(raw, definition.canonicalUnit, defaultUnit || definition.canonicalUnit);
  if (!normalized || !validateCanonicalMetric(metric, normalized.value, normalized.unit)) return null;
  if (definition.integer && !isMathematicallyIntegralToken(String(raw).trim().match(new RegExp(`^(${NUMBER_TOKEN})`))?.[1] || '')) return null;
  return normalized;
}
export function formatCanonicalQuantity(value: number, unit: CanonicalUnit): string {
  // Display precision is deliberately separate from evidence storage. Fifteen
  // significant digits remove binary multiplication noise (22.450000000000003)
  // while retaining the canonical IEEE value in observations and comparisons.
  const printable = Number(canonicalNumber(value).toPrecision(15));
  if (unit === 'count') return String(printable);
  if (unit === 'ns' && Math.abs(printable) >= .001) return `${printable.toFixed(Math.max(3, (String(printable).split('.')[1] || '').length))}ns`;
  return `${printable}${unit}`;
}
