import assert from 'node:assert/strict';

import { EdaBroker } from '../server/edaBroker';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { OpenRoadDockerAdapter } from '../server/openroadAdapter';
import { Phase4Authorization } from '../server/phase4Authorization';
import { LocalPhase4EvidenceResolver } from '../server/phase4Evidence';
import { ValidatedActionService } from '../server/validatedActions';
import {
  PHASE4_OPERATION,
  selectionFor,
  canonical,
  targetDigest,
} from '../server/phase4Target';

async function main() {
  const ownerId = 'local-developer';

  const resolver = new LocalPhase4EvidenceResolver();
  const authority = new Phase4Authorization(resolver);

  console.log('Resolving verified Phase-2 evidence...');
  const target = resolver.witness(ownerId);

  console.log('Target:', {
    timingPathId: target.timingPathId,
    startpoint: target.startpoint,
    endpoint: target.endpoint,
    group: target.group,
    pathDelay: target.pathDelay,
  });

  const adapter = new OpenRoadDockerAdapter(authority);

  const broker = new EdaBroker(
    new Map([['openroad', adapter]]),
    undefined,
    authority,
  );

  const service = new ValidatedActionService(broker, authority);
  const prepared = service.prepareTargeted(ownerId, {
    operation: PHASE4_OPERATION,
    tool: 'openroad',
    selection: selectionFor(target),
    context: target.context,
  });

  assert.equal(prepared.status, 'VALIDATED_TEMPLATE');

  if (prepared.status !== 'VALIDATED_TEMPLATE') {
    throw new Error('Phase-4A preparation failed.');
  }
  assert.equal(prepared.action.approvalStatus, 'PENDING');
  console.log('Prepared action:', { id: prepared.action.id, approvalStatus: prepared.action.approvalStatus, targetDigest: prepared.action.parameters.targetDigest });

  console.log('Approving and executing targeted OpenROAD diagnostic...');
  const dispatch = await service.approveAndDispatch(
    ownerId,
    prepared.action.id,
    {
      approved: true,
      context: target.context,
      targetDigest: prepared.action.parameters.targetDigest,
    },
  );

  if ('status' in dispatch) throw new Error(dispatch.reason);
  if (dispatch.action.operation !== PHASE4_OPERATION || !('target' in dispatch.attribution)) throw new Error('Dispatch did not preserve the targeted action contract.');
  const result = dispatch.execution;
  mkdirSync('.verification', { recursive: true });
  const outputDirectory = mkdtempSync(join('.verification', 'phase4a-real-'));
  const evidenceFile = join(outputDirectory, 'dispatch.json');
  writeFileSync(evidenceFile, JSON.stringify(dispatch, null, 2) + '\n', { flag: 'wx' });
  console.log('Saved attributable native result:', evidenceFile);

  if (result.state !== 'completed') {
    console.error('Phase-4A execution result:', result);
    throw new Error(
      result.reason || 'Real targeted OpenROAD execution failed.',
    );
  }

  assert.equal(result.exitCode, 0);
  assert.ok(result.targetedProof);
  assert.equal(dispatch.executionStatus, 'EXECUTED');
  assert.equal(dispatch.action.approvalStatus, 'APPROVED');
  assert.equal(dispatch.action.approval?.approvedBy, ownerId);
  assert.equal(dispatch.attribution.actionId, prepared.action.id);
  assert.equal(dispatch.attribution.findingId, target.finding.id);
  assert.equal(dispatch.attribution.targetDigest, targetDigest(target));
  assert.equal(canonical(dispatch.attribution.target), canonical(target));
  assert.equal(canonical(dispatch.attribution.evidenceRefs), canonical(target.evidenceRefs));
  assert.equal(canonical(dispatch.attribution.context), canonical(target.context));
  assert.equal(result.targetedProof.commandSha256, prepared.action.commandSha256);
  assert.equal(result.targetedProof.nativeIdentity.endpointKind, target.endpointKind);
  assert.equal(result.targetedProof.nativeIdentity.startpointKind, target.startpointKind);

  assert.equal(
    result.targetedProof.nativeIdentity.startpoint,
    target.startpoint,
  );

  assert.equal(
    result.targetedProof.nativeIdentity.endpoint,
    target.endpoint,
  );

  assert.equal(
    result.targetedProof.nativeIdentity.group,
    target.group,
  );

  assert.equal(
    result.targetedProof.nativeIdentity.pathType,
    'max',
  );

  console.log('Verified native identity:', result.targetedProof.nativeIdentity);
  console.log('Analysis state:', result.targetedProof.analysisState);
  // The final Phase-4A success marker requires regression/lint/build gates too.
  console.log('PHASE_4A_REAL_TARGET_VERIFIED');
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
