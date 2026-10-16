/** At most one approved original-recipe replay per invocation. Never retries
 * prerequisites, routing, estimation, or timing to obtain a preferred value. */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { EdaBroker } from '../server/edaBroker';
import { Phase4Authorization } from '../server/phase4Authorization';
import { LocalPhase4EvidenceResolver, LOCAL_PHASE4_REGISTRATION } from '../server/phase4Evidence';
import { OpenRoadDockerAdapter } from '../server/openroadAdapter';
import { ValidatedActionService } from '../server/validatedActions';
import { RECONSTRUCTION_POLICY } from '../server/phase4Reconstruction';
import { PHASE4_OPERATION, selectionFor } from '../server/phase4Target';

async function main() {
  const owner = LOCAL_PHASE4_REGISTRATION.context.ownerId, resolver = new LocalPhase4EvidenceResolver();
  const authority = new Phase4Authorization(resolver), broker = new EdaBroker(new Map([['openroad', new OpenRoadDockerAdapter(authority)]]), undefined, authority);
  const service = new ValidatedActionService(broker, authority), endpoint = resolver.witness(owner);
  const prepared = service.prepareTargeted(owner, { operation: PHASE4_OPERATION, tool: 'openroad', selection: selectionFor(endpoint), context: endpoint.context, reconstructionPolicy: RECONSTRUCTION_POLICY });
  if (prepared.status !== 'VALIDATED_TEMPLATE') throw new Error(prepared.reason);
  assert.equal(prepared.action.template.version, 4); assert.equal(prepared.action.approvalStatus, 'PENDING');
  mkdirSync('.verification', { recursive: true });
  const record = mkdtempSync(join('.verification', 'phase4c-real-'));
  writeFileSync(join(record, 'prepared.json'), JSON.stringify(prepared, null, 2) + '\n', { flag: 'wx' });
  console.log('Contract and trusted command:', record);
  console.log('Original source:', prepared.action.target.reconstruction!.sourceCheckpoint);
  // User explicitly authorized one controlled experiment in this session.
  const dispatch = await service.approveAndDispatch(owner, prepared.action.id, { approved: true, context: endpoint.context, targetDigest: prepared.action.parameters.targetDigest });
  writeFileSync(join(record, 'dispatch.json'), JSON.stringify(dispatch, null, 2) + '\n', { flag: 'wx' });
  console.log('Saved single experiment:', record);
  if ('status' in dispatch) throw new Error(dispatch.reason);
  console.log('Execution state:', dispatch.execution.state, dispatch.execution.reason || '');
  console.log('Reconstruction evidence:', dispatch.execution.reconstruction);
  assert.equal(dispatch.execution.state, 'completed', dispatch.execution.reason);
  assert.equal(dispatch.execution.reconstruction?.level, 'PARTIAL_STATE_RECONSTRUCTED');
  assert.equal(dispatch.execution.reconstruction?.pathIdentity, 'ENDPOINT_TARGET_VERIFIED');
  assert.equal(dispatch.execution.targetedProof?.identityVerification.level, 'ENDPOINT_TARGET_VERIFIED');
  assert.ok(dispatch.execution.reconstruction?.nativePrerequisites?.haveRoutes);
  assert.equal(dispatch.execution.reconstruction?.parasiticMethod, 'global_routing');
  // No slack equality/quality predicate and no exact-state marker.
  console.log('PHASE_4C_REAL_RECIPE_REPLAY_COMPLETED_PARTIAL');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
