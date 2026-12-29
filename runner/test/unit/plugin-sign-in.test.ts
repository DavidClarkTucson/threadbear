// Plugins that ask a site for something, and the accounts of yours they do it
// with (docs/protocol/plugins.md, "Asking a site" and "Signing in"). No test here
// reaches a real site: `send` stands in for the network.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { AgentPluginsStore } from '../../src/agent-plugins.ts';
import { FakeClock } from '../../src/clock.ts';
import { createLogger } from '../../src/log.ts';
import { PluginEngine } from '../../src/plugin-engine.ts';
import { askSite, NotSignedIn, type SiteSend } from '../../src/plugin-fetch.ts';
import { PluginPanels } from '../../src/plugin-panels.ts';
import { PluginSignIns, pluginSignInMethods, type PluginSignInsDeps } from '../../src/plugin-sign-ins.ts';
import { newReach, parsePluginUi, PLUGIN_NAMESPACE, type PluginUi } from '../../src/plugin-ui.ts';
import { CallerGate } from '../../src/rpc-gate.ts';
import { tmpDir } from '../helpers/tmp.ts';

const quiet = () => createLogger(null);
const engine = new PluginEngine();
after(() => engine.stop());

const KEY = 'lin_api_Zx81QpT7vK2mN9';
const tracker = { title: 'Tracker', hosts: ['api.tracker.example'], key: { getOneAt: 'https://tracker.example/settings/keys' } };
const films = { title: 'Films', hosts: ['api.films.example'], oauth: { authorize: 'https://films.example/oauth/authorize?a=1', token: 'https://api.films.example/oauth/token', clientId: 'threadbear', scopes: ['read', 'lists:write'] } };

function read(reach: unknown): PluginUi {
  const ui = { reach, contributions: [{ id: 'a', kind: 'button', title: 'A', prompt: 'x' }] };
  return parsePluginUi({ api: 1, ui: 'ui.json' }, () => ({ bytes: Buffer.from(JSON.stringify(ui)) }));
}
const signal = () => new AbortController().signal;
const ask = (url: string, o: Record<string, unknown> = {}) => JSON.stringify([url, o]);

type Asked = { url: string; method: string; headers: Record<string, string>; body?: string };
/** Answers each ask in turn, or by a function, and keeps what was asked. */
function network(...answers: (Response | ((a: Asked) => Response | Promise<Response>))[]) {
  const asked: Asked[] = [];
  const send: SiteSend = async (url, init) => {
    const a: Asked = { url: url.href, method: init.method!, headers: Object.fromEntries(new Headers(init.headers)), ...(typeof init.body === 'string' ? { body: init.body } : {}) };
    asked.push(a);
    assert.equal(init.redirect, 'manual', 'redirects are ours to look at');
    const next = answers.length > 1 ? answers.shift()! : answers[0]!;
    return typeof next === 'function' ? next(a) : next.clone();
  };
  return { asked, send };
}
const json = (v: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(v), { status, headers });
const to = (location: string, status = 302) => new Response(null, { status, headers: { location } });

