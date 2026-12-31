// The offer to run a landing's check on this machine when no check host can be
// reached (docs/thread-worktrees.md). Asked, never done by itself: the check
// hosts are there to keep that work off this machine. In a terminal it's a
// y/N question; a thread below Full access gets a second approval card
// (runner/worktrees.ts, requestLand); anyone else is told of `tb land --here`.
import readline from 'node:readline/promises';
import { CHECK_HOSTS_OFFLINE, landLimits } from './worktrees.ts';

// Set by the tb that will ask, for the landing it starts: somebody is there to
// answer, so it gives up on the hosts after a retry or two, not 15 minutes.
export const OFFER_ENV = 'THREADBEAR_LAND_OFFER_HERE';
export const OFFER_AFTER_MS = 45_000;

// A machine that usually sends its checks away is slower than one with no
// check host set (land-machine.ts, CHECK_HERE_MAX_MS): 53 min for the unit
// tests alone on an Intel Mac.
export const HERE_MAX_MS = 2 * 3600_000;

// In the landing's own process, before it starts.
export function setLandWhere(here: boolean, env: NodeJS.ProcessEnv = process.env): void {
  if (here) {
    env.THREADBEAR_CHECK_HOST = ''; // set and empty: no host (check.sh)
    landLimits.checkHereMaxMs = HERE_MAX_MS;
  } else if (env[OFFER_ENV]) landLimits.offlineMaxMs = OFFER_AFTER_MS;
}

// Runs the landing, and once more with --here if no host could be reached and
// the person at the terminal says yes. `ask` is undefined with nobody there.
export async function landOffering(run: (here: boolean) => Promise<number>, ask: (() => Promise<boolean>) | undefined): Promise<number> {
  const code = await run(false);
  if (code !== CHECK_HOSTS_OFFLINE || !ask || !(await ask())) return code;
  return run(true);
}

export async function askHere(hosts: string[]): Promise<boolean> {
  // On stderr, and only stdin has to be a terminal: output is often piped to tee.
  const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
  const gone = new AbortController();
  rl.once('close', () => gone.abort());
  rl.once('SIGINT', () => rl.close());
  try {
    const said = await rl.question(`\n${hosts.join(', ') || 'The check host'} can't be reached. Run the whole check on this machine instead? It can take an hour or more, so keep it plugged in. [y/N] `, { signal: gone.signal });
    return /^y(es)?$/i.test(said.trim());
  } catch {
    return false; // Ctrl-C or Ctrl-D: no
  } finally {
    rl.close();
  }
}
