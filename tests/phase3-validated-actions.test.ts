/** Synthetic action/evidence fixtures. No licensed EDA tool is invoked here. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { EdaBroker, OPENROAD_WORST_SETUP_PATH_TEMPLATE, type EdaAdapter } from '../server/edaBroker';
import { ValidatedActionService, type FindingLink } from '../server/validatedActions';

const context = { ownerId: 'owner-a', projectId: 'project-a', workspaceId: 'workspace-a', design: 'synthetic-core', runId: 'route-1', stage: 'route', corner: 'ss', mode: 'func', scenario: 'func-ss' } as const;
const finding: FindingLink = { id: 'finding-spatial-overlap-1', state: 'DERIVED_FACT', evidenceRefs: ['evidence-timing-path-1', 'evidence-placement-1', 'evidence-hotspot-1'], context };
const intent = { operation: 'INSPECT_WORST_SETUP_PATH' as const, tool: 'openroad' as const, finding, context };
const approval = { approved: true, approvedBy: 'reviewer-a', approvedAt: '2026-09-26T00:00:00.000Z', context };

test('Phase 3: evidence-backed OpenROAD diagnostic has deterministic read-only TCL and requires approval', async () => {
  const service = new ValidatedActionService(new EdaBroker());
  const first = service.prepare('owner-a', intent);
  const second = service.prepare('owner-a', intent);
  assert.equal(first.status, 'VALIDATED_TEMPLATE');
  assert.equal(second.status, 'VALIDATED_TEMPLATE');
  if (first.status !== 'VALIDATED_TEMPLATE' || second.status !== 'VALIDATED_TEMPLATE') return;
  assert.equal(first.action.id, second.action.id);
  assert.equal(first.action.command, OPENROAD_WORST_SETUP_PATH_TEMPLATE);
  assert.deepEqual(first.action.parameters, {});
  assert.equal(first.action.risk, 'read_only');
  assert.equal(first.action.validationStatus, 'VALIDATED_TEMPLATE');
  const preApproval = await service.approveAndDispatch('owner-a', first.action.id, { ...approval, approved: false });
  assert.ok('status' in preApproval && preApproval.status === 'REJECTED');
  const unavailable = await service.approveAndDispatch('owner-a', first.action.id, approval);
  assert.ok('execution' in unavailable);
  if (!('execution' in unavailable)) return;
  assert.equal(unavailable.execution.state, 'unavailable');
  assert.equal(unavailable.executionStatus, 'NOT_EXECUTED');
  assert.equal(unavailable.execution.exitCode, null);
  assert.equal(unavailable.execution.stdout, '');
  assert.deepEqual(unavailable.attribution, { actionId: first.action.id, findingId: finding.id, evidenceRefs: first.action.finding.evidenceRefs, context });
});

test('Phase 3: unsupported, free-form, mutating, missing-evidence, and cross-context requests are rejected before broker dispatch', () => {
  const service = new ValidatedActionService(new EdaBroker());
  const invalid = [
    { ...intent, operation: 'RUN_ECO' },
    { ...intent, tool: 'primetime' },
    { ...intent, tcl: 'report_checks -path_delay max' },
    { ...intent, command: 'resize_cell U1 X2' },
    { ...intent, finding: { ...finding, evidenceRefs: [] } },
    { ...intent, context: { ...context, runId: 'route-2' } },
    { ...intent, finding: { ...finding, state: 'AI_INTERPRETATION' } },
  ];
  for (const candidate of invalid) assert.equal(service.prepare('owner-a', candidate).status, 'REJECTED');
});

test('Phase 3: direct broker calls cannot bypass the validated template, context, or command integrity', async () => {
  const broker = new EdaBroker();
  const direct = await broker.execute({ ownerId: 'owner-a', runId: 'route-1', workspaceId: 'workspace-a', tool: 'openroad', operation: 'inspect_worst_setup_path', approved: true, parameters: {} });
  assert.equal(direct.state, 'blocked');
  const prepared = new ValidatedActionService(broker).prepare('owner-a', intent);
  if (prepared.status !== 'VALIDATED_TEMPLATE') return;
  const action = prepared.action;
  const tampered = await broker.execute({ ownerId: 'owner-a', runId: 'route-1', workspaceId: 'workspace-a', tool: 'openroad', operation: 'inspect_worst_setup_path', approved: true, parameters: {}, validatedAction: {
    actionId: action.id, templateId: action.template.id, templateVersion: action.template.version, command: `${action.command}; exec whoami`, risk: action.risk,
    findingId: action.finding.id, evidenceRefs: action.finding.evidenceRefs, context: action.context,
  } });
  assert.equal(tampered.state, 'blocked');
  const mismatch = await broker.execute({ ownerId: 'owner-a', runId: 'route-2', workspaceId: 'workspace-a', tool: 'openroad', operation: 'inspect_worst_setup_path', approved: true, parameters: {}, validatedAction: {
    actionId: action.id, templateId: action.template.id, templateVersion: action.template.version, command: action.command, risk: action.risk,
    findingId: action.finding.id, evidenceRefs: action.finding.evidenceRefs, context: action.context,
  } });
  assert.equal(mismatch.state, 'blocked');
});

test('Phase 3: only an attributable adapter result can complete and remains linked to its action and finding', async () => {
  let receivedCommand = '';
  const adapter: EdaAdapter = {
    capability: async () => ({ tool: 'openroad', available: true, version: 'synthetic-test-adapter', operations: ['inspect_worst_setup_path'] }),
    execute: async request => {
      receivedCommand = request.validatedAction?.command || '';
      return { id: 'synthetic-openroad-result', state: 'completed', tool: 'openroad', startedAt: '2026-09-26T00:00:00.000Z', finishedAt: '2026-09-26T00:00:01.000Z', exitCode: 0, stdout: 'synthetic fixture only', stderr: '', artifacts: ['synthetic-artifact'] };
    },
  };
  const service = new ValidatedActionService(new EdaBroker(new Map([['openroad', adapter]])));
  const prepared = service.prepare('owner-a', intent);
  assert.equal(prepared.status, 'VALIDATED_TEMPLATE');
  if (prepared.status !== 'VALIDATED_TEMPLATE') return;
  const dispatched = await service.approveAndDispatch('owner-a', prepared.action.id, approval);
  assert.ok('execution' in dispatched);
  if (!('execution' in dispatched)) return;
  assert.equal(dispatched.execution.state, 'completed');
  assert.equal(dispatched.executionStatus, 'EXECUTED');
  assert.equal(receivedCommand, OPENROAD_WORST_SETUP_PATH_TEMPLATE);
  assert.equal(dispatched.attribution.findingId, finding.id);
  assert.equal(dispatched.attribution.actionId, prepared.action.id);
});
