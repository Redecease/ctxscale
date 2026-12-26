import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runCli, type CliIO } from '../src/cli.js';

export interface TempProject {
  dir: string;
  write(relativePath: string, content: string): string;
  read(relativePath: string): string;
  exists(relativePath: string): boolean;
  cleanup(): void;
}

export function makeTempDir(prefix = 'ctxscale-test-'): TempProject {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  return {
    dir,
    write(relativePath, content) {
      const abs = path.join(dir, relativePath);
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, content, 'utf8');
      return abs;
    },
    read(relativePath) {
      return fs.readFileSync(path.join(dir, relativePath), 'utf8');
    },
    exists(relativePath) {
      return fs.existsSync(path.join(dir, relativePath));
    },
    cleanup() {
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

export interface CliResult {
  code: number;
  stdout: string;
  stderr: string;
}

export function invokeCli(args: string[], cwd: string, env: Record<string, string | undefined> = {}): CliResult {
  let stdout = '';
  let stderr = '';
  const io: CliIO = {
    stdout: (text) => {
      stdout += text;
    },
    stderr: (text) => {
      stderr += text;
    },
    env: { NO_COLOR: '1', ...env },
    cwd,
    isTTY: false,
  };
  const code = runCli(args, io);
  return { code, stdout, stderr };
}

export function repeatLines(count: number, line = '- Follow the documented workflow carefully.'): string {
  return Array.from({ length: count }, (_, index) => `${index + 1}. ${line} (step ${index + 1})`).join('\n');
}
