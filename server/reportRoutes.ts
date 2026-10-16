import type { Express } from 'express';
import { publicRecord, type ReportIngestionService } from './ingestion';
import { ReportStorageError } from './fileReportRepository';
import type { Phase5HypothesisEvidence } from './phase5Evidence';

/** Install only after the existing authentication and body-size middleware. */
export function installReportRoutes(app: Express, service: ReportIngestionService, previews?: Phase5HypothesisEvidence) {
  app.post('/api/reports/investigation-preview', async (req,res) => {
    if(!previews)return res.status(409).json({schemaVersion:1,status:'UNSUPPORTED',code:'PREVIEW_NOT_CONFIGURED'});
    if(!req.is('application/json'))return res.status(415).json({schemaVersion:1,status:'REJECTED',code:'JSON_REQUIRED'});
    try {
      const records=await service.list(res.locals.uid,100);
      const result=previews.previewSaved(res.locals.uid,req.body,records);
      return res.status(result.status==='RESOLVED' ? 200 : result.code==='INVALID_SELECTION' ? 400
        : ['CAPTURE_UNAVAILABLE','PATH_UNAVAILABLE'].includes(result.code) ? 404 : 409).json(result);
    } catch { return res.status(409).json({schemaVersion:1,status:'REJECTED',code:'SAVED_EVIDENCE_UNAVAILABLE'}); }
  });
  app.post('/api/reports/ingest', async (req, res) => {
    try {
      const result = await service.ingest(res.locals.uid, req.body?.fileName, req.body?.content, req.body?.context);
      res.status(result.duplicate ? 200 : 201).json({ duplicate: result.duplicate, storage: service.storage, rawContentStored: false, record: publicRecord(result.record) });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Report ingestion failed';
      // 409 is distinct from an unavailable development server. A disk
      // integrity refusal must never trigger client-side unpersisted fallback.
      if (error instanceof ReportStorageError) { res.status(409).json({ error: message, storageFailure: true }); return; }
      res.status(/limit|exceeds/i.test(message) ? 413 : 400).json({ error: message });
    }
  });
  app.get('/api/reports', async (req, res) => {
    const requested = Number(req.query.limit || 50);
    const records = await service.list(res.locals.uid, Number.isSafeInteger(requested) ? requested : 50);
    res.json({ storage: service.storage, rawContentStored: false, records: records.map(publicRecord) });
  });
}
