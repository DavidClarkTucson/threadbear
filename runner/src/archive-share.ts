// Sending this computer's threads to the user's Convex, so agents on their
// other computers can search them: part of thread search (the archiveSearch
// experiment), by itself while sync is connected.
//
// From 24 to 29 Dec 2026 it was a switch of its own, `archiveShare` in
// runner.json, and off for anyone who turned thread search on then. Off there
// still means not to send (keptHere), so no update starts it.
import fs from 'node:fs';
import path from 'node:path';
import { atomicWriteFileSync } from './fsutil.ts';
import { peekRunnerJson, type RunnerJson } from './config.ts';
import { openSqlite } from './sqlite.ts';

const OLD_SWITCH = 'archiveShare';
const SEARCH = 'archiveSearch';
export const KEPT_HERE = "sending them was switched off here while it had a switch of its own, and stays off till you turn Thread search off and on again in Settings > Advanced > Experiments; then it sends them, masked, to your own Convex";

/** Whether the old switch was left off here. One there that isn't true, whatever it is, is off. */
export function keptHere(home: string): boolean {
  const said = peekRunnerJson(home).experiments;
  return said !== undefined && Object.hasOwn(said, OLD_SWITCH) && said[OLD_SWITCH] !== true;
}

/**
 * `experiments` after a change of the user's: thread search turned on sends
 * from then on, whatever the old switch said. Where that's there it becomes
 * true rather than going, as a runner of those days, gone back to, takes one
 * that's missing for threads shared all along, and wouldn't look through what
 * was sent before it's found again.
 */
export function turnedOn(was: RunnerJson['experiments'], now: NonNullable<RunnerJson['experiments']>): NonNullable<RunnerJson['experiments']> {
  return was?.[SEARCH] !== true && now[SEARCH] === true && Object.hasOwn(now, OLD_SWITCH) ? { ...now, [OLD_SWITCH]: true } : now;
}

/** Who asks for something only the user may: they do, by the app or a terminal of their own, and nothing a thread or the runner itself started. */
// `conn`: the connection it's asked over.
export type AskedBy = { user: boolean; conn?: number };

// `off`: the `at` Convex gave as it was told this computer doesn't share (null: it has nothing of it).
type Noted = 'none' | 'on' | 'held' | 'telling' | { off: number | null };

/**
 * What Convex was last told of whether this computer shares its threads: a
 * file beside the index, over however many restarts.
 * - none: nothing was ever sent, so Convex is never asked anything;
 * - held: sharing is on, from before the first of it is sent, and it hasn't
 *   been said yet, as a secret learned while it was off may still be there;
 * - on: said, so Convex must be told once it's off;
 * - telling: switched off, and Convex hasn't answered that it knows;
 * - off: it was told. An older runner, gone back to, sends without knowing
 *   of this file, but what it says moves Convex's `at` on from the one here.
 */
export class ShareNote {
  private file: string;
  private noted: Noted;

  constructor(home: string) {
    this.file = path.join(home, 'archive-search', 'shared');
    this.noted = this.read();
  }

  private read(): Noted {
    let text: string;
    try {
      text = fs.readFileSync(this.file, 'utf8');
    } catch (e) {
      return (e as NodeJS.ErrnoException).code === 'ENOENT' ? 'none' : 'on';
    }
    if (text === 'held' || text === 'telling') return text;
    const at = /^off (\d+|-)$/.exec(text)?.[1];
    return at === undefined ? 'on' : { off: at === '-' ? null : Number(at) };
  }

  private write(noted: 'on' | 'held' | 'telling' | { off: number | null }): void {
    if (JSON.stringify(noted) === JSON.stringify(this.noted)) return;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    atomicWriteFileSync(this.file, typeof noted === 'string' ? noted : `off ${noted.off ?? '-'}`);
    this.noted = noted;
  }

  /** Whether Convex may let others find text of this computer's. */
  has(): boolean {
    return typeof this.noted === 'string' && this.noted !== 'none';
  }

  /** Whether it was ever written. */
  none(): boolean {
    return this.noted === 'none';
  }

  /** The `at` of the word that it's off, if that was the last. */
  offAt(): number | undefined {
    return typeof this.noted === 'object' ? (this.noted.off ?? undefined) : undefined;
  }

  /** Whether nothing may be said of what it holds before all of it was looked at. */
  held(): boolean {
    return this.noted === 'held';
  }

  // Sharing is on, before anything is sent: held, unless it has been on all
  // along (`on`, or still held). Any switch off seen since noted something
  // else (leave, off), or `again` says so, if that couldn't be. Throws when it can't be kept: nothing is sent then.
  add(again = false): void {
    if (again || this.noted !== 'on') this.write('held');
  }

  /** It's said to be shared: after a look that found all of it made sure of. */
  tell(): void {
    this.write('on');
  }

  /** It's switched off, and Convex may still have it as shared. */
  leave(): void {
    this.write('telling');
  }

  // One that can't be written is told of again at the next start.
  off(at: number | undefined): void {
    this.write({ off: at ?? null });
  }
}

/**
 * Whether anything of this computer's was ever sent, by its index, when
 * nothing else says: an older runner notes nothing. Read here, as with
 * search off no worker has it open. One that can't be read may have: Convex
 * says so itself, and writes nothing down if it has nothing.
 */
export function sentBefore(dbFile: string): boolean {
  if (!fs.existsSync(dbFile)) return false;
  let db: ReturnType<typeof openSqlite> | undefined;
  try {
    db = openSqlite(dbFile, { readOnly: true });
    return db.prepare('SELECT 1 AS x FROM threads WHERE sent >= 0 LIMIT 1').get() !== undefined || db.prepare('SELECT 1 AS x FROM confirmed WHERE through >= 0 LIMIT 1').get() !== undefined;
  } catch {
    return true;
  } finally {
    db?.close();
  }
}
