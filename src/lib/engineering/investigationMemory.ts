import type { ImportedCaptureProvenance, ReportIngestionContext } from '../../types';
import type { SavedInvestigationResult, SavedInvestigationSelection } from './investigation';

/** Historical server-derived investigation. Never an execution receipt or a
 * validated optimization outcome. Kept separate from browser run memory. */
export interface InvestigationRecord {
  schemaVersion: 1;
  id: string;
  createdAt: string;
  ownerId: string;
  context: ReportIngestionContext;
  capture: ImportedCaptureProvenance;
  selection: SavedInvestigationSelection;
  path: { startpoint: string | null; endpoint: string; slackNs: number | null; timingScope: string; sourceLineStart: number; sourceLineEnd: number };
  algorithms: { parser: string; investigation: string; hypotheses: string; graph: string };
  result: SavedInvestigationResult;
  validatedOutcome: null;
}
