import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, relative, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { ExecutionRequest, ExecutionResult } from './edaBroker';
import type { Phase4Authorization } from './phase4Authorization';
import { buildPhase4Script, PHASE4_MAX_OUTPUT, PHASE4_OPENROAD, PHASE4_TIMEOUT_MS, verifyPhase4Output } from './phase4Template';
import { sha256, type Phase4Target } from './phase4Target';
import { PathIdentityError, pathIdentityFailure } from './phase4PathIdentity';
import { RECONSTRUCTION_MAX_OUTPUT, RECONSTRUCTION_SOURCE_FILE, RECONSTRUCTION_TIMEOUT_MS, reconstructionResult, reconstructionFailure } from './phase4Reconstruction';

export interface DockerOutput { exitCode: number | null; stdout: string; stderr: string; timedOut?: boolean; truncated?: boolean; error?: string }
export type Phase4DockerRunner = (args: string[], timeoutMs: number, maximumOutput?: number) => Promise<DockerOutput>;
const bounded = (text: string, maximum = PHASE4_MAX_OUTPUT) => text.length <= maximum ? text : `${text.slice(0, maximum - 19)}\n[OUTPUT_TRUNCATED]`;

export const runPhase4Docker: Phase4DockerRunner = (args, timeoutMs, maximum = PHASE4_MAX_OUTPUT) => new Promise(resolvePromise => {
  const child = spawn('docker', args, { shell: false, windowsHide: true, stdio: ['ignore','pipe','pipe'] });
  let stdout = '', stderr = '', settled = false, truncated = false;
  const finish = (extra: Partial<DockerOutput>) => {
    if (settled) return;
    settled = true; clearTimeout(timer);
    resolvePromise({ exitCode: null, stdout: bounded(stdout, maximum), stderr: bounded(stderr, maximum), truncated, ...extra });
  };
  child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8');
  child.stdout.on('data', chunk => { stdout = bounded(stdout + chunk, maximum); if (stdout.includes('[OUTPUT_TRUNCATED]')) truncated = true; });
  child.stderr.on('data', chunk => { stderr = bounded(stderr + chunk, maximum); if (stderr.includes('[OUTPUT_TRUNCATED]')) truncated = true; });
  child.on('error', error => finish({ error: error.message }));
  child.on('close', exitCode => finish({ exitCode }));
  const timer = setTimeout(() => { child.kill(); finish({ timedOut: true, error: 'Bounded Docker execution timed out.' }); }, timeoutMs);
});

export function phase4DockerArgs(imageId: string, directory: string, containerName: string, reconstruction = false): string[] {
  if (!/^sha256:[a-f0-9]{64}$/.test(imageId) || !/^chipscope-phase4-[a-f0-9-]+$/.test(containerName)) throw new Error('Invalid trusted Docker identity.');
  return [
    'run',
    '--rm',
    '--name',
    containerName,
    '--pull=never',
    '--network',
    'none',
    '--read-only',
    '-v',
    `${directory}:/work:ro`,
    ...(reconstruction ? ['-v',`${join(directory, 'capture')}:/capture:rw`,'--workdir','/capture'] : []),
    '--entrypoint',
    PHASE4_OPENROAD,
    imageId,
    '-no_init',
    ...(reconstruction ? ['-no_settings','-threads','1'] : []),
    '-exit',
    '/work/diagnostic.tcl'
  ];
}