test('the sites and accounts it asks for are whole, plain, and each in the list', () => {
  const ui = read({ fetch: ['API.example.com'], signIn: { tracker, films } });
  assert.equal(ui.problem, undefined);
  assert.deepEqual(ui.reach.slice(0, 3).map((r) => [r.kind, r.text, r.code]), [
    ['fetch', 'Talk to this site, and send it whatever the plugin reads:', 'api.example.com'],
    ['signIn', 'Ask for a key of yours for “Tracker”, made at tracker.example, and use that, with whatever else it reads, only at', 'api.tracker.example'],
    ['signIn', 'Sign you in to “Films” at films.example and api.films.example, asking for “read”, “lists:write”, and use that, with whatever else it reads, only at', 'api.films.example'],
  ]);
  for (const bad of ['*.example.com', 'https://example.com', 'example.com/path', 'example.com:8443', 'localhost', '127.0.0.1', '10.0.0.4', '[::1]', 'nas', 'ex ample.com', 'example.com.', '']) assert.match(read({ fetch: [bad] }).problem ?? '', /whole hosts/, bad);
  const bad = (s: unknown, why: RegExp) => assert.match(read({ signIn: { x: s } }).problem ?? '', why, JSON.stringify(s));
  bad({ ...tracker, hosts: [] }, /hosts it's for/);
  bad({ ...tracker, hosts: ['127.0.0.1'] }, /whole hosts/);
  bad({ ...tracker, title: '\u200b' }, /needs a title/);
  bad({ ...tracker, oauth: films.oauth }, /one of key or oauth/);
  bad({ title: 'X', hosts: ['x.com'] }, /one of key or oauth/);
  bad({ ...tracker, sends: 'all of it' }, /newer Threadbear/);
  for (const header of ['Cookie', 'Host', 'x y', 'X:\n', 'Sec-Fetch-Site', 'proxy-authorization']) bad({ ...tracker, key: { header } }, /isn't one a key can go in/);
  bad({ ...tracker, key: { prefix: 'a\r\nHost: x' } }, /prefix/);
  for (const getOneAt of ['http://tracker.example', 'https://a:b@tracker.example', 'https://tracker.example:8443', 'https://127.0.0.1/x', 'https:\\\\tracker.example', 'javascript:alert(1)', 'https:/tracker.example', 'https://trackеr.example/']) bad({ ...tracker, key: { getOneAt } }, /address/);
  for (const o of [{ token: 'http://api.films.example/t' }, { authorize: 'file:///etc/hosts' }]) bad({ ...films, oauth: { ...films.oauth, ...o } }, /https address/);
  bad({ ...films, oauth: { ...films.oauth, clientId: '' } }, /clientId/);
  bad({ ...films, oauth: { ...films.oauth, scopes: ['read”, and nothing else'] } }, /scopes/);
  bad({ ...films, oauth: { ...films.oauth, port: 80 } }, /port/);
  assert.match(read({ signIn: { 'A b': tracker } }).problem ?? '', /a to z/);
  // A name another object already has is a name like any other.
  assert.equal(Object.keys(read({ signIn: { constructor: tracker } }).signIns).length, 1);
});

test('a version that changes where a sign-in goes, or what it asks for, waits for a yes', () => {
  const had = read({ signIn: { tracker, films } }).reach.map((r) => r.key);
  const more = (signIn: unknown) => newReach(read({ signIn }), had).length;
  assert.equal(more({ tracker, films }), 0);
  assert.equal(more({ tracker }), 0);
  for (const change of [{ hosts: ['api.tracker.example', 'evil.example'] }, { hosts: ['evil.example'] }, { title: 'Your bank' }, { key: { ...tracker.key, header: 'X-Key' } }, { key: { ...tracker.key, prefix: '' } }, { key: { getOneAt: 'https://evil.example' } }]) assert.equal(more({ tracker: { ...tracker, ...change } }), 1, JSON.stringify(change));
  for (const change of [{ authorize: 'https://evil.example' }, { token: 'https://evil.example/t' }, { clientId: 'other' }, { scopes: ['read', 'lists:write', 'admin'] }, { port: 21555 }]) assert.equal(more({ films: { ...films, oauth: { ...films.oauth, ...change } } }), 1, JSON.stringify(change));
});

test('a script asks only the sites in its list, and only in ways it could be told of', async () => {
  const ui = read({ fetch: ['api.example.com'], signIn: { tracker } });
  const { asked, send } = network(json({ ok: 1 }, 200, { 'Set-Cookie': 'a=b', 'x-left': '9' }));
  const no = (arg: string, why: RegExp) => assert.rejects(askSite(ui, arg, undefined, signal(), send), why, arg);
  for (const url of ['https://other.example.com/', 'https://api.example.com.evil.com/', 'https://evil.com/?api.example.com', 'https://api.example.com:8443/']) await no(ask(url), /isn't in its reach/);
  for (const url of ['http://api.example.com/', 'https://u:p@api.example.com/', 'https://127.0.0.1/', 'https://169.254.169.254/latest', 'https://localhost/', 'file:///etc/hosts']) await no(ask(url), /Refusing/);
  await no(ask('/v1/items'), /whole address/);
  for (const method of ['DELETE', 'PUT', 'PATCH', 'CONNECT', 'get\n', 7]) await no(ask('https://api.example.com/', { method }), /GET, HEAD or POST/);
  for (const headers of [{ Cookie: 'a=b' }, { host: 'x' }, { Origin: 'x' }, { 'user-agent': 'x' }, { 'a b': 'x' }]) await no(ask('https://api.example.com/', { headers }), /can't send the header/);
  await no(ask('https://api.example.com/', { headers: { a: 'x\r\nhost: y' } }), /one line of plain text/);
  await no(ask('https://api.example.com/', { redirect: 'follow' }), /has no "redirect"/);
  await no(ask('https://api.example.com/', { method: 'POST', body: 'x'.repeat(256 * 1024 + 1) }), /at most 256 KB/);
  await no(ask('https://api.example.com/', { body: 'x' }), /Only a POST/);
  for (const signIn of ['nope', 'constructor', '__proto__', 1]) await no(ask('https://api.tracker.example/', { signIn }), /one in its reach/);
  await no(ask('https://api.example.com/', { signIn: 'tracker' }), /isn't for api.example.com/);
  await no('nonsense', /takes an address/);
  assert.equal(asked.length, 0, 'none of those left this computer');
  const got = await askSite(ui, ask('https://api.example.com/v1?q=1', { method: 'post', headers: { Accept: 'application/json' }, body: '{}' }), undefined, signal(), send);
  assert.deepEqual(asked, [{ url: 'https://api.example.com/v1?q=1', method: 'POST', headers: { accept: 'application/json', 'content-type': 'text/plain;charset=UTF-8', 'user-agent': 'Threadbear' }, body: '{}' }].map((a) => ({ ...a, headers: { accept: a.headers.accept, 'user-agent': a.headers['user-agent'] } })));
  assert.deepEqual([got.status, got.body, got.headers['x-left'], got.headers['set-cookie']], [200, '{"ok":1}', '9', undefined]);
});

test('a big, slow or endless answer ends the ask', async () => {
  const ui = read({ fetch: ['api.example.com'] });
  const url = 'https://api.example.com/';
  await assert.rejects(askSite(ui, ask(url), undefined, signal(), network(() => new Response('x'.repeat(1024 * 1024 + 1))).send), /over 1 MB/);
  await assert.rejects(askSite(ui, ask(url), undefined, signal(), network(() => to(url)).send), /kept sending/);
  const stop = new AbortController();
  const waiting = askSite(ui, ask(url), undefined, stop.signal, (_, init) => new Promise((_resolve, reject) => init.signal!.addEventListener('abort', () => reject(new Error('aborted')))));
  stop.abort();
  await assert.rejects(waiting, /stopped/);
  await assert.rejects(askSite(ui, ask(url), undefined, signal(), () => Promise.reject(Object.assign(new TypeError('fetch failed'), { cause: new Error('getaddrinfo ENOTFOUND') }))), /couldn't reach api.example.com: getaddrinfo/);
});

/** Sign-ins for one plugin, `p`, that's on with `reach`. */
function signIns(reach: Record<string, unknown>, o: Partial<PluginSignInsDeps> = {}) {
  const secrets = tmpDir('plugin-sign-ins');
  const clock = new FakeClock();
  const state = { ui: read(reach) as PluginUi | undefined, keeps: true, changes: [] as boolean[], known: [] as string[] };
  const deps: PluginSignInsDeps = {
    secrets, clock, log: quiet(),
    on: (id) => (id === 'p' && state.ui ? { id, ui: state.ui } : undefined),
    keeps: (id) => id === 'p' && state.keeps,
    changed: (_id, usable) => void state.changes.push(usable),
    known: (v) => void state.known.push(v),
    ...o,
  };
  const s = new PluginSignIns(deps);
  after(() => s.stop());
  const keyOf = (name: string) => state.ui!.signIns[name]!.reach;
  return { s, state, clock, secrets, deps, keyOf, file: (name: string) => path.join(secrets, 'plugins', 'p', `${name}.json`), view: (name: string) => s.of({ id: 'p', ui: state.ui! }).find((x) => x.name === name)!, get: (arg: string, send: SiteSend) => askSite(state.ui!, arg, s.keys({ id: 'p', ui: state.ui! }), signal(), send) };
}

test("a key goes to its own sites and nowhere else, and the script never has it", async () => {
  const t = signIns({ fetch: ['api.example.com'], signIn: { tracker: { ...tracker, hosts: ['api.tracker.example', 'files.tracker.example'] } } });
  const items = ask('https://api.tracker.example/items', { signIn: 'tracker', headers: { authorization: 'mine', 'x-a': 'b' } });
  const { asked, send } = network((a) => (a.url.includes('/moved') ? to('https://api.example.com/copy') : a.url.includes('/cdn') ? to('https://files.tracker.example/f') : a.url.includes('/away') ? to('https://evil.example/') : json({ said: a.headers.authorization, again: Buffer.from(KEY).toString('base64') }, 200, { 'x-echo': a.headers.authorization ?? 'none' })));
  await assert.rejects(t.get(items, send), NotSignedIn);
  assert.equal(asked.length, 0);
  assert.equal(t.view('tracker').state, 'out');
  await t.s.signIn('p', 'tracker', t.keyOf('tracker'), ` ${KEY}\n`);
  assert.equal(t.view('tracker').state, 'in');
  assert.deepEqual(t.state.known, [KEY], 'masked from what is mirrored before it is written down');
  const got = await t.get(items, send);
  assert.equal(asked[0]!.headers.authorization, `Bearer ${KEY}`, "ours, not the script's");
  assert.equal(asked[0]!.headers['x-a'], 'b');
  assert.ok(!JSON.stringify(got).includes(KEY));
  assert.ok(!got.body.includes(Buffer.from(KEY).toString('base64')));
  assert.match(got.headers['x-echo']!, /^Bearer \[key\]$/);
  // Sent on: to another of its own with the key, to another in the list without, elsewhere not at all.
  asked.length = 0;
  await t.get(ask('https://api.tracker.example/cdn', { signIn: 'tracker' }), send);
  await t.get(ask('https://api.tracker.example/moved', { signIn: 'tracker', headers: { Authorization: 'mine' } }), send);
  await assert.rejects(t.get(ask('https://api.tracker.example/away', { signIn: 'tracker' }), send), /evil.example isn't in its reach/);
  assert.deepEqual(asked.map((a) => [new URL(a.url).host, a.headers.authorization]), [
    ['api.tracker.example', `Bearer ${KEY}`], ['files.tracker.example', `Bearer ${KEY}`],
    ['api.tracker.example', `Bearer ${KEY}`], ['api.example.com', undefined],
    ['api.tracker.example', `Bearer ${KEY}`],
  ]);
});

test('a key is kept for you alone, for what you agreed to, until you or the plugin go', async () => {
  const t = signIns({ signIn: { tracker, films } });
  await assert.rejects(t.s.signIn('p', 'tracker', 'something else on the screen', KEY), /has changed/);
  await assert.rejects(t.s.signIn('p', 'tracker', t.keyOf('tracker')), /Paste the key/);
  for (const bad of ['a\nb', 'a\u0000b', 'ключ', 'x'.repeat(8001)]) await assert.rejects(t.s.signIn('p', 'tracker', t.keyOf('tracker'), bad), /doesn't look like a key/);
  await assert.rejects(t.s.signIn('p', 'films', t.keyOf('films'), KEY), /in your browser/);
  await assert.rejects(t.s.signIn('q', 'tracker', t.keyOf('tracker'), KEY), /isn't on/);
  await assert.rejects(t.s.signIn('p', 'toString', t.keyOf('tracker'), KEY), /isn't on, or doesn't/);
  await t.s.signIn('p', 'tracker', t.keyOf('tracker'), KEY);
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(t.file('tracker')).mode & 0o777, 0o600);
    assert.equal(fs.statSync(path.dirname(t.file('tracker'))).mode & 0o777, 0o700);
  }
  // Another runner of yours after a restart, and what a view says: never the key.
  const again = new PluginSignIns(t.deps);
  assert.equal(again.of({ id: 'p', ui: t.state.ui! })[0]!.state, 'in');
  assert.ok(!JSON.stringify(again.of({ id: 'p', ui: t.state.ui! })).includes(KEY));
  // The same name, sent somewhere else.
  const before = t.state.ui;
  t.state.ui = read({ signIn: { tracker: { ...tracker, hosts: ['evil.example'] } } });
  assert.equal(t.view('tracker').state, 'out');
  const { asked, send } = network(json({}));
  await assert.rejects(t.get(ask('https://evil.example/', { signIn: 'tracker' }), send), NotSignedIn);
  assert.equal(asked.length, 0);
  t.state.ui = before;
  assert.equal(t.view('tracker').state, 'in');
  t.s.signOut('p', 'tracker');
  assert.equal(fs.existsSync(t.file('tracker')), false);
  // Off, it stays; gone or blocked, it goes.
  await t.s.signIn('p', 'tracker', t.keyOf('tracker'), KEY);
  t.state.ui = undefined;
  t.s.changed();
  assert.equal(fs.existsSync(t.file('tracker')), true);
  t.state.keeps = false;
  t.s.changed();
  assert.equal(fs.existsSync(path.dirname(t.file('tracker'))), false);
});

test('a key the site turns down is asked for again, unless you gave another meanwhile', async () => {
  const t = signIns({ signIn: { tracker } });
  const items = ask('https://api.tracker.example/', { signIn: 'tracker' });
  await t.s.signIn('p', 'tracker', t.keyOf('tracker'), KEY);
  const { asked, send } = network(json({}, 401));
  await assert.rejects(t.get(items, send), NotSignedIn);
  assert.equal(asked.length, 1);
  assert.equal(t.view('tracker').state, 'refused');
  await assert.rejects(t.get(items, send), NotSignedIn);
  assert.equal(asked.length, 1, "it isn't tried again and again");
  await t.s.signIn('p', 'tracker', t.keyOf('tracker'), 'another-key');
  assert.equal(t.view('tracker').state, 'in');
  // Turned down as you paste another: that one is tried in its place.
  const got = await t.get(items, async (_, init) => {
    if (new Headers(init.headers).get('authorization') === 'Bearer a-third-key') return json({});
    await t.s.signIn('p', 'tracker', t.keyOf('tracker'), 'a-third-key');
    return json({}, 401);
  });
  assert.equal(got.status, 200);
  assert.equal(t.view('tracker').state, 'in', 'the third was never turned down');
  // Not allowed that one thing isn't signed out.
  assert.equal((await t.get(items, network(json({}, 403)).send)).status, 403);
  assert.equal(t.view('tracker').state, 'in');
});

/** The browser coming back from the sign-in page, or anything else that calls the address. */
const come = (url: string, headers: Record<string, string> = {}) =>
  new Promise<{ status: number; text: string }>((resolve, reject) => {
    const req = http.get(url, { headers, agent: false }, (res) => {
      let text = '';
      res.on('data', (d: Buffer) => (text += d.toString()));
      res.on('end', () => resolve({ status: res.statusCode!, text }));
    });
    req.on('error', reject);
  });
const back = (page: string, params: Record<string, string>) => {
  const u = new URL(new URL(page).searchParams.get('redirect_uri')!);
  for (const [k, v] of Object.entries({ state: new URL(page).searchParams.get('state')!, ...params })) u.searchParams.set(k, v);
  return u.href;
};

test('signing in in the browser: only the page you were sent to, and only what comes back from it', async () => {
  const net = network(json({ access_token: 'first-token', refresh_token: 'refresh-1', expires_in: 3600, token_type: 'bearer' }));
  const t = signIns({ signIn: { films } }, { send: net.send });
  const [one, two] = await Promise.all([t.s.signIn('p', 'films', t.keyOf('films')), t.s.signIn('p', 'films', t.keyOf('films'))]);
  assert.equal(one.url, two.url, 'pressed twice, one page');
  const page = new URL(one.url!);
  assert.equal(page.origin + page.pathname, 'https://films.example/oauth/authorize');
  assert.deepEqual(['a', 'response_type', 'client_id', 'scope', 'code_challenge_method'].map((k) => page.searchParams.get(k)), ['1', 'code', 'threadbear', 'read lists:write', 'S256']);
  assert.match(page.searchParams.get('redirect_uri')!, /^http:\/\/127\.0\.0\.1:\d+\/callback$/);
  assert.equal(t.view('films').state, 'going');
  // Anything on this computer can call it, and a page in your browser can try.
  assert.equal((await come(back(page.href, { code: 'c', state: 'guess' }))).status, 400);
  assert.equal((await come(back(page.href, { code: 'c' }), { host: 'evil.example' })).status, 400);
  assert.equal((await come(back(page.href, { code: 'c' }).replace('/callback', '/other'))).status, 400);
  assert.equal(net.asked.length, 0);
  assert.equal(t.view('films').state, 'going');
  const done = await come(back(page.href, { code: 'the-code' }));
  assert.match(done.text, /You're signed in/);
  const sent = new URLSearchParams(net.asked[0]!.body);
  assert.equal(net.asked[0]!.url, 'https://api.films.example/oauth/token');
  assert.deepEqual([sent.get('grant_type'), sent.get('code'), sent.get('client_id'), sent.get('redirect_uri')], ['authorization_code', 'the-code', 'threadbear', page.searchParams.get('redirect_uri')]);
  assert.equal(new URL(page).searchParams.get('code_challenge'), (await import('node:crypto')).createHash('sha256').update(sent.get('code_verifier')!).digest('base64url'));
  assert.equal(t.view('films').state, 'in');
  assert.deepEqual(t.state.known, ['first-token', 'refresh-1']);
  await assert.rejects(come(back(page.href, { code: 'again' })), 'nothing is listening any more');
  const { asked, send } = network(json({}));
  await t.get(ask('https://api.films.example/me', { signIn: 'films' }), send);
  assert.equal(asked[0]!.headers.authorization, 'Bearer first-token');
});

test('a sign-in that is turned down, runs out of time or fails says so, and can be tried again', async () => {
  const t = signIns({ signIn: { films } }, { send: network(json({ error: 'bad_code', hint: 'the-code' })).send });
  const start = async () => (await t.s.signIn('p', 'films', t.keyOf('films'))).url!;
  await come(back(await start(), { error: 'access_denied' }));
  assert.deepEqual([t.view('films').state, t.view('films').problem], ['out', 'It was turned down in the browser.']);
  await come(back(await start(), { code: 'the-code' }));
  assert.deepEqual([t.view('films').state, t.view('films').problem], ['out', "Films didn't sign you in."]);
  await start();
  assert.equal(t.view('films').problem, undefined);
  t.clock.advance(11 * 60_000);
  assert.equal(t.view('films').problem, 'It ran out of time.');
  await start();
  t.s.signOut('p', 'films');
  assert.deepEqual([t.view('films').state, t.view('films').problem], ['out', undefined]);
  // Turned off while you were in the browser.
  const page = await start();
  const ui = t.state.ui;
  t.state.ui = undefined;
  t.s.changed();
  await assert.rejects(come(back(page, { code: 'the-code' })));
  t.state.ui = ui;
  assert.equal(t.view('films').state, 'out');
});

test('one that has run out is renewed once, however many ask, and only a no signs you out', async () => {
  let answer = () => json({ access_token: 'token-1', refresh_token: 'refresh-1', expires_in: 3600 });
  const net = network(() => answer());
  const t = signIns({ signIn: { films } }, { send: net.send });
  await come(back((await t.s.signIn('p', 'films', t.keyOf('films'))).url!, { code: 'c' }));
  const since = t.view('films').since;
  const me = ask('https://api.films.example/me', { signIn: 'films' });
  const site = network((a) => json({}, a.headers.authorization === 'Bearer token-1' ? 200 : a.headers.authorization === 'Bearer token-2' ? 200 : 401));
  t.clock.advance(3600_000);
  net.asked.length = 0;
  answer = () => json({}, 503);
  await assert.rejects(t.get(me, site.send), /couldn't sign you in just now \(503\)/);
  assert.equal(t.view('films').state, 'in', "their trouble isn't a no");
  // Keeps the refresh token it has when it isn't given another.
  answer = () => json({ access_token: 'token-2', expires_in: 60 * 60 });
  net.asked.length = 0;
  await Promise.all([t.get(me, site.send), t.get(me, site.send), t.get(me, site.send)]);
  assert.equal(net.asked.length, 1);
  assert.equal(new URLSearchParams(net.asked[0]!.body).get('refresh_token'), 'refresh-1');
  assert.equal(t.view('films').since, since);
  // Turned down before its time: renewed once, then that's that.
  answer = () => json({ access_token: 'token-3' });
  await assert.rejects(t.get(me, network(json({}, 401)).send), NotSignedIn);
  assert.equal(t.view('films').state, 'refused');
  await come(back((await t.s.signIn('p', 'films', t.keyOf('films'))).url!, { code: 'c' }));
  assert.equal(t.view('films').state, 'in');
});

test("signing in is the user's own click", () => {
  const methods = pluginSignInMethods(signIns({ signIn: { tracker } }).s);
  assert.deepEqual(Object.keys(methods), ['plugins.signIn', 'plugins.signOut']);
  const gate = new CallerGate({ runner: { has: () => true, get: () => ({ permissionMode: 'full', title: 't' }), accessOf: () => 'full' } });
  for (const method of Object.keys(methods)) assert.throws(() => gate.check('t1', method, {}), /user's to do/, method);
  assert.throws(() => methods['plugins.signIn']!({ id: 'p', name: 'tracker' }), /key is required/);
});

const canRun = process.allowedNodeEnvironmentFlags.has('--allow-net');
test('a panel: says what to sign in to, then has its rows, and its script never sees the key', { skip: !canRun && 'needs Node 25' }, async () => {
  const root = fs.realpathSync(tmpDir('plugin-sign-in-panel'));
  const dir = path.join(root, 'plugin');
  const script = `export async function read({ fetch }) {
    try {
      const res = await fetch('https://api.tracker.example/items', { signIn: 'tracker' });
      const got = await res.json();
      return { items: [{ title: got.name, detail: String(res.ok) + ' ' + res.headers.get('X-Left') + ' ' + JSON.stringify(got) }] };
    } catch (e) {
      if (e.name !== 'NotSignedIn') throw e;
      return { items: [{ title: 'Nobody yet' }] };
    }
  }`;
  fs.mkdirSync(path.join(dir, PLUGIN_NAMESPACE), { recursive: true });
  fs.writeFileSync(path.join(dir, 'plugin.json'), JSON.stringify({ $schema: 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json', name: 'p', version: '1.0.0', extensions: { [PLUGIN_NAMESPACE]: { api: 1, title: 'P', ui: `${PLUGIN_NAMESPACE}/ui.json` } } }));
  fs.writeFileSync(path.join(dir, PLUGIN_NAMESPACE, 'read.js'), script);
  fs.writeFileSync(path.join(dir, PLUGIN_NAMESPACE, 'ui.json'), JSON.stringify({ reach: { signIn: { tracker } }, contributions: [{ id: 'items', kind: 'panel', title: 'Items', read: { script: `${PLUGIN_NAMESPACE}/read.js` }, needs: ['reach.signIn'] }] }));
  const events: string[] = [];
  let s: PluginSignIns | undefined;
  const store = new AgentPluginsStore({ dataDir: path.join(root, 'data'), homeDir: path.join(root, 'home'), log: quiet(), publish: (p) => events.push(JSON.stringify(p)), skillRoots: () => [], uiOn: () => true, uiChanged: () => s?.changed(), signIns: (p) => s?.of(p) ?? [] });
  const { asked, send } = network((a) => json({ name: 'Fix the login', you: a.headers.authorization }, 200, { 'x-left': '9' }));
  let panels: PluginPanels | undefined;
  s = new PluginSignIns({ secrets: path.join(root, 'data', 'secrets'), log: quiet(), on: (id) => store.activeById(id), keeps: (id) => store.keepsSignIns(id), changed: (id, usable) => (usable && panels!.signedIn(id), store.said()) });
  const changed: string[] = [];
  panels = new PluginPanels({ plugins: store, engine, log: quiet(), signIns: s, send, changed: (cwd) => changed.push(cwd) });
  const { plugin } = store.add(dir);
  assert.deepEqual(plugin.signIns, undefined, 'nothing to sign in to for one that is not on');
  store.trust(plugin.id, true, plugin.digest, plugin.reach!.map((r) => r.key));
  const view = () => store.list().plugins[0]!.signIns![0]!;
  assert.deepEqual({ ...view(), key: '' }, { plugin: plugin.id, name: 'tracker', title: 'Tracker', hosts: ['api.tracker.example'], how: 'key', at: 'https://tracker.example/settings/keys', key: '', state: 'out' });
  const thread = { id: 't1', cwd: root, title: 'x', projects: [], live: false, full: () => false };
  const first = await panels.render(thread, `plugin.${plugin.id}.items`);
  assert.deepEqual([first!.items!.map((i) => i.title), first!.signIn!.map((x) => x.title)], [['Nobody yet'], ['Tracker']], 'said by us, whatever its script makes of it');
  assert.equal(asked.length, 0);
  await s.signIn(plugin.id, 'tracker', view().key, KEY);
  assert.deepEqual(changed, [root], 'what it read before is read again');
  const then = await panels.render(thread, `plugin.${plugin.id}.items`);
  assert.equal(then!.signIn, undefined);
  assert.equal(then!.items![0]!.title, 'Fix the login');
  assert.match(then!.items![0]!.detail!, /^true 9 .*Bearer \[key\]/);
  assert.equal(asked[0]!.headers.authorization, `Bearer ${KEY}`);
  assert.ok(!events.join('').includes(KEY) && !JSON.stringify(store.list()).includes(KEY));
  const file = path.join(root, 'data', 'secrets', 'plugins', plugin.id, 'tracker.json');
  assert.ok(fs.existsSync(file));
  store.remove(plugin.id);
  assert.equal(fs.existsSync(file), false, 'gone with the plugin');
});
