import type { ParsedReport } from '../types';

/** The complete set of axes required before automated cross-report claims. */
export const CONTEXT_AXES = ['ownerId', 'projectId', 'workspaceId', 'design', 'runId', 'stage', 'corner', 'mode', 'scenario'] as const;
export type ContextAxis = typeof CONTEXT_AXES[number];
export type ContextValue = { state: 'known'; value: string } | { state: 'missing' | 'invalid'; value: null };
export interface EvidenceContext { values: Record<ContextAxis, ContextValue>; key: string; complete: boolean; engineeringComplete: boolean; }
export interface ContextAssertion { ownerId?: string; projectId?: string; workspaceId?: string; design?: string; runId?: string; stage?: string; corner?: string; mode?: string; scenario?: string; }

const sentinels = new Set(['unknown', 'n/a', 'na', 'null', 'none', 'not_available', 'unavailable', 'undefined', '-']);
export function contextValue(value: unknown): ContextValue {
  if (typeof value !== 'string') return { state: 'missing', value: null };
  const trimmed = value.trim();
  if (!trimmed) return { state: 'missing', value: null };
  if (sentinels.has(trimmed.toLowerCase())) return { state: 'invalid', value: null };
  return { state: 'known', value: trimmed };
}

/** Builds the same conservative identity model for non-report artifacts such
 * as DEF placement and congestion-map evidence. */
export function contextForAssertion(asserted: ContextAssertion): EvidenceContext {
  const values = Object.fromEntries(CONTEXT_AXES.map(axis => [axis, contextValue(asserted[axis])])) as EvidenceContext['values'];
  return { values, key: JSON.stringify(CONTEXT_AXES.map(axis => [axis, values[axis].state === 'known' ? values[axis].value : null])), complete: CONTEXT_AXES.every(axis => values[axis].state === 'known'), engineeringComplete: CONTEXT_AXES.slice(3).every(axis => values[axis].state === 'known') };
}

/** Parsed source takes precedence; asserted context fills only genuine absence. */
export function contextForReport(report: ParsedReport, asserted?: ContextAssertion): EvidenceContext {
  const source = report.ingestionIdentity?.context;
  const candidate: ContextAssertion = {
    ownerId: report.ingestionIdentity?.ownerId ?? asserted?.ownerId,
    projectId: source?.projectId ?? asserted?.projectId,
    workspaceId: source?.workspaceId ?? asserted?.workspaceId,
    design: report.designName ?? source?.design ?? asserted?.design,
    runId: report.runId ?? source?.runId ?? asserted?.runId,
    stage: report.stage ?? source?.stage ?? asserted?.stage,
    corner: report.corner ?? source?.corner ?? asserted?.corner,
    mode: report.mode ?? source?.mode ?? asserted?.mode,
    scenario: report.scenario ?? source?.scenario ?? asserted?.scenario,
  };
  return contextForAssertion(candidate);
}

/** Missing identity never grants equality. Run differs during before/after comparison. */
export function contextsComparable(left: EvidenceContext, right: EvidenceContext, allowDifferentRun = false): boolean {
  if (!left.complete || !right.complete) return false;
  return CONTEXT_AXES.every(axis => allowDifferentRun && axis === 'runId' || left.values[axis].value === right.values[axis].value);
}
