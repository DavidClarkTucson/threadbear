import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tmpDir } from '../helpers/tmp.ts';
import { FakeClock } from '../../src/clock.ts';
import { nullLogger } from '../../src/log.ts';
import path from 'node:path';
import { BringIn, GO_OPTION, parseBringIn, pickedGo, releaseDay } from '../../src/bring-in.ts';
import { startOwnThread } from '../../src/own-threads.ts';
import { makeHarness, testConfig } from '../helpers/fakes.ts';
import { CallerGate } from '../../src/rpc-gate.ts';
import type { BringInSetting } from '../../src/bring-in.ts';
import type { UpstreamStatus } from '../../src/upstream.ts';

const DAY = 24 * 60 * 60_000;

function rig(setting: BringInSetting = 5) {
  const clock = new FakeClock();
  const started: { text: string; title: string; why: string }[] = [];
  const sent: { threadId: string; text: string }[] = [];
  const archived = new Set<string>();
  const full: string[] = [];
  const s = { setting };
  const b = new BringIn({
    home: tmpDir('tb-bring-in-'),
    clock,
    log: nullLogger,
    setting: () => s.setting,
    start: (r) => {
      started.push(r);
      return `t${started.length}`;
    },
    open: (id) => !archived.has(id),
    send: (threadId, text) => sent.push({ threadId, text }),
    goFull: (id) => full.push(id),
  });
  return { b, clock, started, sent, archived, s, full };
}

function release(tag: string, changes = 3, important?: { commit: string; why: string }[]): UpstreamStatus {
  return { state: 'available', release: { tag, commit: 'c', changes, subjects: [], ...(important ? { important } : {}) } };
}

