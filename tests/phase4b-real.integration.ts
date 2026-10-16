/** One approved real diagnostic. A safe refusal is recorded explicitly and is
 * never labelled original-path verification or the final Phase-4B pass gate. */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { EdaBroker } from '../server/edaBroker';
import { Phase4Authorization } from '../server/phase4Authorization';
import { LocalPhase4EvidenceResolver, LOCAL_PHASE4_REGISTRATION } from '../server/phase4Evidence';
import { OpenRoadDockerAdapter } from '../server/openroadAdapter';
import { ValidatedActionService } from '../server/validatedActions';
import { ORIGINAL_PATH_POLICY } from '../server/phase4PathIdentity';
import { canonical, PHASE4_OPERATION, selectionFor, targetDigest } from '../server/phase4Target';

async function main() {
  const ownerId = LOCAL_PHASE4_REGISTRATION.context.ownerId;
  const resolver = new LocalPhase4EvidenceResolver(), authority = new Phase4Authorization(resolver);
  console.log('Resolving registered original-path evidence...');
  const endpoint = resolver.witness(ownerId);
  const broker = new EdaBroker(new Map([['openroad', new OpenRoadDockerAdapter(authority)]]), undefined, authority);
  const service = new ValidatedActionService(broker, authority);
  const prepared = service.prepareTargeted(ownerId, { operation: PHASE4_OPERATION, tool: 'openroad', selection: selectionFor(endpoint), context: endpoint.context, identityPolicy: ORIGINAL_PATH_POLICY });
  if (prepared.status !== 'VALIDATED_TEMPLATE') throw new Error(prepared.reason);
  assert.equal(prepared.action.template.version, 3); assert.equal(prepared.action.approvalStatus, 'PENDING');
  assert.equal(prepared.action.target.identity?.requiredLevel, 'ORIGINAL_PATH_VERIFIED');
  console.log('Original policy bound:', { actionId: prepared.action.id, targetDigest: prepared.action.parameters.targetDigest, pointCount: prepared.action.target.identity?.discriminators.points.length });
  const dispatch = await service.approveAndDispatch(ownerId, prepared.action.id, { approved: true, context: endpoint.context, targetDigest: prepared.action.parameters.targetDigest });
  if ('status' in dispatch) throw new Error(dispatch.reason);
  if (!('target' in dispatch.attribution)) throw new Error('Targeted attribution missing.');
  mkdirSync('.verification', { recursive: true });
  const directory = mkdtempSync(join('.verification', 'phase4b-real-'));
  writeFileSync(join(directory, 'dispatch.json'), JSON.stringify(dispatch, null, 2) + '\n', { flag: 'wx' });
  console.log('Saved attributable native outcome:', directory);
  assert.equal(dispatch.action.approvalStatus, 'APPROVED');
  assert.equal(dispatch.attribution.targetDigest, targetDigest(prepared.action.target));
  assert.equal(canonical(dispatch.attribution.target), canonical(prepared.action.target));
  assert.equal(canonical(dispatch.attribution.evidenceRefs), canonical(prepared.action.target.evidenceRefs));
  const result = dispatch.execution;
  // Current report-only v1 cannot certify conditional-arc uniqueness.
  assert.equal(result.state, 'failed'); assert.equal(dispatch.executionStatus, 'FAILED');
  assert.deepEqual(result.artifacts, []); assert.equal(result.targetedProof, undefined);
  assert.ok(result.identityFailure, result.reason);
  assert.ok(['UNSUPPORTED','TARGET_MISMATCH','AMBIGUOUS','UNRESOLVED'].includes(result.identityFailure.state));
  assert.equal(result.identityFailure.verifiedLevel, 'ENDPOINT_TARGET_VERIFIED');
  assert.equal(result.identityFailure.nativeExitCode, 0);
  console.log('Native process exit:', result.identityFailure.nativeExitCode);
  console.log('Original-path outcome:', result.identityFailure);
  console.log('PHASE_4B_REAL_ORIGINAL_PATH_REFUSED');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
