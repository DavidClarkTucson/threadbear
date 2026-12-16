import './private-home.ts';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Loaded before every unit test file (`--import`, in package.json's test
// script and deploy-steps.mjs's rerun). Setup and deploys are often started
// from inside a Claude Code session, whose CLAUDECODE, CLAUDE_* and
// ANTHROPIC_* variables the tests would otherwise inherit: the desktop app's
// CLAUDE_CODE_TERMINAL_MCP_TOOLS failed the adapter's end_turn test and
// stopped setup (David, 8 Nov 2026). The installed runner, a LaunchAgent,
// never has them, so the tests run as it does: without them. They go back
// as they were when the test process exits.
const SESSION_VAR = /^(CLAUDECODE$|CLAUDE_|ANTHROPIC_)/;

const saved: Record<string, string> = {};
for (const [name, value] of Object.entries(process.env)) {
  if (value === undefined || !SESSION_VAR.test(name)) continue;
  saved[name] = value;
  delete process.env[name];
}

process.on('exit', () => {
  for (const [name, value] of Object.entries(saved)) process.env[name] = value;
});

// The jobs a test's runner starts run at the suite's own priority, and no
// test reads this Mac's real runner.json for it (background.ts). A test
// that checks a priority sets its own. check.sh says the same; this covers
// a deploy's npm test too (Codex's review, 11 Nov).
process.env.THREADBEAR_JOB_PRIORITY = 'normal';

// Windows' clicks-only rule off (platform.ts, clicksOnly): most patch and
// Claude trust tests check what the follow lets run by itself, which is
// what runs once the rule goes. clicks-only.test.ts turns it on.
process.env.THREADBEAR_CLICKS_ONLY = '0';

// check.sh's pass records (scripts/check-cache.mjs): a test's run of
// check.sh never reads or writes the real ones, whatever folder the run
// that started the tests named, nor runs fresh because that run did.
delete process.env.THREADBEAR_CHECK_PASSES;
delete process.env.THREADBEAR_CHECK_FRESH;

// A folder on PATH whose gh or git is a script, not the program: a shim that
// wraps it, such as an allowlist for agent shells (David's ~/bin/shims, 2 Dec
// 2026). Patch trust follows a script standing in for gh or git and refuses
// it when its own folder is on PATH, so the tests that check which patch
// commands go through failed on that Mac alone. They run with the real gh
// and git, as on a check host.
const wrapsGitOrGh = (dir: string): boolean =>
  ['gh', 'git'].some((name) => {
    try {
      const fd = fs.openSync(path.join(dir, name), 'r');
      try {
        const head = Buffer.alloc(2);
        return fs.readSync(fd, head, 0, 2, 0) === 2 && head.toString() === '#!';
      } finally {
        fs.closeSync(fd);
      }
    } catch {
      return false;
    }
  });
// Not a folder in the temp area: that's a test's own stand-in git, put
// first on PATH on purpose (run-test-files.test.ts, 16 Dec 2026).
const real = (p: string): string => {
  try {
    return fs.realpathSync(p);
  } catch {
    return path.resolve(p);
  }
};
const temps = [os.tmpdir(), '/tmp', '/var/folders'].map(real);
const inTemp = (dir: string): boolean => temps.some((t) => (real(dir) + path.sep).startsWith(t + path.sep));
if (process.platform !== 'win32') {
  process.env.PATH = (process.env.PATH ?? '').split(path.delimiter).filter((p) => !p || !path.isAbsolute(p) || inTemp(p) || !wrapsGitOrGh(p)).join(path.delimiter);
}
