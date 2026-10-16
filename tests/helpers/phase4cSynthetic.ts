/** Synthetic CTS source and native observations; never real EDA proof. */
import { readVerifiedCapture, LOCAL_PHASE4_REGISTRATION, LocalPhase4EvidenceResolver, type VerifiedCapture } from '../../server/phase4Evidence';
import { deriveReconstructionContract, RECONSTRUCTION_STEPS, RECONSTRUCTION_SOURCE_FILE, verifyReconstructionInputs } from '../../server/phase4Reconstruction';
import { canonical, immutable, selectionFor, sha256, targetDigest, type Phase4Target } from '../../server/phase4Target';
import { syntheticOutput, syntheticTarget } from './phase4Synthetic';
import { Phase4Authorization } from '../../server/phase4Authorization';

const original = readVerifiedCapture(LOCAL_PHASE4_REGISTRATION);
export function reconstructionFixture() {
  const capture: VerifiedCapture = { ...original, manifest: structuredClone(original.manifest), bytes: { ...original.bytes }, context: structuredClone(original.context) };
  const source = Buffer.from('SYNTHETIC ORIGINAL CTS SOURCE, NOT A NATIVE ODB');
  const logRef = capture.manifest.artifacts.log;
  const log = capture.bytes[logRef.file].toString('utf8').replace(/^INPUT_ODB_SHA [a-f0-9]+/m, `INPUT_ODB_SHA ${sha256(source)}`);
  capture.bytes[logRef.file] = Buffer.from(log); logRef.sha256 = sha256(log);
  const base: Phase4Target = { ...syntheticTarget(), artifacts: structuredClone(capture.manifest.artifacts),
    context: structuredClone(capture.context), engineeringContext: { ...syntheticTarget().engineeringContext, ...structuredClone(capture.manifest.context) },
    imageId: capture.manifest.tool.imageId, executableSha256: capture.manifest.tool.executableSha256, packageManifestSha256: capture.manifestSha256 };
  base.evidenceRefs = ['timing','placement','congestion'].map(k => `sha256:${base.artifacts[k as 'timing'].sha256}`).sort();
  const target: Phase4Target = { ...base, reconstruction: deriveReconstructionContract(base, capture) };
  return { target: immutable(target), base: immutable(base), capture, source };
}
export function reconstructionOutput(target: Phase4Target, slack = 0.28) {
  const digest = targetDigest(target), basic = syntheticOutput(target).split('\n');
  const markers = RECONSTRUCTION_STEPS.flatMap((step, i) => [
    ...(i === 8 ? [`CHIPSCOPE_RECONSTRUCTION_ROUTES:${digest}:1:10:8:24:${Buffer.from(target.context.design).toString('hex')}`] : []),
    `CHIPSCOPE_RECONSTRUCTION_STEP:${digest}:${step}`,
  ]);
  return [' time 1ns', ...markers,
    `CHIPSCOPE_RECONSTRUCTION_REPORT_SHA:${digest}:${sha256('SYNTHETIC GENERATED REPORT')}`,
    ...basic.slice(0,3), ...basic.slice(3,-2),
    ' 1.0000 data arrival time', ' 2.0000 data required time', ' 2.0000 data required time', ' -1.0000 data arrival time',
    ` ${slack} slack (${slack < 0 ? 'VIOLATED' : 'MET'})`, basic.at(-1)].join('\n');
}
export function syntheticReconstructionAuthority(f = reconstructionFixture()) {
  class Resolver extends LocalPhase4EvidenceResolver {
    override resolveReconstruction(ownerId: string, selection: unknown, context: unknown) {
      if (ownerId !== f.target.context.ownerId || canonical(selection) !== canonical(selectionFor(f.base)) || canonical(context) !== canonical(f.target.context)) throw new Error('Synthetic context/selection mismatch.');
      verifyReconstructionInputs(f.target, f.capture, f.source); return f.target;
    }
    override executionSnapshot(target: Phase4Target) {
      if (canonical(target) !== canonical(f.target)) throw new Error('Synthetic authoritative target mismatch.');
      verifyReconstructionInputs(target, f.capture, f.source);
      return { ...f.capture, bytes: { ...f.capture.bytes, [RECONSTRUCTION_SOURCE_FILE]: Buffer.from(f.source) } };
    }
  }
  return { authority: new Phase4Authorization(new Resolver()), fixture: f };
}
