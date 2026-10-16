import type { ReportIngestionContext } from '../types';

/** The single ordered tenant/engineering context representation. It is used
 * for equality and structural consistency, never as an authorization token. */
export const INGESTION_CONTEXT_FIELDS = ['ownerId', 'projectId', 'workspaceId', 'design', 'runId', 'stage', 'corner', 'mode', 'scenario'] as const;

export function canonicalIngestionContextIdentity(ownerId: string | undefined, context: ReportIngestionContext): string {
  return JSON.stringify(INGESTION_CONTEXT_FIELDS.map(field => field === 'ownerId' ? ownerId || null : context[field] || null));
}

/** Structural binding, not a signature or authorization credential. */
export function canonicalIngestionContextBinding(contextIdentity: string, engineeringIdentity: string): string {
  return JSON.stringify({ contextIdentity, engineeringIdentity });
}