export async function executePhase4(request: ExecutionRequest, authority: Phase4Authorization | undefined, run: Phase4DockerRunner = runPhase4Docker): Promise<ExecutionResult> {
  const id = randomUUID(), startedAt = new Date().toISOString();
  let directory: string | undefined, containerName: string | undefined;
  let target: Phase4Target | undefined;
  let native: DockerOutput = { exitCode: null, stdout: '', stderr: '' };
  try {
    if (!authority) throw new Error('Phase-4 authority is unavailable.');
    target = authority.consumeAdapter(request);
    const capture = authority.resolver.executionSnapshot(target);
    const image = await run(['image','inspect',target.imageId,'--format','{{.Id}}'], 15000);
    if (image.exitCode !== 0 || image.timedOut || image.truncated || image.error || image.stdout.trim() !== target.imageId) throw new Error('Registered immutable local image is unavailable.');
    directory = await mkdtemp(join(tmpdir(), 'chipscope-phase4-'));
    // Stage verified byte buffers, not reopened source paths. The frozen capture
    // stays untouched; host edits to it after verification cannot change inputs.
    for (const key of ['liberty','snapshot','sdc','rc'] as const) {
      const ref = target.artifacts[key];
      const bytes = capture.bytes[ref.file];
      if (!bytes || sha256(bytes) !== ref.sha256) throw new Error('Staging input differs from approved evidence.');
      const dest = join(directory, ref.file);
      await writeFile(dest, bytes, { flag: 'wx', mode: 0o400 });
      if (sha256(await readFile(dest)) !== ref.sha256) throw new Error('Staged input checksum mismatch.');
    }
    if (target.reconstruction) {
      const bytes = capture.bytes[RECONSTRUCTION_SOURCE_FILE];
      if (!bytes || sha256(bytes) !== target.reconstruction.sourceCheckpoint.sha256) throw new Error('Original source checkpoint staging mismatch.');
      const dest = join(directory, RECONSTRUCTION_SOURCE_FILE);
      await writeFile(dest, bytes, { flag: 'wx', mode: 0o400 });
      if (sha256(await readFile(dest)) !== target.reconstruction.sourceCheckpoint.sha256) throw new Error('Staged source checksum mismatch.');
      await mkdir(join(directory, 'capture'));
    }
    const script = buildPhase4Script(target);
    if (script !== request.targetedAction!.command || sha256(script) !== request.targetedAction!.commandSha256) throw new Error('Trusted script integrity mismatch.');
    await writeFile(join(directory, 'diagnostic.tcl'), script, { flag: 'wx', mode: 0o400 });
    containerName = `chipscope-phase4-${id}`;
    native = await run(phase4DockerArgs(target.imageId, directory, containerName, !!target.reconstruction),
      target.reconstruction ? RECONSTRUCTION_TIMEOUT_MS : PHASE4_TIMEOUT_MS,
      target.reconstruction ? RECONSTRUCTION_MAX_OUTPUT : PHASE4_MAX_OUTPUT);
    if (native.exitCode !== 0 || native.timedOut || native.truncated || native.error) throw new Error(native.error || 'Native targeted diagnostic failed or was incomplete.');
    const targetedProof = verifyPhase4Output(native.stdout, target, native.stderr);
    const reconstruction = target.reconstruction ? reconstructionResult(native.stdout, native.stderr, target) : undefined;
    if (reconstruction) {
      const reportFile = join(directory, 'capture', 'openroad-phase2-timing.rpt');
      if ((await stat(reportFile)).size > 16 * 1024 * 1024 || sha256(await readFile(reportFile)) !== reconstruction.nativeReportSha256) throw new Error('Generated native report checksum/size mismatch.');
    }
    return { id, state: 'completed', tool: 'openroad', startedAt, finishedAt: new Date().toISOString(), exitCode: 0,
      stdout: native.stdout, stderr: native.stderr, artifacts: [`openroad-targeted-${targetedProof.stdoutSha256}`], targetedProof,
      ...(reconstruction ? { reconstruction } : {}) };
  } catch (error) {
    return { id, state: 'failed', tool: 'openroad', startedAt, finishedAt: new Date().toISOString(), exitCode: native.exitCode || 1,
      stdout: bounded(native.stdout, target?.reconstruction ? RECONSTRUCTION_MAX_OUTPUT : PHASE4_MAX_OUTPUT), stderr: bounded(native.stderr, target?.reconstruction ? RECONSTRUCTION_MAX_OUTPUT : PHASE4_MAX_OUTPUT), artifacts: [], reason: error instanceof Error ? error.message : 'Targeted execution failed.',
      ...(target?.reconstruction ? { reconstruction: reconstructionFailure(target, bounded(native.stdout, RECONSTRUCTION_MAX_OUTPUT), bounded(native.stderr, RECONSTRUCTION_MAX_OUTPUT), error instanceof Error ? error.message : 'Targeted execution failed.') } : {}),
      ...(error instanceof PathIdentityError ? { identityFailure: pathIdentityFailure(error, native.exitCode) } : {}) };
   } finally {
    // Killing docker's client alone does not guarantee container termination.
    // This name is freshly generated here, never supplied by a request.
    if (containerName && (native.timedOut || native.error)) await run(['rm','-f',containerName], 10000).catch(() => undefined);
    if (directory) {
      const rel = relative(resolve(tmpdir()), resolve(directory));
      if (rel === basename(directory) && rel.startsWith('chipscope-phase4-')) await rm(directory, { recursive: true, force: true }).catch(() => undefined);
    }
  }
}
