import { createHash } from 'node:crypto';
import { parseReportLocally } from '../src/lib/parser';
import { canonicalIngestionContextBinding, canonicalIngestionContextIdentity } from '../src/lib/ingestionIdentity';
import type { ParsedReport, ReportIngestionIdentity } from '../src/types';
import { MAX_REPORT_UPLOAD_BYTES } from '../src/lib/reportUploadLimits';
import type { RegisteredReportSource } from './registeredReportCapture';

export const MAX_INGEST_BYTES = MAX_REPORT_UPLOAD_BYTES;
const ACCEPTED_EXTENSION = /\.(?:rpt|report|txt|log|csv|json|def)$/i;
const unsafeName = /[\\/\0]|^\.+$/;

export interface StoredReport {
  id: string;
  ownerId: string;
  /** SHA-256 of submitted bytes. Same bytes are not necessarily the same report event. */
  checksum: string;
  /** Alias for checksum: exact raw artifact identity, never an event/run ID. */
  artifactChecksum: string;
  /** SHA-256 of bytes plus parser/provenance/context identity used for deduplication. */
  identityChecksum: string;
  byteLength: number;
  createdAt: string;
  context: IngestionContext;
  report: ParsedReport;
  /** All accepted filenames for this byte/context identity; never raw text. */
  uploadProvenance: readonly { fileName: string; receivedAt: string }[];
}
export interface IngestionContext {
  projectId?: string;
  workspaceId?: string;
  design?: string;
  runId?: string;
  stage?: string;
  corner?: string;
  mode?: string;
  scenario?: string;
}
export interface ReportRepository {
  readonly storage?: string;
  findByIdentity(ownerId: string, identityChecksum: string): Promise<StoredReport | undefined>;
  put(record: StoredReport): Promise<void>;
  list(ownerId: string, limit: number): Promise<StoredReport[]>;
}

/** Development repository only. Production must provide durable tenant-scoped storage. */
export class InMemoryReportRepository implements ReportRepository {
  private readonly records = new Map<string, StoredReport>();
  private key(ownerId: string, identityChecksum: string) { return `${ownerId}\u001f${identityChecksum}`; }
  async findByIdentity(ownerId: string, identityChecksum: string) { return this.records.get(this.key(ownerId, identityChecksum)); }
  async put(record: StoredReport) { this.records.set(this.key(record.ownerId, record.identityChecksum), record); }
  async list(ownerId: string, limit: number) { return [...this.records.values()].filter(record => record.ownerId === ownerId).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit); }
}

