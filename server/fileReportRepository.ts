import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { closeSync, constants, existsSync, fstatSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { canonicalIngestionContextBinding, canonicalIngestionContextIdentity } from '../src/lib/ingestionIdentity';
import type { ReportRepository, StoredReport } from './ingestion';
import { privateReportDirectory } from './privateReportDirectory';

const SHA = /^[a-f0-9]{64}$/;
export const MAX_STORED_REPORT_BYTES = 32 * 1024 * 1024;
const MAX_OWNER_RECORDS = 100;
const MAX_OWNER_BYTES = 128 * 1024 * 1024;
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
export class ReportStorageError extends Error {
  constructor() { super('Persistent report storage unavailable or integrity check failed; records withheld'); }
}

export function localReportStoreRoot() {
  // Stable across restarts of this installation, separate from synced EDA inputs.
  const base = process.platform === 'win32' ? process.env.LOCALAPPDATA : process.env.XDG_DATA_HOME || (process.env.HOME ? join(process.env.HOME, '.local/share') : undefined);
  if (!base) throw new ReportStorageError();
  return resolve(base, 'ChipScopeAI/report-store-v1', hash(resolve(process.cwd())));
}

/** Single local backend, not a cloud/shared database. Authenticated callers
 * never select paths. HMAC authenticates exact serialized records; no private
 * capture or execution grant is reconstructed from disk. */
export class FileReportRepository implements ReportRepository {
  readonly storage = 'local-files-v1';
  private readonly root: string;
  private readonly key: Buffer;
  constructor(root: string) {
    this.root = resolve(root);
    try {
      const creating = !existsSync(this.root);
      privateReportDirectory(this.root, creating);
      const keyPath = join(this.root, 'integrity.key');
      if (creating) writeFileSync(keyPath, randomBytes(32), { flag: 'wx', mode: 0o600 });
      // An existing store with a lost key must never silently acquire a new key.
      this.key = this.readRegular(keyPath, 32);
      if (this.key.length !== 32) throw new Error('Key size');
    } catch { throw new ReportStorageError(); }
  }
  private readRegular(file: string, bound: number) {
    const before = lstatSync(file);
    if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1 || before.size > bound) throw new Error('Unsafe record');
    const fd = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
    try {
      const opened = fstatSync(fd);
      if (opened.ino !== before.ino || opened.dev !== before.dev || opened.size !== before.size || opened.nlink !== 1) throw new Error('Changed record');
      const bytes = readFileSync(fd);
      const after = fstatSync(fd);
      if (bytes.length > bound || bytes.length !== opened.size || after.size !== opened.size || after.mtimeMs !== opened.mtimeMs) throw new Error('Changed record');
      return bytes;
    } finally { closeSync(fd); }
  }
  private ownerPath(owner: string) {
    if (typeof owner !== 'string' || !owner || owner !== owner.trim() || owner.length > 256 || /[\x00-\x1f]/.test(owner)) throw new Error('Owner');
    return join(this.root, hash(JSON.stringify(['owner', owner])));
  }
  private files(owner: string) {
    privateReportDirectory(this.root);
    if (!this.readRegular(join(this.root, 'integrity.key'), 32).equals(this.key)) throw new Error('Storage key changed');
    const dir = this.ownerPath(owner);
    if (!existsSync(dir)) return [];
    const stat = lstatSync(dir);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Owner directory');
    const names = readdirSync(dir);
    if (names.length > MAX_OWNER_RECORDS + 2 || names.some(n => !/^[a-f0-9]{64}\.json$/.test(n))) throw new Error('Incomplete/unsupported store');
    const files = names.map(name => join(dir, name));
    if (files.reduce((sum, f) => sum + lstatSync(f).size, 0) > MAX_OWNER_BYTES) throw new Error('Storage quota');
    return files;
  }
  private validate(record: StoredReport, owner: string) {
    if (!record || record.ownerId !== owner || !SHA.test(record.identityChecksum) || !SHA.test(record.artifactChecksum)
      || record.checksum !== record.artifactChecksum || record.id !== `ingest-${record.identityChecksum.slice(0,24)}`
      || !Number.isSafeInteger(record.byteLength) || record.byteLength <= 0 || record.byteLength > 10 * 1024 * 1024
      || typeof record.createdAt !== 'string' || !Number.isFinite(Date.parse(record.createdAt))
      || !record.context || typeof record.context !== 'object' || Array.isArray(record.context)
      || Object.entries(record.context).some(([k,v]) => !['projectId','workspaceId','design','runId','stage','corner','mode','scenario'].includes(k) || typeof v !== 'string' || !v || v.length > 200 || v !== v.trim() || /[\x00-\x1f]/.test(v))
      || !record.report?.metrics || record.report.content !== '' || record.report.id !== `report-${record.identityChecksum.slice(0,24)}`
      || !Array.isArray(record.uploadProvenance) || !record.uploadProvenance.length || record.uploadProvenance.length > 100
      || record.uploadProvenance.some(p => typeof p.fileName !== 'string' || /[\\/\0]/.test(p.fileName) || p.fileName.length > 255 || !Number.isFinite(Date.parse(p.receivedAt)))) throw new Error('Record shape');
    const i = record.report.ingestionIdentity;
    const contextIdentity = canonicalIngestionContextIdentity(owner, record.context);
    if (!i || i.schemaVersion !== 1 || i.ownerId !== owner || i.artifactChecksum !== record.artifactChecksum || i.engineeringIdentity !== record.identityChecksum
      || JSON.stringify(i.context) !== JSON.stringify(record.context) || i.contextIdentity !== contextIdentity || i.eventId !== record.id
      || i.contextBinding !== canonicalIngestionContextBinding(contextIdentity, record.identityChecksum)) throw new Error('Owner/workspace binding');
    const expected = hash(JSON.stringify({ ownerId: owner, artifactChecksum: record.artifactChecksum, context: record.context,
      parserVersion: record.report.parserVersion || 'unknown', evidenceSchemaVersion: record.report.evidenceSchemaVersion || 0,
      metricPolicyVersion: record.report.metricPolicyVersion || 0, domain: record.report.type }));
    if (expected !== record.identityChecksum) throw new Error('Identity');
    const lines = record.report.nativePathSourceLines;
    if (lines && (!record.report.captureProvenance || !Array.isArray(lines) || lines.length > 100_000
      || lines.some((line, index) => !Number.isSafeInteger(line) || line < 1 || (index > 0 && line <= lines[index - 1])))) throw new Error('Source order');
  }
  private decode(file: string, owner: string) {
    const envelope = JSON.parse(this.readRegular(file, MAX_STORED_REPORT_BYTES).toString('utf8'));
    if (Object.keys(envelope).sort().join(',') !== 'mac,payload,version' || envelope.version !== 1 || typeof envelope.payload !== 'string' || !SHA.test(envelope.mac)) throw new Error('Envelope');
    const expected = createHmac('sha256', this.key).update(envelope.payload).digest();
    if (!timingSafeEqual(expected, Buffer.from(envelope.mac, 'hex'))) throw new Error('Integrity');
    const record = JSON.parse(envelope.payload) as StoredReport;
    this.validate(record, owner);
    if (file !== join(this.ownerPath(owner), `${record.identityChecksum}.json`)) throw new Error('Path binding');
    return record;
  }
  async findByIdentity(owner: string, identity: string) {
    try {
      if (!SHA.test(identity)) throw new Error('Identity');
      // Validate the complete owner partition, even when the requested record
      // is absent. Corruption cannot masquerade as a fresh import/empty store.
      return this.files(owner).map(f => this.decode(f, owner)).find(r => r.identityChecksum === identity);
    } catch { throw new ReportStorageError(); }
  }
  async list(owner: string, limit: number) {
    try { return this.files(owner).map(f => this.decode(f, owner)).sort((a,b) => b.createdAt.localeCompare(a.createdAt)).slice(0, Math.min(Math.max(limit,1),100)); }
    catch { throw new ReportStorageError(); }
  }
  async put(record: StoredReport) {
    try {
      this.validate(record, record.ownerId);
      const files = this.files(record.ownerId);
      const existing = files.map(f => this.decode(f, record.ownerId));
      const dir = this.ownerPath(record.ownerId);
      if (!existsSync(dir)) mkdirSync(dir, { mode: 0o700 });
      const payload = JSON.stringify(record);
      const bytes = Buffer.from(JSON.stringify({ version: 1, payload, mac: createHmac('sha256', this.key).update(payload).digest('hex') }));
      const destination = join(dir, `${record.identityChecksum}.json`);
      if (bytes.length > MAX_STORED_REPORT_BYTES || existing.length + (existsSync(destination) ? 0 : 1) > MAX_OWNER_RECORDS
        || files.filter(f => f !== destination).reduce((sum,f) => sum + lstatSync(f).size, 0) + bytes.length > MAX_OWNER_BYTES) throw new Error('Storage quota');
      const temp = join(dir, `${record.identityChecksum}.${randomUUID()}.pending`);
      const fd = openSync(temp, 'wx', 0o600);
      try { writeFileSync(fd, bytes); fsyncSync(fd); } finally { closeSync(fd); }
      // Same-directory atomic replacement. A failed write/rename leaves an
      // identifiable pending file; subsequent reads fail closed, never repair.
      renameSync(temp, destination);
      if (process.platform !== 'win32') { const d = openSync(dir, 'r'); try { fsyncSync(d); } finally { closeSync(d); } }
      if (!this.readRegular(destination, MAX_STORED_REPORT_BYTES).equals(bytes)) throw new Error('Write verification');
    } catch { throw new ReportStorageError(); }
  }
}
