// A copy of its repo for each thread the main Mac starts on the owner's cloud
// runner (docs/protocol/cloud-start.md): cloned in a moment from the one in
// ~/work, its files' history shared with that by hard links, and pointed at
// the real origin. cloud-folders.ts decides when. This is the git side, and
// the list of which thread each folder was made for.
//
// A copy goes once its thread is archived or deleted, but never with work in
// it that origin hasn't got, as origin itself says then. One brought back is
// made again in the same place, where its session looks for it.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { atomicWriteFileSync } from './fsutil.ts';
import { untrustedGit } from './safe-git.ts';
import { repoTop } from './move-git.ts';
import { landedOnMain, listCheckouts, realpath, worktreeRemovable } from './worktrees.ts';

export type Copy = {
  dir: string;
  // The copy it's made from, for where a thread moved here should go instead.
  base: string;
  origin: string;
  // The branch it was asked to start on.
  branch: string;
  // What its thread was told of how it starts.
  note?: string;
  // When its thread last asked for it, or it was last looked at to go.
  at: number;
  // The branch it was on when it went.
  left?: string;
};

type Fetch = (dir: string, from: string, refspecs: string[]) => Promise<{ ok: boolean; stderr: string }>;

// Origin's own branches and tags, asked for just before a copy goes. Not the
// ones the thread's fetches left, which a branch deleted since is still in.
const ASKED = 'refs/threadbear/origin';
// Marks a copy, so none is ever taken for the one others are made from.
const MARK = 'threadbear.copyOf';
// A slow answer keeps the copy for now: others wait behind this.
const ASK_MS = 60_000;

export const fetchFrom: Fetch = (dir, from, refspecs) => untrustedGit(dir, ['fetch', '--quiet', '--prune', '--no-tags', from, ...refspecs], { network: 'remote', timeoutMs: ASK_MS });

const inside = (dir: string, top: string) => dir === top || dir.startsWith(top + path.sep);

async function git(dir: string, ...args: string[]): Promise<string | undefined> {
  const r = await untrustedGit(dir, args);
  return r.ok ? r.stdout.trim() : undefined;
}

async function must(dir: string, args: string[], network?: 'remote'): Promise<void> {
  const r = await untrustedGit(dir, args, network ? { network } : {});
  if (!r.ok) throw new Error(`Cloud couldn't make this thread's copy of the repo: ${r.stderr.split('\n').find((l) => l.trim())?.replace(/^(fatal|error): /, '') ?? 'git failed'}`);
}

export const isCopy = async (dir: string): Promise<boolean> => Boolean(await git(dir, 'config', '--local', '--get', MARK));

/**
 * A clone of `base` at `dir`, as origin was when `base` last fetched it: only
 * origin's branches and tags, never `base`'s own. It starts on the first of
 * `branches` that origin has, else its default. The branch it's on, if any.
 */
