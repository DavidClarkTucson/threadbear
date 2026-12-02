// The one way into node:sqlite (OpenCode's DB, read by opencode-subagents.ts and
// token-tally.ts). Loaded on first open, not at import, so `tb` and a runner
// with no OpenCode logins never touch it; and on a Node where SQLite is still
// experimental (24.x), its one-off ExperimentalWarning is dropped instead of
// landing in tb's output and the runner log. Other warnings still print.
import { createRequire } from 'node:module';
import type { DatabaseSync } from 'node:sqlite';

export type { DatabaseSync };
type SqliteModule = typeof import('node:sqlite');

const require = createRequire(import.meta.url);
let sqlite: SqliteModule | undefined;

function load(): SqliteModule {
  if (sqlite) return sqlite;
  const emit = process.emitWarning;
  process.emitWarning = function (this: NodeJS.Process, warning: string | Error, ...rest: unknown[]) {
    const text = typeof warning === 'string' ? warning : warning.message;
    const kind = typeof rest[0] === 'string' ? rest[0] : (rest[0] as { type?: unknown } | undefined)?.type;
    const name = typeof warning === 'string' ? kind : warning.name;
    if ((name === 'ExperimentalWarning' || kind === 'ExperimentalWarning') && /SQLite/.test(text)) return;
    return (emit as (...a: unknown[]) => void).call(this, warning, ...rest);
  } as typeof process.emitWarning;
  try {
    sqlite = require('node:sqlite') as SqliteModule;
  } finally {
    process.emitWarning = emit;
  }
  return sqlite;
}

export function openSqlite(file: string, options?: ConstructorParameters<SqliteModule['DatabaseSync']>[1]): DatabaseSync {
  return new (load().DatabaseSync)(file, options ?? {});
}
