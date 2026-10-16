import type { ParsedReport } from '../types';
import { apiFetch } from './apiClient';

export class ReportIngestionError extends Error {
  constructor(message: string, readonly status: number, readonly storageFailure = false) { super(message); }
}

/** Sends raw text only to the authenticated ChipScope origin; metrics in the
 * response are server-derived and the raw text stays only in this tab. */
export interface ReportIngestionContext {
  projectId?: string; workspaceId?: string; design?: string; runId?: string;
  stage?: string; corner?: string; mode?: string; scenario?: string;
}

export async function ingestReportsOnServer(files: { name: string; content: string }[], context?: ReportIngestionContext): Promise<ParsedReport[]> {
  const reports = new Map<string, ParsedReport>();
  for (const file of files) {
    const response = await apiFetch('/api/reports/ingest', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fileName: file.name, content: file.content, ...(context ? { context } : {}) }) });
    const body = await response.json().catch(() => ({}));
    if (!response.ok || !body?.record?.report) throw new ReportIngestionError(typeof body?.error === 'string' ? body.error : 'Server report ingestion failed', response.status, body?.storageFailure === true);
    // Retain raw text solely for the current UI session; the server response
    // deliberately omits it and is the source of parsed metrics/provenance.
    const report = { ...body.record.report, content: file.content, uploadProvenance: body.record.uploadProvenance } as ParsedReport;
    reports.set(report.id, report);
  }
  return [...reports.values()].sort((a, b) => a.id.localeCompare(b.id));
}

/** Explicit restore, never an automatic merge of different capture/run sets. */
export function selectSavedCapture(reports: ParsedReport[]): ParsedReport[] {
  const captures = new Map<string, ParsedReport[]>();
  for (const report of reports.filter(r => r.captureProvenance)) {
    const key = JSON.stringify([report.captureProvenance!.manifestSha256, report.ingestionIdentity?.contextIdentity]);
    captures.set(key, [...(captures.get(key) || []), report]);
  }
  if (captures.size !== 1) throw new Error(captures.size ? 'Multiple saved capture contexts; select a report set using the uploader.' : 'No saved registered capture is available.');
  const capture = [...captures.values()][0];
  const expected = Object.values(capture[0].captureProvenance!.artifacts).map(a => a.file);
  if (capture.length !== expected.length || expected.some(file => capture.filter(r => r.fileName === file).length !== 1)) throw new Error('Saved capture is incomplete; upload all original capture files.');
  return capture.sort((a,b) => a.id.localeCompare(b.id));
}

export async function retrieveSavedCapture(): Promise<ParsedReport[]> {
  const response = await apiFetch('/api/reports?limit=100');
  const body = await response.json().catch(() => ({}));
  if (!response.ok || !Array.isArray(body.records)) throw new ReportIngestionError(body.error || 'Saved report retrieval failed', response.status, true);
  return selectSavedCapture(body.records.map((record: any) => ({ ...record.report, content: '', uploadProvenance: record.uploadProvenance })));
}