export async function makeCopy(p: { base: string; dir: string; scratch: string; origin: string; branches: string[] }): Promise<string | undefined> {
  fs.rmSync(p.scratch, { recursive: true, force: true });
  fs.mkdirSync(p.scratch, { recursive: true });
  const tmp = path.join(p.scratch, crypto.randomBytes(4).toString('hex'));
  try {
    await must(p.scratch, ['clone', '--quiet', '--local', '--no-checkout', '--no-tags', '--', p.base, tmp], 'remote');
    const origins = 'refs/remotes/origin/';
    // It points at one of the branches about to change, which a fetch would write through.
    if (await git(tmp, 'symbolic-ref', '--quiet', `${origins}HEAD`)) await must(tmp, ['symbolic-ref', '--delete', `${origins}HEAD`]);
    // The clone takes `base`'s own branches for origin's: those go, and the real ones come.
    await must(tmp, ['fetch', '--quiet', '--prune', '--no-tags', p.base, `+${origins}*:${origins}*`, '+refs/tags/*:refs/tags/*'], 'remote');
    await must(tmp, ['remote', 'set-url', 'origin', p.origin]);
    await must(tmp, ['config', '--local', '--unset-all', 'remote.origin.tagOpt']);
    await must(tmp, ['config', '--local', MARK, p.base]);
    const has = async (branch: string) => !branch.startsWith('-') && Boolean(await git(tmp, 'rev-parse', '--verify', '--quiet', `${origins}${branch}^{commit}`));
    const said = (await git(p.base, 'symbolic-ref', '--quiet', `${origins}HEAD`))?.slice(origins.length);
    let on: string | undefined;
    for (const branch of [...p.branches, said, 'main', 'master']) if (!on && branch && branch !== 'HEAD' && (await has(branch))) on = branch;
    if (on) {
      await must(tmp, ['checkout', '--quiet', '-B', on, '--track', `${origins}${on}`]);
      if (await has(said ?? on)) await must(tmp, ['symbolic-ref', `${origins}HEAD`, `${origins}${said ?? on}`]);
    }
    for (const ref of ((await git(tmp, 'for-each-ref', '--format=%(refname)', 'refs/heads')) ?? '').split('\n')) if (ref && ref !== `refs/heads/${on}`) await must(tmp, ['update-ref', '-d', ref]);
    fs.renameSync(tmp, p.dir);
    return on;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

/** Why a copy has to stay, or undefined when origin has everything in it. */
export async function whyKept(copy: Copy, fetch: Fetch = fetchFrom): Promise<string | undefined> {
  const { dir } = copy;
  const unsaved = async () => {
    const no = await worktreeRemovable(dir);
    return no && (/submodule/.test(no) ? 'it has submodules checked out' : /^(git )?couldn't/.test(no) ? "git couldn't read it" : "it has changes that aren't committed");
  };
  // With its `.git` gone, git would answer for a repo around it.
  const top = await repoTop(dir);
  if (!top || realpath(top) !== dir) return "git couldn't read it";
  // First, as it needs no network.
  const now = await unsaved();
  if (now) return now;
  // `git status` leaves out changes to files an agent told it to.
  const files = await git(dir, 'ls-files', '-v');
  if (files === undefined || files.split('\n').some((l) => /^[a-zS] /.test(l))) return 'git was told to overlook changes to some of its files';
  const checkouts = await listCheckouts(dir);
  if (checkouts?.length !== 1) return 'it has a git worktree of its own';
  const asked = await fetch(dir, copy.origin, [`+refs/heads/*:${ASKED}/heads/*`, `+refs/tags/*:${ASKED}/tags/*`]);
  if (!asked.ok) return "Cloud couldn't ask origin what it has";
  const listed = await git(dir, 'for-each-ref', '--format=%(objectname) %(refname)');
  const head = await git(dir, 'rev-parse', '--verify', '--quiet', 'HEAD');
  if (listed === undefined || !head) return "git couldn't read it";
  const refs = listed.split('\n').filter(Boolean).map((l) => ({ id: l.slice(0, l.indexOf(' ')), name: l.slice(l.indexOf(' ') + 1) }));
  if (refs.some((r) => r.name === 'refs/stash')) return 'it has stashed changes';
  const theirs = new Map(refs.map((r) => [r.name, r.id]));
  // Its own: not what a remote had, nor a tag that's on origin as it is here.
  const own = refs.filter((r) => !r.name.startsWith('refs/remotes/') && !r.name.startsWith(`${ASKED}/`) && !(r.name.startsWith('refs/tags/') && theirs.get(`${ASKED}/${r.name.slice('refs/'.length)}`) === r.id));
  for (const id of new Set([head, ...own.map((r) => r.id)])) {
    // A tag can name something other than a commit, which rev-list passes over.
    if (!(await git(dir, 'rev-parse', '--verify', '--quiet', `${id}^{commit}`))) return "it has a tag that isn't on origin";
    const ahead = await git(dir, 'rev-list', '--count', '--max-count=1', id, '--not', `--glob=${ASKED}`);
    if (ahead === '0') continue;
    // Merged there under another id (a squash), as for a worktree (cleanUpWorktree).
    if (ahead === undefined || !(await landedOnMain(dir, id, `${ASKED}/heads/${copy.branch}`))) return "it has commits that aren't on origin";
  }
  // Again, right before it goes.
  return unsaved();
}

/** Which thread each copy was made for, kept on disk. A copy's folder may have gone: its entry stays for as long as its thread. */
export class CopyList {
  private file: string;
  constructor(file: string) {
    this.file = file;
  }

  all(): Record<string, Copy> {
    try {
      return JSON.parse(fs.readFileSync(this.file, 'utf8')) as Record<string, Copy>;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return {};
      throw e;
    }
  }

  set(threadId: string, copy: Copy | undefined): void {
    const { [threadId]: _was, ...rest } = this.all();
    atomicWriteFileSync(this.file, JSON.stringify(copy ? { ...rest, [threadId]: copy } : rest, null, 2) + '\n', 0o600);
  }

  /** The copy a folder is in, there or gone. */
  holding(dir: string): { threadId: string; copy: Copy; there: boolean } | undefined {
    const at = realpath(dir);
    const found = Object.entries(this.all()).find(([, c]) => inside(at, c.dir));
    return found && { threadId: found[0], copy: found[1], there: fs.existsSync(found[1].dir) };
  }
}