export class ReportIngestionService {
  constructor(private readonly repository: ReportRepository, private readonly now = () => new Date().toISOString(), private readonly captureSource?: RegisteredReportSource) {}
  get storage() { return this.repository.storage || 'process-local'; }
  async ingest(ownerId: string, fileName: unknown, content: unknown, context: unknown = undefined): Promise<{ record: StoredReport; duplicate: boolean }> {
    if (typeof ownerId !== 'string' || !ownerId.trim() || ownerId.length > 256) throw new Error('Invalid authenticated owner');
    if (typeof fileName !== 'string' || !fileName.trim() || fileName.length > 255 || unsafeName.test(fileName) || !ACCEPTED_EXTENSION.test(fileName)) throw new Error('Unsupported or unsafe report filename');
    if (typeof content !== 'string' || !content.trim()) throw new Error('Report content is required');
    const bytes = new TextEncoder().encode(content);
    if (bytes.length > MAX_INGEST_BYTES) throw new Error('Report exceeds the 10 MiB server ingestion limit');
    if (/[\x00-\x08\x0e-\x1f]/.test(content)) throw new Error('Binary or control-character report content is rejected');
    let normalizedContext = normalizeContext(context);
    const normalizedFileName = fileName.normalize('NFC');
    // Parsing is server-authoritative. Client metrics are never accepted here.
    // Parse before lookup because filename and content may legitimately resolve
    // to different supported dialects.
    const registered = this.captureSource?.resolve(ownerId, normalizedFileName, content, normalizedContext);
    if (registered) normalizedContext = registered.context;
    const parsed = { ...parseReportLocally(content, normalizedFileName), ...registered?.fields };
    assertContextMatchesParsedReport(normalizedContext, parsed);
    // No valid observations does not mean no evidence: extraction issues must
    // retain their domain and provenance so resolution can withhold PASS.
    // Use the same distinction for identity and the stored/API representation.
    const opaqueUnsupported = parsed.status === 'unsupported' && !parsed.observations?.length && !parsed.metricIssues?.length && !parsed.spatialEvidence;
    const checksum = createHash('sha256').update(bytes).digest('hex');
    // An idempotent accepted event is scoped to its authoritative tenant and
    // engineering context. Filename/report parser IDs are excluded because
    // they are provenance/dialect hints, not engineering identity.
    const normalizedOwner = ownerId.trim();
    const identityChecksum = createHash('sha256').update(JSON.stringify({
      ownerId: normalizedOwner, artifactChecksum: checksum, context: normalizedContext,
      parserVersion: parsed.parserVersion || 'unknown', evidenceSchemaVersion: parsed.evidenceSchemaVersion || 0,
      metricPolicyVersion: parsed.metricPolicyVersion || 0,
      // A filename may select a local dialect but cannot manufacture an
      // engineering identity for an opaque, unsupported artifact.
      domain: opaqueUnsupported ? 'unknown' : parsed.type,
    })).digest('hex');
    const lockKey = `${normalizedOwner}\u001f${identityChecksum}`;
    const id = `ingest-${identityChecksum.slice(0, 24)}`;
    return withRepositoryLock(this.repository, lockKey, async (): Promise<{ record: StoredReport; duplicate: boolean }> => {
      const existing = await this.repository.findByIdentity(normalizedOwner, identityChecksum);
      if (existing) {
        const uploadProvenance = [...existing.uploadProvenance, { fileName: normalizedFileName, receivedAt: this.now() }]
          .filter((item, index, items) => items.findIndex(candidate => candidate.fileName === item.fileName) === index)
          .sort((a, b) => a.fileName.localeCompare(b.fileName));
        const primaryFileName = existing.report.type === 'unknown' ? existing.report.fileName : uploadProvenance[0].fileName;
        const report = { ...existing.report, fileName: primaryFileName,
          observations: existing.report.observations?.map(observation => ({ ...observation, source: { ...observation.source, fileName: primaryFileName } })),
          metrics: { ...existing.report.metrics, timing_paths: existing.report.metrics.timing_paths?.map(path => ({ ...path, reportSource: primaryFileName })) },
        };
        const updated = { ...existing, uploadProvenance, report };
        await this.repository.put(updated);
        return { record: updated, duplicate: true };
      }
      const contextIdentity = canonicalIngestionContextIdentity(normalizedOwner, normalizedContext);
      const ingestionIdentity: ReportIngestionIdentity = { schemaVersion: 1, artifactChecksum: checksum, engineeringIdentity: identityChecksum, ownerId: normalizedOwner, context: normalizedContext, contextIdentity, contextBinding: canonicalIngestionContextBinding(contextIdentity, identityChecksum), eventId: id };
      const uploadProvenance = [{ fileName: normalizedFileName, receivedAt: this.now() }];
      const reportId = `report-${identityChecksum.slice(0, 24)}`;
      const canonicalFileName = opaqueUnsupported ? `unsupported-${checksum.slice(0, 24)}.rpt` : normalizedFileName;
      // Only opaque artifacts without observations or extraction issues may
      // be canonicalized to an empty report independent of filename hints.
      const canonicalParsed = opaqueUnsupported ? {
        id: parsed.id, fileName: canonicalFileName, type: 'unknown' as const, content: '', status: 'unsupported' as const,
        parserVersion: parsed.parserVersion, evidenceSchemaVersion: parsed.evidenceSchemaVersion, metricPolicyVersion: parsed.metricPolicyVersion,
        observations: [], metricIssues: [], warnings: ['Unrecognized or unsupported report dialect; no metrics inferred.'],
        metrics: { wns: 'N/A', tns: 'N/A', whs: 'N/A', ths: 'N/A', violating_paths: 'N/A', congestion: 'N/A', ir_drop: 'N/A', drc_count: 'N/A', health_score: 0, timing_paths: [], coordinates: [], confidence: 'MINIMAL' as const, confidence_score: 0, confidence_explanations: ['No supported observed fields.'], parser_logs: ['Unrecognized or unsupported report dialect; no metrics inferred.'] },
      } : parsed;
      const nativePathSourceLines = registered && parsed.metrics.timing_paths?.length
        ? content.split(/\r?\n/).flatMap((line, index) => /^Startpoint:/.test(line) ? [index + 1] : []) : undefined;
      const report = { ...canonicalParsed, id: reportId, ingestionIdentity, content: '',
        ...(nativePathSourceLines ? { nativePathSourceLines } : {}),
        metrics: { ...canonicalParsed.metrics, timing_paths: canonicalParsed.metrics.timing_paths?.map((path, index) => ({ ...path, id: JSON.stringify([reportId, 'path', index]), reportSource: canonicalFileName })) },
      };
      const record: StoredReport = { id, ownerId: normalizedOwner, checksum, artifactChecksum: checksum, identityChecksum, byteLength: bytes.length, createdAt: this.now(), context: normalizedContext, report, uploadProvenance };
      await this.repository.put(record);
      return { record, duplicate: false };
    });
  }
  async list(ownerId: string, limit = 50) { return this.repository.list(ownerId, Math.min(Math.max(limit, 1), 100)); }
}

