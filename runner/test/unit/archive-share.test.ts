// Sending this computer's threads to Convex for the others to search
// (archive-share.ts): by itself with thread search on, but where it was
// switched off while it had a switch of its own (24 to 29 Dec 2026), till the
// user turns thread search on anew. What it stops and starts is
// archive-schedule-shared.test.ts's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpDir } from '../helpers/tmp.ts';
import { keptHere, ShareNote } from '../../src/archive-share.ts';
import { experimentOn, EXPERIMENTS } from '../../src/experiments.ts';
import { SettingsService, settingsMethods } from '../../src/settings.ts';
import { usersOnly } from '../../src/archive-access.ts';
import { RpcServer } from '../../src/rpc.ts';
import { RunnerClient } from '../../src/client.ts';
import { threadOfSocket } from '../../src/peer.ts';
import { nullLogger } from '../../src/log.ts';
import { makeHarness } from '../helpers/fakes.ts';
import { loadConfig, readRunnerJson } from '../../src/config.ts';

const homeWith = (json?: object) => {
  const home = tmpDir();
  if (json) fs.writeFileSync(path.join(home, 'runner.json'), JSON.stringify(json));
  return home;
};
const settingsAt = (home: string) => new SettingsService({ config: loadConfig({ THREADBEAR_HOME: home }, { readOnly: true }), publish: () => undefined });
const experiments = (home: string) => readRunnerJson(home).experiments;
const USER = { user: true };

test('there is one switch: thread search. The one there was for sending is no setting any more, and an app that still has it changes nothing', () => {
  assert.ok(EXPERIMENTS.some((x) => x.id === 'archiveSearch') && !EXPERIMENTS.some((x) => x.id === 'archiveShare'));
  const home = homeWith({ experiments: { archiveSearch: true, archiveShare: false } });
  const settings = settingsAt(home);
  assert.ok(!settings.get().experiments.some((x) => x.id === 'archiveShare'));
  settings.update({ experiments: { archiveShare: true } }, USER);
  assert.deepEqual([experiments(home), keptHere(home)], [{ archiveSearch: true, archiveShare: false }, true]);
});

test('an update starts no sending: whatever the old switch had but true stays off, and is left as it was written', () => {
  for (const archiveShare of [false, 'yes', 'true', 1, null, {}]) {
    const home = homeWith({ experiments: { archiveSearch: true, archiveShare } });
    assert.equal(keptHere(home), true, JSON.stringify(archiveShare));
    // Another experiment switched, or thread search said to be on that is on already.
    settingsAt(home).update({ experiments: { council: true, archiveSearch: true } }, USER);
    assert.deepEqual([keptHere(home), experiments(home)!.archiveShare], [true, archiveShare]);
  }
  for (const json of [undefined, {}, { experiments: {} }, { experiments: { archiveSearch: true } }, { experiments: { archiveSearch: true, archiveShare: true } }]) assert.equal(keptHere(homeWith(json)), false, JSON.stringify(json));
});

test('thread search turned off and on again by the user sends from then on, and says so as an older runner reads it', () => {
  const home = homeWith({ experiments: { archiveSearch: true, archiveShare: false } });
  const settings = settingsAt(home);
  settings.update({ experiments: { archiveSearch: false } }, USER);
  assert.equal(keptHere(home), true);
  settings.update({ experiments: { archiveSearch: true } }, USER);
  // Not left out: one of 24 to 28 Dec 2026, gone back to, takes that for shared all along, and skips the look at what it sent before.
  assert.deepEqual([keptHere(home), experiments(home)], [false, { archiveSearch: true, archiveShare: true }]);
  // Nor written where it never was.
  const fresh = homeWith();
  settingsAt(fresh).update({ experiments: { archiveSearch: true } }, USER);
  assert.deepEqual([keptHere(fresh), experiments(fresh)], [false, { archiveSearch: true }]);
});

