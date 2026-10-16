import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { Phase4Authorization } from './phase4Authorization';
import { executePhase4, runPhase4Docker, type Phase4DockerRunner } from './phase4Executor';
import { PHASE4_BROKER_OPERATION } from './phase4Target';
import {
  OPENROAD_WORST_SETUP_PATH_TEMPLATE,
  type EdaAdapter,
  type ExecutionRequest,
  type ExecutionResult,
  type ToolCapability,
} from './edaBroker';

const IMAGE = 'openroad/orfs:latest';
const OPENROAD = '/OpenROAD-flow-scripts/tools/install/OpenROAD/bin/openroad';
const FIXTURE_DIR = resolve(process.cwd(), 'tests', 'fixtures', 'real-eda');

const MAX_OUTPUT = 10000;
const TIMEOUT_MS = 120000;

const TCL = [
  'read_liberty /work/capture.lib',
  'read_db -hier /work/state.odb',
  'read_sdc /work/state.sdc',
  'source /work/setRC.tcl',
  OPENROAD_WORST_SETUP_PATH_TEMPLATE,
  'exit 0',
  '',
].join('\n');

function bounded(value: string): string {
  const suffix = '\n[OUTPUT_TRUNCATED]';
  return value.length <= MAX_OUTPUT
    ? value
    : `${value.slice(0, MAX_OUTPUT - suffix.length)}${suffix}`;
}

function runDocker(args: string[], timeoutMs: number): Promise<{
  exitCode: number | null;
  stdout: string;
  stderr: string;
  error?: Error;
}> {
  return new Promise(resolvePromise => {
    const child = spawn('docker', args, {
      shell: false,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    let settled = false;

    const finish = (result: {
      exitCode: number | null;
      stdout: string;
      stderr: string;
      error?: Error;
    }) => {
      if (settled) return;
      settled = true;
      resolvePromise({
        ...result,
        stdout: bounded(result.stdout),
        stderr: bounded(result.stderr),
      });
    };

    child.stdout.on('data', chunk => {
      if (stdout.length < MAX_OUTPUT + 1024) stdout += String(chunk);
    });

    child.stderr.on('data', chunk => {
      if (stderr.length < MAX_OUTPUT + 1024) stderr += String(chunk);
    });

    child.on('error', error => {
      finish({ exitCode: null, stdout, stderr, error });
    });

    child.on('close', code => {
      finish({ exitCode: code, stdout, stderr });
    });

    const timer = setTimeout(() => {
      child.kill();
      stderr += '\nExecution timed out.';
    }, timeoutMs);

    child.on('close', () => clearTimeout(timer));
    child.on('error', () => clearTimeout(timer));
  });
}

export class OpenRoadDockerAdapter implements EdaAdapter {
  constructor(private readonly phase4?: Phase4Authorization, private readonly phase4Runner: Phase4DockerRunner = runPhase4Docker) {}
  async capability(): Promise<ToolCapability> {
    const probe = await runDocker(
      ['image', 'inspect', IMAGE, '--format', '{{.Id}}'],
      15000,
    );

    return probe.exitCode === 0
      ? {
          tool: 'openroad',
          available: true,
          version: IMAGE,
          operations: ['inspect_worst_setup_path', ...(this.phase4 ? [PHASE4_BROKER_OPERATION] : [])],
        }
      : {
          tool: 'openroad',
          available: false,
          operations: ['inspect_worst_setup_path'],
          reason: 'Authorized local OpenROAD Docker image is unavailable.',
        };
  }

  async execute(request: ExecutionRequest): Promise<ExecutionResult> {
    if (request.operation === PHASE4_BROKER_OPERATION) return executePhase4(request, this.phase4, this.phase4Runner);
    const startedAt = new Date().toISOString();
    const id = randomUUID();

    if (
      request.tool !== 'openroad' ||
      request.operation !== 'inspect_worst_setup_path' ||
      request.validatedAction?.command !== OPENROAD_WORST_SETUP_PATH_TEMPLATE
    ) {
      return {
        id,
        state: 'failed',
        tool: 'openroad',
        startedAt,
        finishedAt: new Date().toISOString(),
        exitCode: 1,
        stdout: '',
        stderr: 'Adapter rejected an unsupported or non-validated operation.',
        artifacts: [],
      };
    }

    const temp = await mkdtemp(join(tmpdir(), 'chipscope-openroad-'));

    try {
      const script = join(temp, 'diagnostic.tcl');
      await writeFile(script, TCL, { encoding: 'utf8', flag: 'wx' });

      const fixtureMount = `${FIXTURE_DIR}:/work:ro`;
      const scriptMount = `${temp}:/action:ro`;

      const result = await runDocker(
        [
          'run',
          '--rm',
          '--network',
          'none',
          '--read-only',
          '-v',
          fixtureMount,
          '-v',
          scriptMount,
          IMAGE,
          OPENROAD,
          '/action/diagnostic.tcl',
        ],
        TIMEOUT_MS,
      );

      const completed =
        result.exitCode === 0 &&
        result.stdout.trim().length > 0;

      return {
        id,
        state: completed ? 'completed' : 'failed',
        tool: 'openroad',
        startedAt,
        finishedAt: new Date().toISOString(),
        exitCode: result.exitCode ?? 1,
        stdout: result.stdout,
        stderr: result.stderr,
        artifacts: completed ? [`openroad-diagnostic-${id}`] : [],
        reason: completed
          ? undefined
          : result.error?.message || 'OpenROAD diagnostic did not complete successfully.',
      };
    } catch (error) {
      return {
        id,
        state: 'failed',
        tool: 'openroad',
        startedAt,
        finishedAt: new Date().toISOString(),
        exitCode: 1,
        stdout: '',
        stderr: '',
        artifacts: [],
        reason: error instanceof Error ? error.message : 'OpenROAD adapter failed.',
      };
    } finally {
      await rm(temp, { recursive: true, force: true }).catch(() => undefined);
    }
  }
}