test('waits out the timer from the first look, then starts one thread', () => {
  const { b, clock, started } = rig(5);
  assert.equal(b.consider(release('release/2026-11-01')), 'waiting');
  clock.advance(4 * DAY);
  assert.equal(b.consider(release('release/2026-11-05')), 'waiting');
  clock.advance(1 * DAY);
  assert.equal(b.consider(release('release/2026-11-06')), 'started');
  assert.equal(started.length, 1);
  assert.equal(started[0].title, "Bring in Mike's release of 6 Nov");
  assert.match(started[0].text, /docs\/bringing-in-updates\.md/);
  assert.match(started[0].text, /every 5 days/);
  // The verified commit, not a ref name a later fetch could move (F31).
  assert.match(started[0].text, /merge of its commit c /);
  // Security review finding 3 (a), 9 Nov 2026: nothing from the release
  // runs before the owner says go. It's worked out in git's objects, not
  // checked out, and its checks and installs wait.
  assert.match(started[0].text, /scripts\/merge-preview\.sh/);
  assert.match(started[0].text, /without checking anything out/);
  assert.match(started[0].text, /Run nothing from it until I say go/);
  assert.match(started[0].text, /no \.\/check\.sh, no npm ci/);
  assert.doesNotMatch(started[0].text, /run the checks, then tell me/);
  assert.match(started[0].text, /Once I say go, merge it in this thread's worktree, run the checks/);
});

test('nothing waiting starts nothing, however long it has been', () => {
  const { b, clock, started } = rig(5);
  b.consider({ state: 'idle' });
  clock.advance(30 * DAY);
  assert.equal(b.consider({ state: 'idle' }), 'nothing');
  assert.equal(b.consider(release('release/2026-11-06', 0)), 'nothing');
  assert.equal(started.length, 0);
});

test('never a second thread while the first is open: a newer release goes to it, on the same timer', () => {
  const { b, clock, started, sent, archived } = rig(5);
  b.consider(release('release/2026-11-01'));
  clock.advance(5 * DAY);
  assert.equal(b.consider(release('release/2026-11-06')), 'started');
  // A newer one before the timer's up waits for it.
  assert.equal(b.consider(release('release/2026-11-07')), 'waiting');
  clock.advance(5 * DAY);
  assert.equal(b.consider(release('release/2026-11-11')), 'sent');
  assert.equal(started.length, 1);
  assert.deepEqual(sent.map((x) => x.threadId), ['t1']);
  assert.match(sent[0].text, /release\/2026-11-11/);
  assert.match(sent[0].text, /merge of its commit c without checking anything out/);
  assert.match(sent[0].text, /run nothing from it until I say go/);
  // Already told it about this one: nothing more, however long.
  clock.advance(10 * DAY);
  assert.equal(b.consider(release('release/2026-11-11')), 'waiting');
  // Archived: the next one is a new thread.
  archived.add('t1');
  clock.advance(5 * DAY);
  assert.equal(b.consider(release('release/2026-11-13')), 'started');
  assert.equal(started.length, 2);
});

test('an important release goes straight away, once, unless it is off', () => {
  const { b, started, s } = rig(5);
  const imp = [{ commit: 'abc', why: 'keeps API keys out of Convex' }];
  assert.equal(b.consider(release('release/2026-11-06', 3, imp)), 'started');
  assert.equal(started[0].title, 'Important update from Mike (6 Nov)');
  assert.match(started[0].text, /keeps API keys out of Convex/);
  // Seen: the same important commit doesn't go again, even in a newer release.
  assert.equal(b.consider(release('release/2026-11-07', 4, imp)), 'waiting');
  s.setting = 'off';
  assert.equal(b.consider(release('release/2026-11-08', 5, [{ commit: 'def', why: 'another' }])), 'off');
});

test("'important' only ever starts one for an important release", () => {
  const { b, clock, started } = rig('important');
  b.consider(release('release/2026-11-01'));
  clock.advance(60 * DAY);
  assert.equal(b.consider(release('release/2026-12-30')), 'waiting');
  assert.equal(b.consider(release('release/2026-12-31', 3, [{ commit: 'x', why: 'data fix' }])), 'started');
  assert.match(started[0].text, /only starts these for releases Mike marks important/);
});

test("a Bring Them In thread someone started by hand counts as the open one", () => {
  const clock = new FakeClock();
  const started: string[] = [];
  const sent: string[] = [];
  const b = new BringIn({
    home: tmpDir('tb-bring-in-'), clock, log: nullLogger, setting: () => 5,
    start: () => { started.push('x'); return 'mine'; },
    open: (id) => id === 'theirs',
    send: (id) => sent.push(id),
    openByHand: () => 'theirs',
    goFull: () => {},
  });
  b.consider(release('release/2026-11-01'));
  clock.advance(5 * DAY);
  assert.equal(b.consider(release('release/2026-11-06')), 'sent');
  assert.deepEqual(sent, ['theirs']);
  assert.equal(started.length, 0);
});

test('parseBringIn and releaseDay', () => {
  assert.equal(parseBringIn(5), 5);
  assert.equal(parseBringIn('important'), 'important');
  assert.equal(parseBringIn('off'), 'off');
  for (const bad of [0, -1, 1.5, 400, 'weekly', null, undefined]) assert.equal(parseBringIn(bad), undefined, String(bad));
  assert.equal(releaseDay('release/2026-11-06'), '6 Nov');
});

test("a release's day is this Mac's, from when it was tagged, not Mike's", () => {
  // release/2026-11-15 went out at 8:26 am on 14 Nov in California.
  const tz = process.env.TZ;
  process.env.TZ = 'America/Los_Angeles';
  try {
    assert.equal(releaseDay('release/2026-11-15', '2026-11-14T16:26:37.000Z'), '14 Nov');
    assert.equal(releaseDay('release/2026-11-15', 'soon'), '15 Nov', "a date that doesn't parse: the name's");
    const { b, clock, started } = rig(5);
    const r = release('release/2026-11-15');
    const dated = { ...r, release: { ...r.release!, date: '2026-11-14T16:26:37.000Z' } };
    b.consider(dated);
    clock.advance(5 * DAY);
    assert.equal(b.consider(dated), 'started');
    assert.equal(started[0]!.title, "Bring in Mike's release of 14 Nov");
  } finally {
    if (tz === undefined) delete process.env.TZ;
    else process.env.TZ = tz;
  }
});

test("the same important words on several commits are said once", () => {
  const { b, started } = rig(5);
  const r = release('release/2026-11-06');
  b.consider({ ...r, release: { ...r.release!, important: [{ commit: 'a', why: 'security fixes' }, { commit: 'b', why: 'security fixes' }] } } as never);
  assert.equal(started[0]!.text.split('- security fixes').length - 1, 1);
});

// David's fork, 17 Dec 2026: on Auto, the steps after go (merge-prepared.sh
// writing under the runner's data folder, ./check.sh --all) fail in the
// sandbox, and thread 6a139cd5 waited for him to switch it by hand. The
// preview stays on the default mode (security review finding 3); his pick
// of Go on the card switches it to Full access.
const GO_ASK = { action: "Bring in Mike's release of 16 Dec?", options: [GO_OPTION, "Let's talk first"] };

test('Go counts only as a pick on an open ask offering it', () => {
  assert.equal(pickedGo([{ action: GO_ASK.action, answer: GO_OPTION }], [GO_ASK]), true);
  assert.equal(pickedGo([{ action: GO_ASK.action, answer: "Let's talk first" }], [GO_ASK]), false);
  assert.equal(pickedGo([{ action: GO_ASK.action, answer: 'go' }], [GO_ASK]), false, 'words in a box');
  assert.equal(pickedGo([{ action: 'Another question?', answer: GO_OPTION }], [GO_ASK]), false);
  assert.equal(pickedGo([{ action: 'x', answer: GO_OPTION }], [{ action: 'x', options: ['Yes', 'No'] }]), false, 'an ask not offering it');
  assert.equal(pickedGo([{ action: GO_ASK.action, answer: GO_OPTION }], undefined), false, 'no card open');
  assert.equal(pickedGo(undefined, [GO_ASK]), false);
});

test("the brief asks for go on the Go card, and says the pick switches it to Full access", () => {
  const { b, clock, started, sent } = rig(5);
  b.consider(release('release/2026-11-01'));
  clock.advance(5 * DAY);
  b.consider(release('release/2026-11-06'));
  assert.ok(started[0]!.text.includes(`"${GO_OPTION}", word for word`));
  assert.match(started[0]!.text, /switches this thread to Full access before your next turn/);
  assert.match(started[0]!.text, /Run nothing from it until I say go/);
  clock.advance(5 * DAY);
  b.consider(release('release/2026-11-11'));
  assert.ok(sent[0]!.text.includes(GO_OPTION));
});

test("Go on the bring-in thread switches only it, once; a newer release then starts a fresh thread", () => {
  const { b, clock, started, sent, full } = rig(5);
  b.consider(release('release/2026-11-01'));
  clock.advance(5 * DAY);
  b.consider(release('release/2026-11-06'));
  const go = [{ action: GO_ASK.action, answer: GO_OPTION }];
  assert.equal(b.answered('another', go, [GO_ASK]), false, 'not the bring-in thread');
  assert.equal(b.answered('t1', [{ action: GO_ASK.action, answer: "Let's talk first" }], [GO_ASK]), false);
  assert.deepEqual(full, []);
  assert.equal(b.answered('t1', go, [GO_ASK]), true);
  assert.deepEqual(full, ['t1']);
  // The next release's preview isn't handed to a thread already on Full.
  clock.advance(5 * DAY);
  assert.equal(b.consider(release('release/2026-11-11')), 'started');
  assert.equal(started.length, 2);
  assert.equal(sent.length, 0);
});

test("on an Auto install, the owner's Go pick starts the next turn on Full; an agent's send can't", () => {
  const home = tmpDir();
  let bringIn: BringIn | undefined;
  const h = makeHarness(home, { ...testConfig(home), defaults: { cwd: path.join(home, 'work'), permissionMode: 'auto' } }, {
    answered: (id, answers, card) => void bringIn?.answered(id, answers, card),
  });
  const clock = new FakeClock();
  bringIn = new BringIn({
    home,
    clock,
    log: nullLogger,
    setting: () => 5,
    start: (r) => startOwnThread(h.runner, r, path.join(home, 'work')),
    open: () => true,
    send: () => {},
    goFull: (threadId) => void h.runner.update({ threadId, permissionMode: 'full' }),
  });
  bringIn.consider(release('release/2026-11-01'));
  clock.advance(5 * DAY);
  bringIn.consider(release('release/2026-11-06'));
  const id = h.runner.list().find((t) => t.title.startsWith('Bring in'))!.id;
  assert.equal(h.runner.get(id).permissionMode, 'auto', 'the preview runs on the default mode');
  const cardUp = () => {
    const s = h.adapter.sessions.filter((x) => x.opts.threadId === id).at(-1)!;
    s.init();
    s.out({ kind: 'event', event: { type: 'tool.call', itemId: `e${Math.random()}`, name: 'mcp__threadbear__end_turn', kind: 'mcp', title: 'end_turn', input: { needs: 'you', asks: [GO_ASK] } } });
    s.text(`m${Math.random()}`, 'It brings three fixes. Go?');
    s.result('completed');
    assert.equal(h.runner.get(id).needs, 'you');
  };
  cardUp();
  // Another thread sending the pick: the gate takes its answers out.
  const other = h.runner.create({ text: 'hello', permissionMode: 'auto' }).thread;
  const p = new CallerGate({ runner: h.runner }).check(other.id, 'threads.send', { threadId: id, text: GO_OPTION, answers: [{ action: GO_ASK.action, answer: GO_OPTION }] });
  assert.equal(p.answers, undefined);
  h.runner.send(id, String(p.text), [], { notOwner: true });
  assert.equal(h.runner.get(id).permissionMode, 'auto', 'words alone switch nothing');
  cardUp();
  h.runner.send(id, `1. ${GO_ASK.action}\n${GO_OPTION}`, [], { answers: [{ action: GO_ASK.action, answer: GO_OPTION }] });
  assert.equal(h.runner.get(id).permissionMode, 'full');
  // The live CLI is switched before the message goes in, so the turn it
  // starts (and Claude's sandbox, applyFlagSettings) is on Full.
  const s = h.adapter.sessions.filter((x) => x.opts.threadId === id).at(-1)!;
  assert.equal(s.opts.permissionMode === 'full' || s.modes.at(-1) === 'full', true, 'the turn it starts runs on Full');
  assert.ok(s.sent.some((m) => JSON.stringify(m).includes(GO_OPTION)), 'the go message went to it');
});
