// The phone's access switch (the fork's: docs/protocol/fork.md, "Access from
// the phone"): phone:thread says what a thread has, phone:update takes Auto or
// Ask before edits alone, and one not taken in time never applies.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { call, load, memoryBackend, THREAD_BASICS } from '../helpers/convex-memory.ts';

const OWNER = 'owner-key';
const MINI_KEY = 'tbr_mac-mini';
const MINI = 'cb921b2447ea';
const TOKEN = 'phone-token';

const { sha256 } = load('lib') as { sha256: (s: string) => Promise<string> };
const sync = load('sync');
const phone = load('phone');

async function setup() {
  process.env.RUNNER_KEY = OWNER;
  delete process.env.RUNNER_KEY_NEXT;
  const b = memoryBackend();
  await b.ctx.db.insert('runnerKeys', { runnerId: MINI, keyHash: await sha256(MINI_KEY), name: 'mac-mini', createdAt: 1 });
  await b.ctx.db.insert('runners', { runnerId: MINI, name: 'mac-mini', version: 'v', startedAt: 'x', draining: false, threadCount: 1, lastSeenAt: Date.now() });
  await b.ctx.db.insert('tokens', { hash: await sha256(TOKEN), name: 'android', kind: 'phone', expiresAt: Date.now() + 1e9, createdAt: Date.now() });
  await call(b.ctx, sync.upsertThreads, {
    key: MINI_KEY,
    threads: [{ ...THREAD_BASICS, threadId: 'T', runnerId: MINI, title: 'T', view: 'inbox', needsYou: false, unread: false, status: 'idle' }],
  });
  return b;
}

const change = (b: Awaited<ReturnType<typeof setup>>, c: Record<string, unknown>, token = TOKEN) => call(b.ctx, phone.update, { token, threadId: 'T', change: c });

test("phone:thread gives the access the thread's own runner says it has", async () => {
  const b = await setup();
  const read = () => call(b.ctx, phone.thread, { token: TOKEN, threadId: 'T' }) as Promise<{ access?: string }>;
  assert.equal((await read()).access, undefined);
  const index = (runnerId: string, permissionMode: string) => b.ctx.db.insert('threadIndex', { runnerId, threadId: 'T', title: 'T', cwd: '/', accountId: 'a', provider: 'claude', status: 'idle', needsYou: false, unread: false, preview: '', createdAt: 'x', lastActivityAt: 'x', permissionMode });
  // A copy left behind by the runner it moved from says nothing.
  await index('deadbeef1234', 'full');
  assert.equal((await read()).access, undefined);
  await index(MINI, 'ask');
  assert.equal((await read()).access, 'ask');
});

test('phone:update takes Auto or Ask before edits alone, from a signed-in phone', async () => {
  const b = await setup();
  for (const permissionMode of ['auto', 'ask']) {
    const id = await change(b, { permissionMode });
    assert.deepEqual(b.rows('commands').find((c) => c._id === id)!.args, { permissionMode }, 'nothing says it came from the main Mac');
  }
  for (const bad of [{ permissionMode: 'full' }, { permissionMode: 'plan' }, { permissionMode: null }, { permissionMode: 'auto', from: 'mac' }, { permissionMode: 'auto', by: 'agent' }, { permissionMode: 'auto', star: true }]) {
    await assert.rejects(change(b, bad), /validators don't allow/, JSON.stringify(bad));
  }
  await assert.rejects(change(b, { permissionMode: 'auto' }, MINI_KEY), (e: unknown) => e instanceof Error, "a runner's key isn't a phone");
  assert.equal(b.rows('commands').length, 2);
});

test('one its runner was not there to take in time fails, and never applies', async (t) => {
  const b = await setup();
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const commandId = await change(b, { permissionMode: 'auto' });
  now += 15_001;
  assert.equal(await call(b.ctx, sync.takeCommand, { key: MINI_KEY, commandId, attempt: 'attempt-1' }), false);
  const c = (await call(b.ctx, phone.command, { token: TOKEN, commandId })) as { state: string; note?: string };
  assert.equal(c.state, 'failed');
  assert.match(String(c.note), /its access is as it was/);
});
