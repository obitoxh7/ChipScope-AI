import { buildGraph, buildTwin, compareRuns, deriveDecisions } from './evidence';
import { type EngineeringMemory, type EngineeringRun, type EvidenceDecision, type ExecutionReceipt, type ValidatedOutcome, type WorkflowAction, entityId } from './model';

export interface EdaAdapter {
  name: string;
  /** Implementations must execute an authorized tool against its actual design database. */
  execute(action: WorkflowAction, run: EngineeringRun): Promise<ExecutionReceipt>;
}

export function proposeAction(run: EngineeringRun, decision: EvidenceDecision): WorkflowAction {
  if (!deriveDecisions(buildTwin(run)).some(item => item.id === decision.id)) throw new Error('Decision does not belong to this run.');
  return { id: entityId(run.id, decision.id, 'action'), runId: run.id, decisionId: decision.id, title: decision.title,
    state: 'proposed', evidenceIds: [...decision.evidenceIds] };
}

export function approveAction(action: WorkflowAction): WorkflowAction {
  if (action.state !== 'proposed' && action.state !== 'blocked') throw new Error(`Cannot approve an action in state ${action.state}.`);
  return { ...action, state: 'approved', reason: undefined };
}

export function validReceipt(receipt: unknown): receipt is ExecutionReceipt {
  if (!receipt || typeof receipt !== 'object') return false;
  const item = receipt as ExecutionReceipt;
  return typeof item.adapter === 'string' && !!item.adapter.trim() && typeof item.executionId === 'string' && !!item.executionId.trim()
    && typeof item.finishedAt === 'string' && Number.isFinite(Date.parse(item.finishedAt)) && Number.isSafeInteger(item.exitCode)
    && Array.isArray(item.artifactRefs) && item.artifactRefs.length > 0 && item.artifactRefs.every(ref => typeof ref === 'string' && !!ref.trim());
}

export async function executeAction(action: WorkflowAction, run: EngineeringRun, adapter?: EdaAdapter): Promise<WorkflowAction> {
  if (action.state !== 'approved') throw new Error('Only approved actions can request execution.');
  if (action.runId !== run.id) throw new Error('Action/run identity mismatch.');
  if (!adapter) return { ...action, state: 'blocked', reason: 'No authorized EDA adapter is installed. No tool was executed.' };
  try {
    const receipt = await adapter.execute(action, run);
    if (!validReceipt(receipt) || receipt.adapter !== adapter.name || Date.parse(receipt.finishedAt) < Date.parse(run.createdAt)) {
      return { ...action, state: 'failed', reason: 'Adapter did not return a valid, attributable execution receipt with artifacts.' };
    }
    return { ...action, receipt, state: receipt.exitCode === 0 ? 'executed' : 'failed', reason: receipt.exitCode === 0 ? undefined : `Tool exited with status ${receipt.exitCode}.` };
  } catch (error) {
    return { ...action, state: 'failed', reason: error instanceof Error ? error.message : 'EDA execution failed.' };
  }
}

export function validateOutcome(action: WorkflowAction, before: EngineeringRun, after: EngineeringRun): { action: WorkflowAction; outcome: ValidatedOutcome } {
  if (action.state !== 'executed' || !validReceipt(action.receipt) || action.receipt.exitCode !== 0) throw new Error('A successful attributable tool execution is required before outcome validation.');
  if (action.runId !== before.id) throw new Error('Before run does not match the action.');
  if (Date.parse(after.createdAt) <= Date.parse(before.createdAt) || Date.parse(after.createdAt) < Date.parse(action.receipt.finishedAt)) throw new Error('After evidence must be recorded after execution.');
  const deltas = compareRuns(before, after);
  if (!deltas.some(item => item.delta !== null)) throw new Error('No comparable measured metrics exist.');
  return { action: { ...action, state: 'validated' }, outcome: {
    id: entityId(action.id, after.id, 'outcome'), actionId: action.id, beforeRunId: before.id, afterRunId: after.id,
    validation: 'observed_delta_after_execution', deltas, causation: 'unverified',
  } };
}

/** Retrieves actual validated measurements; proposals, model prose and imported receipts never train this memory. */
export function retrieveExperience(memory: EngineeringMemory, target: EngineeringRun) {
  return memory.outcomes.flatMap(outcome => {
    const action = memory.actions.find(item => item.id === outcome.actionId);
    const before = memory.runs.find(item => item.id === outcome.beforeRunId);
    const after = memory.runs.find(item => item.id === outcome.afterRunId);
    if (!action || action.state !== 'validated' || !before || !after || outcome.validation !== 'observed_delta_after_execution') return [];
    try {
      if (before.id !== target.id && !compareRuns(before, target).some(delta => delta.delta !== null)) return [];
      const validated = validateOutcome({ ...action, state: 'executed' }, before, after);
      return [{ action: action.title, outcome: validated.outcome, applicability: 'same design, stage, corner, and mode; causal attribution unverified' }];
    } catch { return []; }
  });
}

export function representDesign(run: EngineeringRun, memory: EngineeringMemory) {
  const twin = buildTwin(run);
  const graph = buildGraph(run);
  for (const action of memory.actions.filter(item => item.runId === run.id)) {
    graph.nodes.push({ id: action.id, type: 'action', label: action.title, runId: run.id, kind: 'derived', properties: { state: action.state, reason: action.reason || null } });
    for (const evidence of action.evidenceIds) if (graph.nodes.some(node => node.id === evidence)) graph.edges.push({ from: action.id, to: evidence, relation: 'SUPPORTED_BY', kind: 'derived' });
  }
  return { schemaVersion: 1, representation: 'report-evidence-design-state', run, twin, graph, decisions: deriveDecisions(twin),
    validatedExperience: retrieveExperience(memory, run),
    capabilities: { physicalSimulation: 'unavailable', signoffValidation: 'unavailable', calibratedPrediction: 'unavailable', autonomousEdaExecution: 'requires external authorized adapter' },
  };
}