/** Locks are repository-scoped, so two service objects sharing local storage
 * have the same atomicity semantics. Durable repositories must provide the
 * corresponding transaction in their adapter. */
const repositoryLocks = new WeakMap<object, Map<string, Promise<void>>>();
async function withRepositoryLock<T>(repository: object, key: string, operation: () => Promise<T>): Promise<T> {
  const locks = repositoryLocks.get(repository) || new Map<string, Promise<void>>();
  repositoryLocks.set(repository, locks);
  const prior = locks.get(key) || Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>(resolve => { release = resolve; });
  const queued = prior.then(() => current);
  locks.set(key, queued);
  await prior;
  try { return await operation(); }
  finally { release(); if (locks.get(key) === queued) locks.delete(key); }
}

export const publicRecord = (record: StoredReport) => ({ id: record.id, checksum: record.checksum, artifactChecksum: record.artifactChecksum, identityChecksum: record.identityChecksum, byteLength: record.byteLength, createdAt: record.createdAt, context: record.context, report: record.report, uploadProvenance: record.uploadProvenance });

const CONTEXT_KEYS = ['projectId', 'workspaceId', 'design', 'runId', 'stage', 'corner', 'mode', 'scenario'] as const;
const safeContextValue = (value: string) => value.length > 0 && value.length <= 200 && !/[\x00-\x1f\x7f]/.test(value);
function normalizeContext(input: unknown): IngestionContext {
  if (input === undefined || input === null) return {};
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid report context');
  const value = input as Record<string, unknown>;
  if (Object.keys(value).some(key => !CONTEXT_KEYS.includes(key as typeof CONTEXT_KEYS[number]))) throw new Error('Invalid report context field');
  const result: IngestionContext = {};
  for (const key of CONTEXT_KEYS) {
    const item = value[key];
    if (item === undefined) continue;
    if (typeof item !== 'string' || !safeContextValue(item.trim())) throw new Error(`Invalid report context ${key}`);
    result[key] = item.trim();
  }
  return result;
}
function assertContextMatchesParsedReport(context: IngestionContext, report: ParsedReport): void {
  const mappings: [keyof IngestionContext, keyof ParsedReport][] = [['design', 'designName'], ['runId', 'runId'], ['stage', 'stage'], ['corner', 'corner'], ['mode', 'mode'], ['scenario', 'scenario']];
  for (const [contextKey, reportKey] of mappings) {
    if (context[contextKey] && report[reportKey] && context[contextKey] !== report[reportKey]) throw new Error(`Report context ${contextKey} conflicts with parsed report metadata`);
  }
}