test("only the user's own turning it on ends that: not a thread's, nor what the runner does for a recipe", async () => {
  const home = homeWith({ experiments: { archiveSearch: true, archiveShare: false } });
  const settings = settingsAt(home);
  for (const by of [undefined, { user: false }]) for (const archiveSearch of [false, true]) settings.update({ experiments: { archiveSearch } }, by);
  assert.deepEqual([experimentOn(home, 'archiveSearch'), keptHere(home)], [true, true]);

  // Over a connection: the app or a terminal may, and clear what another computer sent; what this runner (or one draining) started, a schedule's check say, may not.
  let calls = 0;
  const h = makeHarness();
  const over = async (server: RpcServer, does: (c: RunnerClient) => Promise<void>) => {
    const { port } = await server.listen();
    const client = await RunnerClient.connect(`ws://127.0.0.1:${port}/rpc`, 't');
    try {
      await does(client);
    } finally {
      client.close();
      await server.close();
    }
  };
  const again = async (c: RunnerClient) => {
    for (const archiveSearch of [false, true]) await c.call('settings.update', { experiments: { archiveSearch } });
  };
  for (const [above, user] of [[[700, process.pid], false], [[700, 4242], false], [[700, 600], true], [undefined, true]] as const) {
    fs.writeFileSync(path.join(home, 'runner.json'), JSON.stringify({ experiments: { archiveSearch: true, archiveShare: false } }));
    await over(new RpcServer({ host: '127.0.0.1', port: 0, token: 't', runner: h.runner, log: nullLogger, methods: { ...settingsMethods(settings), 'runners.clearArchive': (_p, by) => (usersOnly(by), calls++, {}) }, callerOf: async () => ({ kind: 'owner', pids: [700], ...(above ? { above: [...above] } : {}) }), isDrainingPid: (pid) => pid === 4242 }), async (client) => {
      await again(client);
      const clear = client.call('runners.clearArchive', {});
      if (user) await clear;
      else await assert.rejects(clear, /is the user's to/);
      assert.equal(keptHere(home), !user);
    });
  }
  assert.equal(calls, 2);
  // A thread by its key, whatever its access.
  fs.writeFileSync(path.join(home, 'runner.json'), JSON.stringify({ experiments: { archiveSearch: true, archiveShare: false } }));
  await over(new RpcServer({ host: '127.0.0.1', port: 0, token: 't', runner: h.runner, log: nullLogger, methods: settingsMethods(settings), gate: { check: (_id: string, _m: string, p: object) => p } as never, callerOf: async () => ({ kind: 'thread', threadId: 't1' }) }), again);
  assert.equal(keptHere(home), true);
});

test("a process this runner started, a schedule's check say, is found to be under it", async () => {
  const table = async () => [{ pid: 900, ppid: 800, pgid: 800 }, { pid: 800, ppid: process.pid, pgid: 800 }, { pid: process.pid, ppid: 1, pgid: process.pid }, { pid: 700, ppid: 600, pgid: 700 }, { pid: 600, ppid: 1, pgid: 600 }];
  const at = async (pid: number) => threadOfSocket({ localAddress: '127.0.0.1', localPort: 1, remoteAddress: '127.0.0.1', remotePort: 2 } as never, { registry: { threadOfPid: () => undefined }, known: () => false, log: nullLogger, platform: 'darwin', lsof: async () => [pid], table, includeOwnerPids: true });
  assert.deepEqual(await at(900), { kind: 'owner', pids: [900], above: [900, 800, process.pid] });
  assert.deepEqual(await at(700), { kind: 'owner', pids: [700], above: [700, 600] });
});

test('what was noted: shared but not said yet, said, and off with when, over a restart; one from before it said when is taken as said', () => {
  const home = tmpDir();
  const at = () => { const n = new ShareNote(home); return [n.none(), n.has(), n.held(), n.offAt()]; };
  const note = new ShareNote(home);
  assert.deepEqual(at(), [true, false, false, undefined]);
  note.add();
  assert.deepEqual(at(), [false, true, true, undefined]);
  note.tell();
  note.add();
  assert.deepEqual(at(), [false, true, false, undefined]);
  // Switched off, seen but not answered: held once it's on again.
  note.leave();
  assert.deepEqual(at(), [false, true, false, undefined]);
  note.add();
  assert.deepEqual(at(), [false, true, true, undefined]);
  note.tell();
  note.add(true);
  assert.deepEqual(at(), [false, true, true, undefined]);
  note.off(1234);
  assert.deepEqual(at(), [false, false, false, 1234]);
  note.off(undefined);
  assert.deepEqual(at(), [false, false, false, undefined]);
  fs.writeFileSync(path.join(home, 'archive-search', 'shared'), '');
  assert.deepEqual(at(), [false, true, false, undefined]);
});
