import type { SavedInvestigationResult, SavedInvestigationSelection } from './engineering/investigation';

/** Decode the existing result contract. Transport/auth failures are not
 * engineering UNSUPPORTED or BLOCKED_EVIDENCE results. Never echo raw bodies. */
export async function readSavedInvestigationResponse(response: Response, selection: SavedInvestigationSelection): Promise<SavedInvestigationResult> {
  if (response.status === 401 || response.status === 403) throw Error('Unauthorized: this saved capture is not accessible.');
  if (response.status >= 500) throw Error('Preview failed: backend unavailable. Retry when the local backend is ready.');
  let data: SavedInvestigationResult;
  try { data = await response.json(); }
  catch { throw Error('Preview failed: no validated result was returned.'); }
  if (!data || data.schemaVersion !== 1 || !['RESOLVED','REJECTED','UNSUPPORTED'].includes(data.status) || typeof data.code !== 'string') {
    throw Error('Preview failed: no validated result was returned.');
  }
  if (!response.ok && data.status === 'RESOLVED') throw Error('Preview failed: unsuccessful response.');
  if (data.status === 'RESOLVED') {
    const b = data.binding, p = data.preview;
    if (!b || !p || !p.selection || !Array.isArray(p.previews)
      || Object.entries(selection).some(([k,v]) => b[k as keyof SavedInvestigationSelection] !== v)
      || p.selection.reportId !== b.historicalReportId || p.selection.timingPathId !== b.historicalTimingPathId
      || p.causation !== 'unverified' || p.previews.some(v => !v || v.executable !== false || v.expectedImpact !== null || v.executionState !== 'PREVIEW_ONLY')) {
      throw Error('Preview refused: returned capture/path or read-only binding does not match the selection.');
    }
  }
  return data;
}
