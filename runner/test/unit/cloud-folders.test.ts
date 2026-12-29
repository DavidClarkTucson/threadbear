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
import type { Account } from '../../src/protocol.ts';
import { makeHarness } from '../helpers/fakes.ts';

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tb-cloud-folders-')));
const hub = path.join(root, 'hub');
const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const at = (origin: string) => path.join(hub, new URL(origin).pathname.replace(/\.git$/, ''));
const network: Pick<CloudFoldersDeps, 'clone' | 'fetch' | 'ask'> = {
  clone: async (url, to) => {
    if (!fs.existsSync(at(url))) return { ok: false, reason: `Couldn't clone ${url}: could not read Username for 'https://github.com': terminal prompts disabled` };
    git(root, 'clone', '-q', at(url), to);
    git(to, 'remote', 'set-url', 'origin', url);
    return { ok: true };
  },
  fetch: async (top) => (git(top, 'fetch', '-q', at(git(top, 'config', 'remote.origin.url')), '+refs/heads/*:refs/remotes/origin/*'), { ok: true, stderr: '' }),
  ask: async (dir, from, refs) => (git(dir, 'fetch', '-q', '--prune', '--no-tags', at(from), ...refs), { ok: true, stderr: '' }),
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
  push('one');
  const work = path.join(root, `${name}-work`);
  const deps: CloudFoldersDeps = { work, scratch: path.join(root, `${name}-cloning`), now: () => Date.now(), accounts: () => ACCOUNTS, pick: (a) => a[0]?.id, folders: () => [], gitHubLogin: async () => undefined, worktrees: async () => false, file: path.join(root, `${name}-copies.json`), thread: () => 'open', ...network, ...over };
  // However slow git is on a busy machine.
  const cloud = new CloudFolders(deps, SLOW);
  return { cloud, deps, work, push, app: path.join(work, 'app') };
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
  const pushed = (dir: string, ...what: string[]) => git(dir, 'push', '-q', at(REPO.origin), ...what);
  const cases: [string, (dir: string) => void, RegExp | undefined][] = [
    ['nothing done', () => {}, undefined],
    ['ignored files only', (d) => (fs.mkdirSync(path.join(d, '.git', 'info'), { recursive: true }), fs.writeFileSync(path.join(d, '.git', 'info', 'exclude'), 'deps\n'), fs.writeFileSync(path.join(d, 'deps'), 'x')), undefined],
    ['an edit', (d) => fs.writeFileSync(path.join(d, 'web', 'one'), 'edited'), /aren't committed/],
    ['a new file', (d) => fs.writeFileSync(path.join(d, 'new'), 'x'), /aren't committed/],
    ['a new file git was told not to show', (d) => (git(d, 'config', 'status.showUntrackedFiles', 'no'), fs.writeFileSync(path.join(d, 'new'), 'x')), /aren't committed/],
    ['an edit git was told to overlook', (d) => (git(d, 'update-index', '--assume-unchanged', 'web/one'), fs.writeFileSync(path.join(d, 'web', 'one'), 'edited')), /overlook/],
    ['a commit', (d) => commit(d, 'c1'), /commits that aren't on origin/],
    ['a commit on another branch', (d) => (git(d, 'checkout', '-q', '-b', 'side'), commit(d, 'c2'), git(d, 'checkout', '-q', 'main')), /commits that aren't/],
    ['a commit on no branch', (d) => (git(d, 'checkout', '-q', '--detach'), commit(d, 'c3')), /commits that aren't/],
    ['a commit only its own remote branch says is pushed', (d) => (commit(d, 'c4'), git(d, 'update-ref', 'refs/remotes/origin/main', 'HEAD')), /commits that aren't/],
    ['a commit only a tag has', (d) => (git(d, 'checkout', '-q', '--detach'), commit(d, 'c5'), git(d, 'tag', 'keep'), git(d, 'checkout', '-q', 'main')), /commits that aren't/],
    ['a tag of a file', (d) => (fs.writeFileSync(path.join(d, '.git', 'x'), 'x'), git(d, 'tag', 'blob', git(d, 'hash-object', '-w', '.git/x'))), /tag that isn't/],
    ['no repo any more', (d) => fs.rmSync(path.join(d, '.git'), { recursive: true }), /couldn't read/],
    ['a stash', (d) => (fs.writeFileSync(path.join(d, 'web', 'one'), 'edited'), git(d, 'stash', '-q')), /stashed/],
    ['a worktree made from it', (d) => git(d, 'worktree', 'add', '-q', '--detach', `${d}-wt`), /worktree of its own/],
    ['a pushed branch', (d) => (git(d, 'checkout', '-q', '-b', 'done'), commit(d, 'c6'), pushed(d, 'done')), undefined],
    ['a branch pushed, then deleted there', (d) => (git(d, 'checkout', '-q', '-b', 'dropped'), commit(d, 'c7'), git(d, 'update-ref', 'refs/remotes/origin/dropped', 'HEAD')), /commits that aren't/],
    ['a branch squashed into main', (d) => {
      git(d, 'checkout', '-q', '-b', 'squashed');
      commit(d, 's1');
      commit(d, 's2');
      git(d, 'checkout', '-q', '--detach', 'origin/main');
      git(d, 'merge', '-q', '--squash', 'squashed');
      git(d, 'commit', '-q', '-m', 'both');
      pushed(d, 'HEAD:main');
      git(d, 'checkout', '-q', 'squashed');
    }, undefined],
  ];
  let i = 0;
  for (const [what, work, why] of cases) {
    const id = `${String(++i).padStart(8, '0')}-0000-4000-8000-000000000000`;
    const dir = topOf(await ask(s.cloud, id));
    work(dir);
    const left = await s.cloud.leave(id, dir);
    if (why) assert.match(left?.kept ?? 'it went', why, what);
    else assert.deepEqual(left, { dir }, what);
    assert.equal(fs.existsSync(dir), Boolean(why), what);
  }
  assert.ok(fs.existsSync(path.join(s.app, 'web', 'one')), 'the one they come from never goes');
  assert.equal(await s.cloud.leave(ID, path.join(s.app, 'web')), undefined);
});

test('a copy stays while origin cannot be asked, or another thread works in it', async () => {
  const s = make();
  const a = await ask(s.cloud, ID);
  const leave = (over: Partial<CloudFoldersDeps>) => new CloudFolders({ ...s.deps, ...over }, SLOW).leave(ID, a.cwd);
  assert.match((await leave({ ask: async () => ({ ok: false, stderr: 'no network' }) }))!.kept!, /couldn't ask origin/);
  let there: { cwd: string; busy: boolean }[] = [];
  const folders = () => there;
  // One that starts there while origin is being asked, too.
  assert.match((await leave({ folders, ask: async (...x) => ((there = [{ cwd: a.cwd, busy: false }]), network.ask!(...x)) }))!.kept!, /another thread/);
  assert.match((await leave({ folders }))!.kept!, /another thread/);
  assert.ok(fs.existsSync(a.cwd));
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
  await assert.rejects(new CloudFolders({ ...s.deps, fetch: async () => ({ ok: false, stderr: 'no network' }) }, SLOW).restore(a.cwd), /couldn't fetch me\/app/);
  assert.deepEqual(await again.restore(a.cwd), { dir: `${s.app}-3b241101`, branch: 'mine' });
  assert.ok(fs.existsSync(path.join(a.cwd, 'done')));
  assert.equal(await again.restore(a.cwd), undefined, 'already there');
  // Its branch merged and deleted since: the one it began on.
  await again.leave(ID, a.cwd);
  git(at(REPO.origin), 'update-ref', '-d', 'refs/heads/mine');
  git(s.app, 'update-ref', '-d', 'refs/remotes/origin/mine');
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
  assert.equal(s.cloud.copyAt(a.cwd), undefined);
});

test("a thread's copy goes with an archive, comes back with its next message, and goes with a delete", async () => {
  const h = makeHarness();
  const s = make({ thread: (id) => (h.runner.has(id) ? (h.runner.get(id).archivedAt ? 'archived' : 'open') : undefined), folders: () => h.runner.list(['inbox', 'snoozed']).map((t) => ({ cwd: t.cwd, busy: false })) });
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
  const other = await ask(s.cloud, OTHER);
  h.runner.create({ id: OTHER, text: 'go', cwd: other.cwd, fromMac: { messageId: 'm' } });
  fs.writeFileSync(path.join(other.cwd, 'new'), 'x');
  await until('started', () => h.adapter.sessions.length === 3);
  for (const id of [t.id, OTHER]) h.runner.delete(id);
  await until('gone for good', () => !fs.existsSync(cwd) && !s.cloud.busy());
  assert.ok(fs.existsSync(other.cwd));
});
