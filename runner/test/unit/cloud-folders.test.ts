// Cloud getting a repo and a login ready for a thread the main Mac starts
// there (src/cloud-folders.ts), with real git. A folder here stands in for
// GitHub, only for the clone and the fetch.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CloudFolders, repoName, type CloudFoldersDeps } from '../../src/cloud-folders.ts';
import { fetchFrom } from '../../src/cloud-copies.ts';
import type { Account } from '../../src/protocol.ts';
import { makeHarness } from '../helpers/fakes.ts';

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tb-cloud-folders-')));
const hub = path.join(root, 'hub');
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const at = (origin: string) => path.join(hub, new URL(origin).pathname.replace(/\.git$/, ''));
const network: Pick<CloudFoldersDeps, 'clone' | 'fetch'> = {
  clone: async (url, to) => {
    if (!fs.existsSync(at(url))) return { ok: false, reason: `Couldn't clone ${url}: could not read Username for 'https://github.com': terminal prompts disabled` };
    git(root, 'clone', '-q', at(url), to);
    git(to, 'remote', 'set-url', 'origin', url);
    return { ok: true };
  },
  // The real one, from the folder that stands in for that address.
  fetch: (dir, from, refs, ms) => fetchFrom(dir, at(from), refs, ms),
};

const ACCOUNTS = [
  { id: 'claude-main', provider: 'claude', title: '', configDir: '', email: 'Me@example.com' },
  { id: 'claude-2', provider: 'claude', title: '', configDir: '', email: 'two@example.com', signedOut: true },
] as unknown as Account[];
const LOGINS = [{ provider: 'claude', email: 'me@example.com' }];
const REPO = { origin: 'https://github.com/me/app', subfolder: 'web', baseBranch: 'main' };

let n = 0;
const SLOW = 100_000;
function make(over: Partial<CloudFoldersDeps> = {}) {
  const name = `case${++n}`;
  const bare = path.join(hub, 'me', 'app');
  fs.rmSync(hub, { recursive: true, force: true });
  fs.mkdirSync(bare, { recursive: true });
  git(bare, 'init', '-q', '--bare', '-b', 'main');
  const mac = path.join(root, `${name}-mac`);
  execFileSync('git', ['init', '-q', '-b', 'main', mac]);
  const push = (file: string, branch = 'main') => {
    if (branch !== git(mac, 'branch', '--show-current')) git(mac, 'checkout', '-q', '-B', branch);
    fs.mkdirSync(path.join(mac, 'web'), { recursive: true });
    fs.writeFileSync(path.join(mac, 'web', file), 'x');
    git(mac, 'add', '.');
    git(mac, 'commit', '-q', '-m', file);
    git(mac, 'push', '-q', bare, `HEAD:${branch}`);
  };
  const link = (name: string, to: string) => {
    fs.symlinkSync(to, path.join(mac, name));
    push(`beside-${name}`);
  };
  push('one');
  const work = path.join(root, `${name}-work`);
  const deps: CloudFoldersDeps = { work, scratch: path.join(root, `${name}-cloning`), now: () => Date.now(), accounts: () => ACCOUNTS, pick: (a) => a[0]?.id, folders: () => [], gitHubLogin: async () => undefined, worktrees: async () => false, file: path.join(root, `${name}-copies.json`), saved: path.join(root, `${name}-removed`), uses: () => undefined, thread: () => 'open', ...network, ...over };
  // However slow git is on a busy machine.
  const cloud = new CloudFolders(deps, SLOW);
  return { cloud, deps, work, push, link, app: path.join(work, 'app') };
}

test('a repo is cloned once, and brought up to date for the next thread', async () => {
  const s = make();
  assert.deepEqual(await s.cloud.prepare({ repo: REPO, logins: LOGINS }), { state: 'ready', cwd: path.join(s.app, 'web'), accountId: 'claude-main' });
  assert.equal(s.cloud.busy(), false);
  s.push('two');
  assert.equal((await s.cloud.prepare({ repo: { ...REPO, origin: 'https://github.com/me/app.git' }, logins: LOGINS })).state, 'ready');
  assert.deepEqual(fs.readdirSync(s.work), ['app']);
  assert.ok(fs.existsSync(path.join(s.app, 'web', 'two')));
});

