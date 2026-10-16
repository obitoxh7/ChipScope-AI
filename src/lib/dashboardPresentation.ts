import type { DesignMetrics, ParsedReport } from '../types';
import { formatCanonicalQuantity, isMetricKey, validateCanonicalMetric } from './evidenceContract';
import { contextForReport } from './contextPolicy';
import type { CanonicalUnit } from './evidenceContract';

/** Presentation of the selected report set only; never substitutes a path
 * slack, previous run, or heuristic health score for a report-wide fact. */
export function dashboardMetric(metrics: DesignMetrics, reports: ParsedReport[], key: string) {
  if (!reports.length) return { label: 'Not loaded', value: 'Not loaded' };
  const resolutions = (metrics.metric_resolutions || []).filter(r => r.metric === key);
  const unavailable = (label: string) => ({ label, value: label });
  if (resolutions.length > 1) return unavailable('Conflicting');
  const resolution = resolutions[0];
  if (resolution) {
    if (reports.some(r => contextForReport(r).key !== resolution.contextKey)) return unavailable('Context mismatch');
    if (resolution.state === 'rejected') return unavailable('Failed');
    if (resolution.state === 'conflicting') return unavailable('Conflicting');
    if (resolution.state === 'unsupported') return unavailable('Unsupported');
    if (resolution.state === 'partial') return unavailable('Partial evidence');
    if (resolution.state === 'known') {
      if (!isMetricKey(key) || !validateCanonicalMetric(key, resolution.value!, resolution.unit!)) return unavailable('Failed');
      return { label: 'Reported', value: formatCanonicalQuantity(resolution.value!, resolution.unit as CanonicalUnit) };
    }
  }
  if (reports.every(r => r.status === 'rejected')) return unavailable('Failed');
  if (reports.every(r => r.status === 'unsupported')) return unavailable('Unsupported');
  return unavailable('Not reported');
}
