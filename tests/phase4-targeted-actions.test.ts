/** Phase-4A evidence/target tests. No Docker or OpenROAD execution here. */
import { verifyPhase4Output } from '../server/phase4Template';
import { EdaBroker } from '../server/edaBroker';
import assert from 'node:assert/strict';
import test from 'node:test';
import { Phase4Authorization } from '../server/phase4Authorization';
import {
  LOCAL_PHASE4_REGISTRATION,
  LocalPhase4EvidenceResolver,
} from '../server/phase4Evidence';

import {
  PHASE4_OPERATION,
  selectionFor,
  targetDigest,
} from '../server/phase4Target';

// Parsing this real report is expensive. Share its immutable parsed witness;
// the production resolver still revalidates every artifact on every access.
const registeredResolver = new LocalPhase4EvidenceResolver();

test('Phase 4A: verified Phase-2 evidence reconstructs the exact targeted setup path', () => {
  const resolver = registeredResolver;

  const target = resolver.witness('local-developer');

  assert.equal(target.schemaVersion, 1);
  assert.equal(target.timingScope, 'setup');
  assert.equal(target.pathDelay, 'max');

  assert.equal(
    target.timingPathId,
    'report-66bffe769fccf4be:path:126',
  );

  assert.equal(
    target.startpoint,
    'if_stage_i.instr_rdata_id_o[13]$_DFFE_PP_',
  );

  assert.equal(
    target.endpoint,
    'instr_addr_o[3]',
  );

  assert.equal(target.endpointKind, 'port');
  assert.equal(target.group, 'vclk_core_clock');

  assert.equal(
    target.finding.relationship,
    'Timing path spatially overlaps a congestion hotspot.',
  );

  assert.ok(target.finding.matchingInstances.includes('_18070_'));
  assert.ok(target.finding.hotspotIds.includes('openroad-tr-line-17'));

  assert.equal(
    target.context.ownerId,
    LOCAL_PHASE4_REGISTRATION.context.ownerId,
  );

  assert.equal(
    target.context.runId,
    'phase2-ibex-grt1-20261002-run3',
  );

  assert.match(targetDigest(target), /^[a-f0-9]{64}$/);

  const selection = selectionFor(target);

  assert.equal(selection.captureId, target.captureId);
  assert.equal(selection.timingPathId, target.timingPathId);
  assert.equal(selection.findingId, target.finding.id);
  assert.equal(
    selection.timingArtifactSha256,
    target.artifacts.timing.sha256,
  );
});

test('Phase 4A: evidence resolver rejects the wrong authenticated owner', () => {
  const resolver = registeredResolver;

  assert.throws(
    () => resolver.witness('attacker'),
    /authenticated owner/i,
  );
});

test('Phase 4A: caller cannot replace the evidence-backed target selection', () => {
  const resolver = registeredResolver;

  const target = resolver.witness('local-developer');
  const selection = selectionFor(target);

  assert.throws(
    () =>
      resolver.resolve(
        'local-developer',
        {
          ...selection,
          timingPathId: 'attacker-selected-path',
        },
        target.context,
      ),
    /registered evidence-backed finding\/path/i,
  );
  for (const changed of [
    { ...selection, timingArtifactSha256: '0'.repeat(64) },
    { ...selection, findingId: `phase4-finding-${'0'.repeat(64)}` },
    { ...selection, captureId: 'unregistered-capture' },
    { ...selection, timingPathId: `${target.timingPathId.slice(0, target.timingPathId.lastIndexOf(':') + 1)}1` },
  ]) assert.throws(() => resolver.resolve('local-developer', changed, target.context), /registered evidence-backed finding\/path/i);
});