test('it goes to the branch asked for, unless that would move work of its own', async () => {
  const s = make();
  s.push('extra', 'feature');
  let time = 0;
  s.cloud = new CloudFolders({ ...s.deps, now: () => time }, SLOW);
  const go = async (repo: Partial<typeof REPO>) => (await s.cloud.prepare({ repo: { ...REPO, ...repo }, logins: LOGINS })) as { cwd: string; note?: string };
  const later = () => (time += 10 * 60_000);
  assert.equal((await go({ baseBranch: 'feature' })).note, undefined);
  assert.equal(git(s.app, 'branch', '--show-current'), 'feature');
  assert.match((await go({})).note!, /another thread there is using/, 'the first one may not have started yet');
  later();
  assert.match((await go({ baseBranch: 'gone' })).note!, /gone isn't on origin, so this started on feature/);
  fs.writeFileSync(path.join(s.app, 'web', 'mine'), 'x');
  assert.match((await go({})).note!, /changes of its own on feature/);
  git(s.app, 'add', '.');
  git(s.app, 'commit', '-q', '-m', 'mine');
  later();
  assert.match((await go({})).note!, /with commits origin doesn't have/);
  assert.equal(git(s.app, 'branch', '--show-current'), 'feature');
  const shared = new CloudFolders({ ...s.deps, folders: () => [{ cwd: path.join(s.app, 'web'), busy: false }] }, SLOW);
  git(s.app, 'reset', '-q', '--hard', 'origin/feature');
  assert.match(((await shared.prepare({ repo: REPO, logins: LOGINS })) as { note: string }).note, /another thread there is using/);
  const out = await go({ subfolder: '../..' });
  assert.equal(out.cwd, s.app, 'never outside the repo');
  assert.match(out.note!, /started at the top/);
});

test("files don't change under a thread at work, and only this makes and clears its own folders", async () => {
  let busy = true;
  const s = make();
  s.cloud = new CloudFolders({ ...s.deps, folders: () => [{ cwd: s.app, busy }] }, SLOW);
  await s.cloud.prepare({ repo: REPO, logins: LOGINS });
  const notes = path.join(s.work, '.cloning-notes');
  fs.mkdirSync(notes);
  s.push('two');
  assert.match(((await s.cloud.prepare({ repo: REPO, logins: LOGINS })) as { note: string }).note, /at work in this folder/);
  assert.equal(fs.existsSync(path.join(s.app, 'web', 'two')), false);
  busy = false;
  assert.equal(((await s.cloud.prepare({ repo: REPO, logins: LOGINS })) as { note?: string }).note, undefined);
  assert.ok(fs.existsSync(path.join(s.app, 'web', 'two')));
  await s.cloud.prepare({ repo: { ...REPO, origin: 'https://github.com/me/other' }, logins: LOGINS });
  assert.ok(fs.existsSync(notes));
});

test('a repo GitHub will not show asks for a sign-in, or says who cannot see it', async () => {
  const s = make();
  const repo = { ...REPO, origin: 'https://github.com/me/secret' };
  assert.deepEqual(await s.cloud.prepare({ repo, logins: LOGINS }), { state: 'github', repo: 'me/secret' });
  const signedIn = make({ gitHubLogin: async () => 'octo' });
  const r = (await signedIn.cloud.prepare({ repo, logins: LOGINS })) as { state: string; message: string };
  assert.equal(r.state, 'failed');
  assert.match(r.message, /no me\/secret, or that octo can't see it/);
  assert.deepEqual(fs.readdirSync(signedIn.work), [], 'nothing half cloned');
});

test('only a login named that works here, and no repo starts in the work folder', async () => {
  const s = make();
  assert.deepEqual(await s.cloud.prepare({ logins: LOGINS }), { state: 'ready', cwd: s.work, accountId: 'claude-main' });
  for (const logins of [[], [{ provider: 'claude', email: 'two@example.com' }], [{ provider: 'codex', email: 'me@example.com' }]]) assert.deepEqual(await s.cloud.prepare({ logins }), { state: 'noLogin' });
});

test('a slow clone answers that it is still going', async () => {
  const s = make();
  let clones = 0;
  const slow = new CloudFolders({ ...s.deps, clone: (...a) => (clones++, network.clone!(...a)) }, 0);
  assert.deepEqual(await slow.prepare({ repo: REPO, logins: LOGINS }), { state: 'working' });
  assert.equal(slow.busy(), true);
  while (slow.busy()) await new Promise((done) => setTimeout(done, 5));
  // What it came to is there for the next ask, rather than begun again.
  assert.equal((await slow.prepare({ repo: REPO, logins: LOGINS })).state, 'ready');
  assert.equal(clones, 1);
  assert.equal(repoName('https://github.com/me/app.git'), 'me/app');
  assert.equal(repoName('https://gitlab.com/me/app/'), 'gitlab.com/me/app');
});

// ---- a copy for each thread

const ID = '3b241101-e2bb-4255-8caf-4136c566a962';
const OTHER = '9c858901-8a57-4791-81fe-4c455b099bc9';
const keptBy = (left?: object) => (left && 'kept' in left ? String(left.kept) : 'it went');
type Ready = { state: string; cwd: string; note?: string };
const ask = async (cloud: CloudFolders, id: string, repo: Partial<typeof REPO> = {}) => (await cloud.prepare({ id, repo: { ...REPO, ...repo }, logins: LOGINS })) as Ready;
const topOf = (r: Ready) => git(r.cwd, 'rev-parse', '--show-toplevel');
const commit = (dir: string, file: string) => {
  fs.writeFileSync(path.join(dir, file), file);
  git(dir, 'add', '.');
  git(dir, 'commit', '-q', '-m', file);
};

test('each thread gets a copy of its own, and the same one when asked again', async () => {
  const s = make();
  const [a, b] = await Promise.all([ask(s.cloud, ID), ask(s.cloud, OTHER)]);
  assert.deepEqual([a.cwd, b.cwd], [path.join(`${s.app}-3b241101`, 'web'), path.join(`${s.app}-9c858901`, 'web')]);
  assert.deepEqual([a.note, git(a.cwd, 'status', '--porcelain'), git(a.cwd, 'branch', '--show-current')], [undefined, '', 'main']);
  assert.equal(git(a.cwd, 'config', 'remote.origin.url'), REPO.origin);
  assert.equal(git(a.cwd, 'rev-parse', '--abbrev-ref', 'main@{upstream}'), 'origin/main');
  commit(a.cwd, 'mine');
  s.push('two');
  // After a restart too, and what the thread did there since is left alone.
  assert.equal((await ask(new CloudFolders(s.deps, SLOW), ID)).cwd, a.cwd);
  assert.ok(fs.existsSync(path.join(a.cwd, 'mine')) && !fs.existsSync(path.join(a.cwd, 'two')));
  // Another is made from the first of them all, never from a thread's.
  fs.rmSync(s.app, { recursive: true });
  const c = await ask(s.cloud, '00000000-0000-4000-8000-000000000000');
  assert.ok(fs.existsSync(path.join(c.cwd, 'two')) && !fs.existsSync(path.join(c.cwd, 'mine')));
  assert.equal(git(s.app, 'config', '--default', '', 'threadbear.copyOf'), '');
});

test("a copy has origin's branches and none of the shared one's own, and says when it isn't on the one asked for", async () => {
  const s = make();
  s.push('extra', 'feature');
  await s.cloud.prepare({ repo: REPO, logins: LOGINS });
  git(s.app, 'checkout', '-q', '-b', 'private');
  commit(s.app, 'secret');
  fs.writeFileSync(path.join(s.app, 'half'), 'x');
  const a = await ask(s.cloud, ID, { baseBranch: 'feature' });
  assert.equal(a.note, undefined);
  assert.deepEqual(git(a.cwd, 'for-each-ref', '--format=%(refname)').split('\n'), ['refs/heads/feature', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/feature', 'refs/remotes/origin/main']);
  assert.ok(!fs.existsSync(path.join(topOf(a), 'half')));
  assert.equal((await ask(s.cloud, OTHER, { baseBranch: 'private' })).note, "private isn't on origin, so this started on main.");
  assert.deepEqual([git(s.app, 'branch', '--show-current'), fs.existsSync(path.join(s.app, 'half'))], ['private', true], "the shared one's work stays as it is");
});

test('with no id, or a repo that gives threads worktrees, they share the one copy', async () => {
  const s = make({ worktrees: async () => true });
  assert.equal((await ask(s.cloud, ID)).cwd, path.join(s.app, 'web'));
  assert.deepEqual([fs.readdirSync(s.work), s.cloud.copyAt(s.app)], [['app'], undefined]);
  // Only its own branch says so.
  const late = make({ worktrees: async (dir) => dir.includes('app-') });
  assert.equal((await ask(late.cloud, ID)).cwd, path.join(late.app, 'web'));
  assert.deepEqual(fs.readdirSync(late.work), ['app']);
});

test("a copy goes when origin has everything in it, and never with anything origin hasn't got", async () => {
  const s = make();
  git(at(REPO.origin), 'tag', 'nightly', 'main');
  const pushed = (dir: string, ...what: string[]) => git(dir, 'push', '-q', at(REPO.origin), ...what);
  const ignore = (d: string) => (fs.mkdirSync(path.join(d, '.git', 'info'), { recursive: true }), fs.writeFileSync(path.join(d, '.git', 'info', 'exclude'), 'deps\n'), fs.mkdirSync(path.join(d, 'deps')), fs.writeFileSync(path.join(d, 'deps', 'a'), 'x'));
  const cases: [string, (dir: string) => void, RegExp | undefined][] = [
    ['nothing done', () => {}, undefined],
    ['ignored files only', ignore, undefined],
    ['an edit', (d) => fs.writeFileSync(path.join(d, 'web', 'one'), 'edited'), /aren't committed/],
    ['a new file', (d) => fs.writeFileSync(path.join(d, 'new'), 'x'), /aren't committed/],
    ['a new file git was told not to show', (d) => (git(d, 'config', 'status.showUntrackedFiles', 'no'), fs.writeFileSync(path.join(d, 'new'), 'x')), /aren't committed/],
    ['an edit git was told to overlook', (d) => (git(d, 'update-index', '--assume-unchanged', 'web/one'), fs.writeFileSync(path.join(d, 'web', 'one'), 'edited')), /overlook/],
    ['a commit', (d) => commit(d, 'c1'), /commits that aren't on origin/],
    ['a commit on another branch', (d) => (git(d, 'checkout', '-q', '-b', 'side'), commit(d, 'c2'), git(d, 'checkout', '-q', 'main')), /commits that aren't/],
    ['a commit on no branch', (d) => (git(d, 'checkout', '-q', '--detach'), commit(d, 'c3')), /commits that aren't/],
    ['a commit only its own remote branch says is pushed', (d) => (commit(d, 'c4'), git(d, 'update-ref', 'refs/remotes/origin/main', 'HEAD')), /commits that aren't/],
    ['a commit only a tag has, in a repo set to prune its tags', (d) => (git(d, 'config', 'fetch.pruneTags', 'true'), git(d, 'config', 'remote.origin.pruneTags', 'true'), git(d, 'config', '--add', 'remote.origin.fetch', '+refs/tags/*:refs/tags/*'), git(d, 'checkout', '-q', '--detach'), commit(d, 'c5'), git(d, 'tag', 'keep'), git(d, 'checkout', '-q', 'main')), /tag that isn't/],
    ['a tag on a pushed commit', (d) => git(d, 'tag', '-a', 'v9', '-m', 'notes'), /tag that isn't/],
    ['a pushed tag', (d) => (git(d, 'tag', '-a', 'v1', '-m', 'notes'), pushed(d, 'v1')), undefined],
    ['a tag origin has moved since', () => git(at(REPO.origin), 'tag', '-f', '-a', 'nightly', '-m', 'newer', 'main'), undefined],
    ['a tag moved since', (d) => git(d, 'tag', '-f', 'v1', 'HEAD'), /tag that isn't/],
    ['files in the folder of a submodule nobody checked out', (d) => (git(d, 'update-index', '--add', '--cacheinfo', `160000,${git(d, 'rev-parse', 'HEAD')},lib`), git(d, 'commit', '-q', '-m', 'sub'), pushed(d, 'HEAD:sub'), fs.mkdirSync(path.join(d, 'lib'), { recursive: true }), fs.writeFileSync(path.join(d, 'lib', 'mine'), 'x')), /folder of a submodule/],
    ['a submodule nobody touched', (d) => (git(d, 'fetch', '-q', at(REPO.origin), 'sub'), git(d, 'checkout', '-q', 'FETCH_HEAD')), undefined],
    ['a repo in a folder git ignores', (d) => (ignore(d), execFileSync('git', ['init', '-q', path.join(d, 'deps', 'theirs')])), /another git repo/],
    ['a repo made in a tracked folder', (d) => execFileSync('git', ['init', '-q', path.join(d, 'web')]), /another git repo/],
    ['a file added in one commit and taken out in the next', (d) => (git(d, 'checkout', '-q', '-b', 'there-and-back'), commit(d, 'secret'), git(d, 'rm', '-q', 'secret'), git(d, 'commit', '-q', '-m', 'out')), undefined],
    ['a tag of a file', (d) => (fs.writeFileSync(path.join(d, '.git', 'x'), 'x'), git(d, 'tag', 'blob', git(d, 'hash-object', '-w', '.git/x'))), /tag that isn't/],
    ['no repo any more', (d) => fs.rmSync(path.join(d, '.git'), { recursive: true }), /couldn't read/],
    ['a stash', (d) => (fs.writeFileSync(path.join(d, 'web', 'one'), 'edited'), git(d, 'stash', '-q')), /stashed/],
    ['a worktree made from it', (d) => git(d, 'worktree', 'add', '-q', '--detach', `${d}-wt`), /worktree of its own/],
    ['a pushed branch', (d) => (git(d, 'checkout', '-q', '-b', 'done'), commit(d, 'c6'), pushed(d, 'done')), undefined],
    ['a branch pushed, then deleted there', (d) => (git(d, 'checkout', '-q', '-b', 'dropped'), commit(d, 'c7'), git(d, 'update-ref', 'refs/remotes/origin/dropped', 'HEAD')), /commits that aren't/],
    ...(['one', 'two'] as const).map((n): [string, (d: string) => void, RegExp | undefined] => [`a branch of ${n} squashed into main`, (d) => {
      git(d, 'checkout', '-q', '-b', `squashed-${n}`);
      commit(d, `${n}1`);
      if (n === 'two') commit(d, `${n}2`);
      git(d, 'checkout', '-q', '--detach', 'origin/main');
      git(d, 'merge', '-q', '--squash', `squashed-${n}`);
      git(d, 'commit', '-q', '-m', 'both');
      pushed(d, 'HEAD:main');
      git(d, 'checkout', '-q', `squashed-${n}`);
    }, undefined]),
  ];
  let i = 0;
  for (const [what, work, why] of cases) {
    const id = `${String(++i).padStart(8, '0')}-0000-4000-8000-000000000000`;
    const dir = topOf(await ask(s.cloud, id));
    work(dir);
    const left = await s.cloud.leave(id, dir);
    if (why) assert.match(keptBy(left), why, what);
    else assert.equal(keptBy(left), 'it went', what);
    assert.equal(fs.existsSync(dir), Boolean(why), what);
  }
  assert.ok(fs.existsSync(path.join(s.app, 'web', 'one')), 'the one they come from never goes');
  assert.equal(await s.cloud.leave(ID, path.join(s.app, 'web')), undefined);
});

test('a copy stays while origin cannot be asked, or another thread is using it, and whatever changed as it was looked at', async () => {
  const s = make();
  const a = await ask(s.cloud, ID);
  const top = topOf(a);
  const leave = async (over: Partial<CloudFoldersDeps>) => keptBy(await new CloudFolders({ ...s.deps, ...over }, SLOW).leave(ID, a.cwd));
  const during = (f: () => void): Partial<CloudFoldersDeps> => ({ fetch: (...x) => (f(), network.fetch!(...x)) });
  assert.match(await leave({ fetch: async () => ({ ok: false, code: 1, stdout: '', stderr: 'no network' }) }), /couldn't ask origin/);
  let there: 'working' | undefined;
  const uses = (dir: string, except?: string) => (assert.deepEqual([dir, except], [top, ID]), there);
  assert.match(await leave({ uses, ...during(() => (there = 'working')) }), /another thread/);
  assert.match(await leave({ uses }), /another thread/);
  // Each check again after that: a stash, a worktree, an edit git was told to overlook.
  const edit = () => fs.writeFileSync(path.join(a.cwd, 'one'), 'edited');
  assert.match(await leave(during(() => (edit(), git(top, 'stash', '-q')))), /stashed/);
  git(top, 'stash', 'drop', '-q');
  assert.match(await leave(during(() => git(top, 'worktree', 'add', '-q', '--detach', `${top}-wt`))), /worktree/);
  git(top, 'worktree', 'remove', `${top}-wt`);
  assert.match(await leave(during(() => (git(top, 'update-index', '--assume-unchanged', 'web/one'), edit()))), /overlook/);
  git(top, 'update-index', '--no-assume-unchanged', 'web/one');
  git(top, 'checkout', '-q', '.');
  // Another put in its place meanwhile isn't the one that was looked at.
  assert.match(await leave(during(() => (fs.renameSync(top, `${top}-was`), fs.cpSync(`${top}-was`, top, { recursive: true })))), /changed while/);
  assert.ok(fs.existsSync(a.cwd));
  // Written to between the last look at it and its move: seen there, and put back.
  let looks = 0;
  assert.match(await leave({ uses: () => { if (++looks === 2) fs.writeFileSync(path.join(top, 'late'), 'x'); return undefined; } }), /aren't committed/);
  assert.ok(fs.existsSync(path.join(top, 'late')));
  assert.deepEqual(fs.readdirSync(s.deps.saved), []);
});

test("a copy that went has its git history kept for 14 days, for the owner's account alone", async () => {
  let time = 0;
  const s = make({ now: () => time });
  const a = await ask(s.cloud, ID);
  const top = topOf(a);
  git(top, 'checkout', '-q', '--detach');
  commit(top, 'lost');
  const lost = git(top, 'rev-parse', 'HEAD');
  git(top, 'checkout', '-q', 'main');
  const left = (await s.cloud.leave(ID, a.cwd)) as { saved: string };
  assert.ok(!fs.existsSync(top));
  assert.equal(git(left.saved, 'show', `${lost}:lost`), 'lost', 'a commit only the reflog had');
  assert.deepEqual([fs.readdirSync(left.saved), fs.statSync(s.deps.saved).mode & 0o777], [['.git'], 0o700]);
  // It costs what's its own: the rest is the shared copy's, by hard links.
  await s.cloud.restore(a.cwd);
  time += 13 * 24 * 3600_000;
  await s.cloud.sweep();
  assert.ok(fs.existsSync(left.saved));
  time += 2 * 24 * 3600_000;
  await s.cloud.sweep();
  assert.ok(!fs.existsSync(left.saved) && fs.existsSync(a.cwd), 'its thread is open again, and keeps its copy');
});

test('one moved aside when the runner stopped is put back', async () => {
  const s = make();
  const a = await ask(s.cloud, ID);
  const top = topOf(a);
  const file = JSON.parse(fs.readFileSync(s.deps.file, 'utf8'));
  const aside = path.join(root, 'aside');
  const stop = () => {
    fs.renameSync(top, aside);
    fs.writeFileSync(s.deps.file, JSON.stringify({ [ID]: { ...file[ID], saved: [{ dir: aside, at: 0, whole: true }] } }));
  };
  fs.writeFileSync(path.join(top, 'mine'), 'x');
  stop();
  await s.cloud.sweep();
  assert.ok(fs.existsSync(path.join(top, 'mine')));
  stop();
  await s.cloud.restore(a.cwd);
  assert.ok(fs.existsSync(path.join(top, 'mine')));
});

test("a copy that has gone keeps its place, and none is taken for the repo's shared one", async () => {
  const s = make();
  const a = await ask(s.cloud, ID);
  await s.cloud.leave(ID, a.cwd);
  const other = path.join(hub, 'me', path.basename(`${s.app}-3b241101`));
  git(root, 'clone', '-q', '--bare', at(REPO.origin), other);
  const b = (await s.cloud.prepare({ repo: { ...REPO, origin: `https://github.com/me/${path.basename(other)}` }, logins: LOGINS })) as Ready;
  assert.equal(topOf(b), `${s.app}-3b241101-2`);
  await s.cloud.restore(a.cwd);
  git(topOf(a), 'config', '--unset', 'threadbear.copyOf');
  fs.rmSync(s.app, { recursive: true });
  const c = await ask(s.cloud, OTHER);
  assert.equal(s.cloud.copyAt(c.cwd)!.base, s.app, 'made again, not taken from the other thread');
});

test('only a folder in the repo is asked whether it gives threads worktrees', async () => {
  const asked: string[] = [];
  const s = make({ worktrees: async (dir) => (asked.push(dir), false) });
  fs.mkdirSync(path.join(root, 'elsewhere'), { recursive: true });
  s.link('out', path.join(root, 'elsewhere'));
  const a = await ask(s.cloud, ID, { subfolder: 'out' });
  await ask(s.cloud, OTHER, { subfolder: '../elsewhere' });
  assert.equal(a.cwd, topOf(a));
  assert.deepEqual(asked, [s.app, `${s.app}-3b241101`, s.app, `${s.app}-9c858901`]);
});

test('one brought back is made again in the same place, on the branch it was on', async () => {
  const s = make();
  const a = await ask(s.cloud, ID);
  git(a.cwd, 'checkout', '-q', '-b', 'mine');
  commit(a.cwd, 'done');
  git(a.cwd, 'push', '-q', at(REPO.origin), 'mine');
  await s.cloud.leave(ID, a.cwd);
  const again = new CloudFolders(s.deps, SLOW);
  assert.deepEqual(again.copyAt(a.cwd), { dir: `${s.app}-3b241101`, base: s.app, gone: true });
  await assert.rejects(new CloudFolders({ ...s.deps, fetch: async () => ({ ok: false, code: 1, stdout: '', stderr: 'no network' }) }, SLOW).restore(a.cwd), /couldn't fetch me\/app/);
  assert.deepEqual(await again.restore(a.cwd), { dir: `${s.app}-3b241101`, branch: 'mine' });
  assert.ok(fs.existsSync(path.join(a.cwd, 'done')));
  assert.equal(await again.restore(a.cwd), undefined, 'already there');
  // Its branch merged and deleted since: the one it began on.
  await again.leave(ID, a.cwd);
  git(at(REPO.origin), 'update-ref', '-d', 'refs/heads/mine');
  assert.equal((await again.restore(a.cwd))!.branch, 'main');
});

test('what a thread that never came left is cleared a day later, and so is one that had to stay', async () => {
  let time = 0;
  let is: 'open' | 'archived' | undefined;
  const s = make({ now: () => time, thread: () => is });
  const a = await ask(s.cloud, ID);
  await s.cloud.sweep();
  assert.ok(fs.existsSync(a.cwd), 'its thread may be on its way');
  time += 25 * 60 * 60_000;
  is = 'open';
  await s.cloud.sweep();
  assert.ok(fs.existsSync(a.cwd));
  is = 'archived';
  fs.writeFileSync(path.join(a.cwd, 'new'), 'x');
  await s.cloud.sweep();
  assert.ok(fs.existsSync(a.cwd));
  fs.rmSync(path.join(a.cwd, 'new'));
  await s.cloud.sweep();
  assert.ok(fs.existsSync(a.cwd), 'looked at once a day');
  time += 25 * 60 * 60_000;
  await s.cloud.sweep();
  assert.ok(!fs.existsSync(a.cwd));
  time += 25 * 60 * 60_000;
  await s.cloud.sweep();
  assert.equal(s.cloud.copyAt(a.cwd)?.gone, true, 'an archived thread can still come back');
  is = undefined;
  await s.cloud.sweep();
  assert.equal(s.cloud.copyAt(a.cwd)?.gone, true, 'and its history is still kept');
  time += 14 * 24 * 60 * 60_000;
  await s.cloud.sweep();
  assert.deepEqual([s.cloud.copyAt(a.cwd), fs.readdirSync(s.deps.saved)], [undefined, []]);
});

test('one asked for again as others are cleared stays', async () => {
  let time = 0;
  const s = make({ now: () => time, thread: () => undefined });
  const [, b] = [await ask(s.cloud, ID), await ask(s.cloud, OTHER)];
  time += 25 * 60 * 60_000;
  let again: Promise<Ready> | undefined;
  const cloud: CloudFolders = new CloudFolders({ ...s.deps, fetch: (...x) => ((again ??= ask(cloud, OTHER)), network.fetch!(...x)) }, SLOW);
  await cloud.sweep();
  assert.equal((await again)!.cwd, b.cwd);
  assert.deepEqual([cloud.copyAt(`${s.app}-3b241101`), fs.existsSync(b.cwd)], [{ dir: `${s.app}-3b241101`, base: s.app, gone: true }, true]);
  // Nor does another thread's leaving take it before its own has come.
  assert.match(keptBy(await cloud.leave('another', b.cwd)), /about to start/);
});

test("a thread's copy goes with an archive, comes back with its next message, and goes with a delete", async () => {
  const h = makeHarness();
  const notices: string[] = [];
  h.runner.onNotification((n) => void (n.method === 'runner.notice' && notices.push(n.params.message)));
  const s = make({ thread: (id) => (h.runner.has(id) ? (h.runner.get(id).archivedAt ? 'archived' : 'open') : undefined), uses: (dir, except) => h.runner.folderUse(dir, except) });
  h.runner.ownCopies = s.cloud;
  const until = async (what: string, is: () => boolean) => {
    for (let i = 0; i < 6000 && !is(); i++) await new Promise((r) => setTimeout(r, 10));
    assert.ok(is(), what);
  };
  const { cwd } = await ask(s.cloud, ID);
  const t = h.runner.create({ id: ID, text: 'go', cwd, fromMac: { messageId: 'm' } }).thread;
  await until('started', () => h.adapter.sessions.length === 1);
  h.adapter.last.result();
  const notes = () => JSON.stringify(h.runner.events(t.id).events);
  h.runner.update({ threadId: t.id, archived: true });
  await until('gone', () => !fs.existsSync(cwd) && !s.cloud.busy());
  await until('said', () => notes().includes("Removed this thread's copy"));
  h.runner.send(t.id, 'and now');
  await until('carried on', () => h.adapter.sessions.length === 2);
  assert.ok(fs.existsSync(cwd));
  assert.equal(h.runner.get(t.id).cwd, cwd);
  await until('told', () => JSON.stringify(h.adapter.last.sent).includes('has just been made again'));
  assert.match(notes(), /again at .* on main as origin has it now/);
  h.adapter.last.result();
  // Two threads in it, archived: it stays while a hook of either runs.
  h.runner.update({ threadId: t.id, archived: true });
  await until('gone again', () => !fs.existsSync(cwd) && !s.cloud.busy());
  h.runner.send(t.id, 'once more');
  await until('back', () => h.adapter.sessions.length === 3);
  h.adapter.sessions.at(-1)!.result();
  const beside = '00000000-0000-4000-8000-000000000001';
  h.runner.create({ id: beside, text: 'go', cwd, fromMac: { messageId: 'm' } });
  await until('started beside it', () => h.adapter.sessions.length === 4);
  h.adapter.sessions.at(-1)!.result();
  const rt = h.runner.threads.get(beside)!.rt;
  rt.hooksRunning = 1;
  h.runner.update({ threadId: beside, archived: true });
  h.runner.update({ threadId: t.id, archived: true });
  await until('looked at', () => notes().includes('stays: another thread is using it'));
  assert.ok(fs.existsSync(cwd));
  // Deleted, it waits for the same.
  const st = h.runner.threads.get(beside)!;
  h.runner.delete(beside);
  for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 5));
  assert.ok(fs.existsSync(cwd) && !s.cloud.busy());
  rt.hooksRunning = 0;
  h.runner.archiveWhenGone(st);
  await until('gone with the last of them', () => !fs.existsSync(cwd) && !s.cloud.busy());

  const other = await ask(s.cloud, OTHER);
  h.runner.create({ id: OTHER, text: 'go', cwd: other.cwd, fromMac: { messageId: 'm' } });
  fs.writeFileSync(path.join(other.cwd, 'new'), 'x');
  await until('started', () => h.adapter.sessions.length === 5);
  h.runner.delete(OTHER);
  await until('looked at too', () => notices.some((n) => /stays: it has changes/.test(n)));
  assert.ok(fs.existsSync(other.cwd));
});
