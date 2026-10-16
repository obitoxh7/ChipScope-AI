/** Synthetic fixtures only. These transcripts never establish real EDA proof. */
import { phase2CaptureFiles } from '../../server/phase2Capture';
import { sha256, targetDigest, type Phase4Target } from '../../server/phase4Target';

export function syntheticTarget(): Phase4Target {
  const context = { ownerId: 'synthetic-owner', projectId: 'synthetic-project', workspaceId: 'synthetic-workspace', design: 'synthetic-design', runId: 'synthetic-run', stage: 'route', corner: 'tt', mode: 'func', scenario: 'func-tt' };
  const artifacts = Object.fromEntries(phase2CaptureFiles.map(key => [key, { file: `synthetic-${key}.txt`, sha256: sha256(`SYNTHETIC ${key}`) }])) as Phase4Target['artifacts'];
  return {
    schemaVersion: 1, captureId: 'synthetic-capture', packageManifestSha256: sha256('SYNTHETIC manifest'), imageId: `sha256:${sha256('SYNTHETIC image')}`, executableSha256: sha256('SYNTHETIC executable'), artifacts,
    timingPathId: 'synthetic-report:path:1', startpoint: 'launch[13]$_FF_', startpointKind: 'instance', endpoint: 'out[3]', endpointKind: 'port', group: 'synthetic clock', timingScope: 'setup', pathDelay: 'max',
    provenance: { parserVersion: 'synthetic-test', sourceLineStart: 1, sourceLineEnd: 6, slackSourceLine: 6 },
    finding: { id: `phase4-finding-${sha256('SYNTHETIC finding')}`, state: 'DERIVED_FACT', relationship: 'Timing path spatially overlaps a congestion hotspot.', matchingInstances: ['synthetic-cell'], hotspotIds: ['synthetic-hotspot'] },
    evidenceRefs: ['timing','placement','congestion'].map(key => `sha256:${artifacts[key as 'timing'].sha256}`).sort(), engineeringContext: { ...context }, context,
  };
}
export function syntheticOutput(target: Phase4Target): string {
  const digest = targetDigest(target);
  return [
    `CHIPSCOPE_PHASE4_OBJECT:${digest}:startpoint:Instance:${Buffer.from(target.startpoint).toString('hex')}`,
    `CHIPSCOPE_PHASE4_OBJECT:${digest}:endpoint:Port:${Buffer.from(target.endpoint).toString('hex')}`,
    `CHIPSCOPE_PHASE4_REPORT_BEGIN:${digest}`,
    `Startpoint: ${target.startpoint} (rising edge-triggered flip-flop clocked by launch_clock)`,
    `Endpoint: ${target.endpoint} (output port clocked by capture_clock)`,
    `Path Group: ${target.group}`, 'Path Type: max', ' 0.28 slack (MET)',
    `CHIPSCOPE_PHASE4_REPORT_END:${digest}`,
  ].join('\n');
}