test('Phase 4A: caller cannot inject TCL or command fields', () => {
  const resolver = registeredResolver;
  const authorization = new Phase4Authorization(resolver);

  const target = resolver.witness('local-developer');

  const baseIntent = {
    operation: PHASE4_OPERATION,
    tool: 'openroad',
    selection: selectionFor(target),
    context: target.context,
  };

  const injectedTcl = authorization.prepare('local-developer', {
    ...baseIntent,
    tcl: 'exec whoami',
  });

  assert.equal(injectedTcl.status, 'REJECTED');

  const injectedCommand = authorization.prepare('local-developer', {
    ...baseIntent,
    command: 'report_checks; exec whoami',
  });

  assert.equal(injectedCommand.status, 'REJECTED');

  const valid = authorization.prepare('local-developer', baseIntent);

  assert.equal(valid.status, 'VALIDATED_TEMPLATE');

  if (valid.status !== 'VALIDATED_TEMPLATE') return;

  assert.equal(valid.action.operation, PHASE4_OPERATION);
  assert.equal(valid.action.risk, 'read_only');
  assert.equal(valid.action.approvalStatus, 'PENDING');

  assert.match(valid.action.commandSha256, /^[a-f0-9]{64}$/);

  assert.equal(
    valid.action.parameters.targetDigest,
    targetDigest(valid.action.target),
  );
});
test('Phase 4A: approval must bind the exact target and context', () => {
  const resolver = registeredResolver;
  const authorization = new Phase4Authorization(
    resolver,
    () => '2026-10-03T00:00:00.000Z',
  );

  const target = resolver.witness('local-developer');

  const prepared = authorization.prepare('local-developer', {
    operation: PHASE4_OPERATION,
    tool: 'openroad',
    selection: selectionFor(target),
    context: target.context,
  });

  assert.equal(prepared.status, 'VALIDATED_TEMPLATE');

  if (prepared.status !== 'VALIDATED_TEMPLATE') return;

  assert.throws(
    () =>
      authorization.authorize(
        'local-developer',
        prepared.action.id,
        {
          approved: true,
          context: {
            ...target.context,
            runId: 'wrong-run',
          },
          targetDigest: prepared.action.parameters.targetDigest,
        },
      ),
    /exact target and context/i,
  );

  assert.throws(
    () =>
      authorization.authorize(
        'local-developer',
        prepared.action.id,
        {
          approved: true,
          context: target.context,
          targetDigest: '0'.repeat(64),
        },
      ),
    /exact target and context/i,
  );

  const authorized = authorization.authorize(
    'local-developer',
    prepared.action.id,
    {
      approved: true,
      context: target.context,
      targetDigest: prepared.action.parameters.targetDigest,
    },
  );

  assert.equal(authorized.action.approvalStatus, 'APPROVED');
  assert.equal(
    authorized.action.approval?.approvedBy,
    'local-developer',
  );

  assert.equal(
    authorized.action.approval?.approvedAt,
    '2026-10-03T00:00:00.000Z',
  );

  assert.equal(authorized.request.approved, true);
});
test('Phase 4A: broker rejects fabricated approved metadata', async () => {
  let adapterExecuted = false;

  const fakeAdapter = {
    async capability() {
      return {
        tool: 'openroad' as const,
        available: true,
        operations: ['inspect_setup_path_endpoint'],
      };
    },

    async execute() {
      adapterExecuted = true;

      throw new Error(
        'SECURITY FAILURE: fabricated request reached the adapter',
      );
    },
  };

  const resolver = registeredResolver;
  const authorization = new Phase4Authorization(resolver);

  const broker = new EdaBroker(
    new Map([['openroad', fakeAdapter]]),
    undefined,
    authorization,
  );

  const result = await broker.execute({
    ownerId: 'local-developer',
    runId: 'fake-run',
    workspaceId: 'chipscopeai-local',
    tool: 'openroad',
    operation: 'inspect_setup_path_endpoint',
    approved: true,
    parameters: {
      targetDigest: '0'.repeat(64),
    },
  });

  assert.equal(result.state, 'blocked');
  assert.equal(adapterExecuted, false);

  assert.match(
    result.reason ?? '',
    /server-issued approval/i,
  );
});
test('Phase 4A: server-issued authorization is object-bound and single-use', () => {
  const resolver = registeredResolver;

  const authorization = new Phase4Authorization(
    resolver,
    () => '2026-10-03T00:00:00.000Z',
  );

  const target = resolver.witness('local-developer');

  const prepared = authorization.prepare('local-developer', {
    operation: PHASE4_OPERATION,
    tool: 'openroad',
    selection: selectionFor(target),
    context: target.context,
  });

  assert.equal(prepared.status, 'VALIDATED_TEMPLATE');

  if (prepared.status !== 'VALIDATED_TEMPLATE') return;

  const { request } = authorization.authorize(
    'local-developer',
    prepared.action.id,
    {
      approved: true,
      context: target.context,
      targetDigest: prepared.action.parameters.targetDigest,
    },
  );

  const copiedRequest = {
    ...request,
  };

  // A structurally identical copy was never issued by the authority.
  assert.equal(
    authorization.admitBroker(copiedRequest),
    false,
  );

  // The exact server-issued request is accepted.
  assert.equal(
    authorization.admitBroker(request),
    true,
  );

  // Broker transfers the single-use capability to the adapter.
  authorization.handoffToAdapter(request);

  const consumedTarget =
    authorization.consumeAdapter(request);

  assert.equal(
    consumedTarget.timingPathId,
    target.timingPathId,
  );

  // The adapter capability has already been consumed.
  assert.throws(
    () => authorization.consumeAdapter(request),
    /single-use broker-to-adapter authorization/i,
  );

  // The broker capability cannot be replayed either.
  assert.equal(
    authorization.admitBroker(request),
    false,
  );
});
test('Phase 4A: native output must prove the exact approved timing target', () => {
  const resolver = registeredResolver;
  const target = resolver.witness('local-developer');

  const digest = targetDigest(target);

  const validOutput = [
    `CHIPSCOPE_PHASE4_OBJECT:${digest}:startpoint:Instance:${Buffer.from(target.startpoint).toString('hex')}`,
    `CHIPSCOPE_PHASE4_OBJECT:${digest}:endpoint:Port:${Buffer.from(target.endpoint).toString('hex')}`,
    `CHIPSCOPE_PHASE4_REPORT_BEGIN:${digest}`,
    `Startpoint: ${target.startpoint} (rising edge-triggered flip-flop clocked by core_clock)`,
    `Endpoint: ${target.endpoint} (output port clocked by vclk_core_clock)`,
    `Path Group: ${target.group}`,
    'Path Type: max',
    '  0.2800 slack (MET)',
    `CHIPSCOPE_PHASE4_REPORT_END:${digest}`,
  ].join('\n');

  const proof = verifyPhase4Output(validOutput, target);

  assert.equal(proof.targetDigest, digest);
  assert.equal(proof.nativeIdentity.startpoint, target.startpoint);
  assert.equal(proof.nativeIdentity.endpoint, target.endpoint);
  assert.equal(proof.nativeIdentity.group, target.group);
  assert.equal(proof.nativeIdentity.pathType, 'max');
  assert.equal(
    proof.analysisState,
    'reopened-capture-not-equivalent',
  );

  const wrongEndpointOutput = validOutput.replace(
    `Endpoint: ${target.endpoint}`,
    'Endpoint: attacker_wrong_endpoint',
  );

  assert.throws(
    () => verifyPhase4Output(wrongEndpointOutput, target),
    /does not prove the approved setup target/i,
  );
});
