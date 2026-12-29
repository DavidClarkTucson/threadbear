// The offer to run a landing's check on this machine when no check host can
// be reached (src/land-here.ts; runner/worktrees.ts, requestLand).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeHarness } from '../helpers/fakes.ts';
import { landOffering, OFFER_AFTER_MS, OFFER_ENV, setLandWhere } from '../../src/land-here.ts';
import { CHECK_HERE_MAX_MS } from '../../src/land-machine.ts';
import { PatchTrust } from '../../src/patch-trust.ts';
import { CHECK_HOSTS_OFFLINE, checkHostNames, checkHostSet, land, landLimits } from '../../src/worktrees.ts';
import { PATCH, capture, commit, makeBranch, makeRepo, runTb, sh, until } from '../helpers/worktrees-harness.ts';

test('landOffering asks only when no host could be reached, and runs here only on a yes', async () => {
  const go = async (first: number, yes: boolean | undefined): Promise<{ code: number; runs: boolean[]; asked: number }> => {
    const runs: boolean[] = [];
    let asked = 0;
    const code = await landOffering(async (here) => {
      runs.push(here);
      return here ? 0 : first;
    }, yes === undefined ? undefined : async () => {
      asked++;
      return yes;
    });
    return { code, runs, asked };
  };
  assert.deepEqual(await go(0, true), { code: 0, runs: [false], asked: 0 });
  assert.deepEqual(await go(1, true), { code: 1, runs: [false], asked: 0 }, 'a failed check is never offered again here');
  assert.deepEqual(await go(CHECK_HOSTS_OFFLINE, false), { code: CHECK_HOSTS_OFFLINE, runs: [false], asked: 1 });
  assert.deepEqual(await go(CHECK_HOSTS_OFFLINE, undefined), { code: CHECK_HOSTS_OFFLINE, runs: [false], asked: 0 });
  assert.deepEqual(await go(CHECK_HOSTS_OFFLINE, true), { code: 0, runs: [false, true], asked: 1 });
});

test('--here means no check host and a longer limit; an offer only shortens the wait', () => {
  const before = { ...landLimits };
  try {
    const plain: NodeJS.ProcessEnv = {};
    setLandWhere(false, plain);
    assert.deepEqual(landLimits, before);
    setLandWhere(false, { [OFFER_ENV]: '1' });
    assert.equal(landLimits.offlineMaxMs, OFFER_AFTER_MS);
    const env: NodeJS.ProcessEnv = { THREADBEAR_CHECK_HOST: 'foundry' };
    setLandWhere(true, env);
    assert.equal(checkHostSet(env, { checkHosts: ['foundry'] }), false);
    assert.equal(landLimits.checkMaxMs, CHECK_HERE_MAX_MS);
  } finally {
    Object.assign(landLimits, before);
  }
  assert.deepEqual(checkHostNames({ checkHosts: ['foundry', 'this-mac', 'bad host', 3] }), ['foundry']);
});

test('a landing no host could be reached for exits 68 and names --here, pinned or not', async () => {
  const { main } = makeRepo();
  const a = makeBranch(main, 'a0000000');
  commit(a.path, { 'a.txt': 'a\n' }, 'Add a');
  const before = { ...landLimits };
  Object.assign(landLimits, { offlineMaxMs: 100, offlineRetryDelaysMs: [20] });
  try {
    for (const pin of [{}, { expectCommit: sh(a.path, 'git rev-parse HEAD') }]) {
      const cap = capture();
      assert.equal(await land({ ...a, check: `exit ${CHECK_HOSTS_OFFLINE}` }, { ...cap.opts, ...pin }), CHECK_HOSTS_OFFLINE);
      assert.match(cap.err.join('\n'), /tb land --here/);
      assert.equal(fs.existsSync(path.join(main, 'a.txt')), false);
    }
  } finally {
    Object.assign(landLimits, before);
  }
});

test('tb land --here gives the check an empty THREADBEAR_CHECK_HOST', async () => {
  const { root, main } = makeRepo(PATCH(`{ check: 'test "\${THREADBEAR_CHECK_HOST-unset}" = ""' }`));
  const a = makeBranch(main, 'a0000000');
  commit(a.path, { 'a.txt': 'a\n' }, 'Add a');
  const env = { THREADBEAR_HOME: path.join(root, 'home'), THREADBEAR_CHECK_HOST: 'foundry' };
  assert.notEqual((await runTb(['land'], a.path, env)).code, 0);
  const r = await runTb(['land', '--here', '--again'], a.path, env);
  assert.equal(r.code, 0, r.out);
  assert.ok(fs.existsSync(path.join(main, 'a.txt')));
});

test('an approved landing that reaches no host asks on a second card before checking here', async () => {
  const { root, main } = makeRepo(PATCH(`{ check: "./check.sh --quick" }`));
  const trust = new PatchTrust();
  trust.trustCurrent([path.join(main, '.threadbear/patches/checks.ts')]);
  const commands: string[] = [];
  const h = makeHarness(undefined, {}, {
    panelsRoot: root,
    patchTrust: trust,
    landRun: async (command) => {
      commands.push(command);
      const ok = command.includes('--here');
      return { ok, exitCode: ok ? 0 : CHECK_HOSTS_OFFLINE, text: ok ? 'Landed' : 'No check host', truncated: false, durationMs: 5 };
    },
  });
  fs.writeFileSync(path.join(h.home, 'runner.json'), JSON.stringify({ checkHosts: ['foundry', 'this-mac'] }));
  const { thread } = h.runner.create({ text: 'Work', accountId: 'claude-3', permissionMode: 'auto', cwd: main });
  await until(() => Boolean(h.runner.get(thread.id).worktree && h.adapter.last), 'worktree + session');
  h.adapter.last.init();
  const w = h.runner.get(thread.id).worktree!;
  commit(w.path, { 'feat.ts': 'export const x = 1;\n' }, 'Add feature');
  const head = sh(w.path, 'git rev-parse HEAD');
  const cards = () => h.events(thread.id).filter((e) => e.type === 'approval.requested') as unknown as { approvalId: string; title: string; input: Record<string, unknown> }[];
  const answer = async (n: number, decision: 'allow' | 'deny') => {
    await until(() => cards().length === n, `card ${n}`);
    h.runner.respondApproval({ threadId: thread.id, approvalId: cards()[n - 1].approvalId, decision });
  };

  const no = h.runner.requestLand(thread.id, { commit: head });
  await answer(1, 'allow');
  await answer(2, 'deny');
  assert.equal((await no).denied, true);
  assert.equal(commands.length, 1, 'a no runs nothing here');
  assert.equal(cards()[0].input.here, undefined);
  assert.match(cards()[1].title, /^foundry can't be reached\. Land .* on this machine\?$/);
  assert.match(String(cards()[1].input.here), /an hour or more/);

  const yes = h.runner.requestLand(thread.id, { commit: head });
  await answer(3, 'allow');
  await answer(4, 'allow');
  assert.equal((await yes).ok, true);
  assert.equal(commands.length, 3);
  assert.match(commands[2], /--expect-commit \w+ --expect-base \w+ --here$/);
});
