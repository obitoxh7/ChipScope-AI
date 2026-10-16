/** Synthetic identity fixtures. Never proof of real native behavior. */
import { syntheticOutput, syntheticTarget } from './phase4Synthetic';
import { reportPathDiscriminators } from '../../server/phase4PathIdentity';
import type { Phase4Target } from '../../server/phase4Target';

export function identityReport(t = syntheticTarget()) {
  return [
    `Startpoint: ${t.startpoint} (rising edge-triggered flip-flop clocked by launch_clock)`,
    `Endpoint: ${t.endpoint} (output port clocked by capture_clock)`,
    `Path Group: ${t.group}`, 'Path Type: max',
    ' 0.00 0.00 clock launch_clock (rise edge)',
    ` 0.00 0.00 ^ ${t.startpoint}/CLK (FF)`,
    ` 0.10 0.10 v ${t.startpoint}/Q (FF)`,
    ' 0.01 0.11 v via/A (INV)', ' 0.01 0.12 ^ via/Y (INV)',
    ` 0.00 0.12 ^ ${t.endpoint} (out)`, ' 0.12 data arrival time',
    ' 1.00 1.00 clock capture_clock (rise edge)', ' 1.00 data required time',
    ' 0.88 slack (MET)',
  ].join('\n');
}
export function originalTarget(): Phase4Target {
  const target = syntheticTarget();
  return { ...target, identity: { version: 1, requiredLevel: 'ORIGINAL_PATH_VERIFIED', discriminators: reportPathDiscriminators(identityReport(target), target) } };
}
export function originalOutput(target: Phase4Target, report = identityReport(target)): string {
  const old = syntheticOutput(target).split('\n');
  return [...old.slice(0, 3), report, old.at(-1)].join('\n');
}
