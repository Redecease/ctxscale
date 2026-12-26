import { chmodSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const cli = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist', 'cli.js');
if (existsSync(cli)) {
  try {
    chmodSync(cli, 0o755);
  } catch {
    // Windows does not use POSIX mode bits; npm sets the bin shim itself.
  }
}
