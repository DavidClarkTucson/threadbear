// Google Drive, Docs and Sheets: Google's own MCP servers behind one shared
// Google sign-in (docs/fork.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { tmpDir } from '../helpers/fakes.ts';
import { loadConfig } from '../../src/connector-engine/src/config.ts';
import { makeLayout } from '../../src/connector-engine/src/layout.ts';
import { decide } from '../../src/connector-engine/src/policy.ts';
import { UpstreamManager } from '../../src/connector-engine/src/upstreams.ts';
import { SharedConnectors } from '../../src/shared-connectors.ts';
import { SecretStore } from '../../src/secrets.ts';

const examplesDir = path.join(import.meta.dirname, '..', '..', 'src', 'connector-engine', 'config');
const READ = 'https://www.googleapis.com/auth/drive.readonly';
const OWN = 'https://www.googleapis.com/auth/drive.file';
const IDS = ['gdrive', 'gdocs', 'gsheets'];
const put = (file: string, value: unknown) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value), { mode: 0o600 });
};

// A stand-in for Google: a token endpoint and an MCP server that, like the
// real ones, lists its tools to anyone and checks the token only on a call.
async function fakeGoogle(t: { after: (f: () => void) => void }) {
  const state = { valid: 'token-1', issued: 1, refreshes: 0, revoked: false, forbid: false, calls: [] as { auth: string; body: string }[] };
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const json = (status: number, value: unknown) => void res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(value));
    if (req.url === '/token') {
      if (new URLSearchParams(body).get('grant_type') === 'refresh_token') state.refreshes++;
      if (state.revoked) return json(400, { error: 'invalid_grant' });
      state.valid = 'token-' + ++state.issued;
      return json(200, { access_token: state.valid, refresh_token: 'refresh', expires_in: 3600, scope: READ + ' ' + OWN });
    }
    if (req.method !== 'POST') return void res.writeHead(405).end();
    const { id, method } = JSON.parse(body) as { id?: number; method?: string };
    if (id === undefined) return void res.writeHead(202).end();
    if (method === 'initialize')
      return json(200, { jsonrpc: '2.0', id, result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'g', version: '1' } } });
    if (method === 'tools/list')
      return json(200, { jsonrpc: '2.0', id, result: { tools: [{ name: 'read', inputSchema: { type: 'object' }, outputSchema: { type: 'object' } }] } });
    const auth = req.headers.authorization ?? '';
    state.calls.push({ auth, body });
    if (auth !== 'Bearer ' + state.valid) return json(401, { error: 'invalid_token' });
    if (state.forbid) return json(403, { error: 'not a file this app made' });
    return json(200, { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: 'contents' }], structuredContent: { text: 'contents' } } });
  });
  t.after(() => (server.closeAllConnections(), server.close()));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  return { state, base: 'http://127.0.0.1:' + address.port };
}

async function connected(t: { after: (f: () => void) => void }, signIn: Record<string, unknown> | null) {
  const google = await fakeGoogle(t);
  const layout = makeLayout({ root: tmpDir() });
  put(path.join(layout.clientsDir, 'google-drive.json'), { client_id: 'id', client_secret: 'secret' });
  if (signIn) put(path.join(layout.oauthDir, 'google-drive.json'), signIn);
  const { upstreams } = loadConfig({ configDir: tmpDir(), examplesDir });
  const files = upstreams.filter((u) => IDS.includes(u.id)).map((u) => ({ ...u, enabled: true, url: google.base + '/mcp' }) as typeof u);
  const manager = new UpstreamManager(files, {
    layout,
    publicUrl: 'http://127.0.0.1:8796',
    fetch: fetch as never,
    googleEndpoints: { authorize: google.base + '/authorize', token: google.base + '/token' },
  });
  t.after(() => void manager.stop());
  const all = IDS.map((id) => manager.get(id)!);
  await Promise.all(all.map((c) => c.connect()));
  return { ...google, all, layout };
}
const signedIn = () => ({ accessToken: 'token-1', refreshToken: 'refresh', expiresAt: Date.now() + 3600_000, scope: READ + ' ' + OWN, email: 'me@example.test' });

test('the bundled Drive, Docs and Sheets ask for read-everything, change-own-files and nothing wider, on one sign-in', () => {
  const { upstreams, policy } = loadConfig({ configDir: tmpDir(), examplesDir });
  for (const id of IDS) {
    const u = upstreams.find((s) => s.id === id);
    assert.ok(u?.type === 'http' && u.auth.type === 'google');
    assert.equal(u.enabled, false);
    assert.equal(u.auth.account, 'google-drive');
    assert.deepEqual(u.scopes, [READ, OWN]);
    // v1self is Google's set without share_file or request_access.
    assert.match(u.url, /^https:\/\/(drive|docs|sheets)mcp\.googleapis\.com\/mcp\/v1self$/);
  }
  const action = (toolName: string, args = {}) => decide(policy, { agentId: 'a', upstreamId: 'gdrive', toolName, args }).action;
  for (const tool of ['trash_file', 'share_file', 'get_file_permissions']) assert.equal(action('gdrive__' + tool), 'deny', tool);
  for (const tool of ['search_files', 'read_file_content', 'create_file']) assert.equal(action('gdrive__' + tool), 'allow', tool);
  assert.equal(action('gdrive__update_file', { fileId: 'f', title: 'New name' }), 'allow');
  for (const args of [{ writersCanShare: true }, { writersCanShare: false }, { inheritedPermissionsDisabled: false }])
    assert.equal(action('gdrive__update_file', { fileId: 'f', ...args }), 'deny', JSON.stringify(args));
});

test('a Google sign-in is only ever sent to Google, with its scopes named', () => {
  const load = (entry: Record<string, unknown>, more: unknown[] = []) => {
    const configDir = tmpDir();
    put(path.join(configDir, 'upstreams.json'), [{ id: 'd', title: 'D', prefix: 'd', type: 'http', url: 'https://drivemcp.googleapis.com/mcp', auth: { type: 'google' }, scopes: [READ], ...entry }, ...more]);
    return loadConfig({ configDir, examplesDir });
  };
  assert.doesNotThrow(() => load({}));
  for (const url of ['https://example.com/mcp', 'https://googleapis.com.example.com/mcp', 'https://evilgoogleapis.com/mcp']) assert.throws(() => load({ url }), /googleapis\.com address/, url);
  assert.throws(() => load({ scopes: undefined }), /needs its scopes/);
  assert.throws(() => load({}, [{ id: 'google-drive', title: 'X', prefix: 'x', type: 'http', url: 'https://example.com/mcp', auth: { type: 'none' } }]), /same id as another/);
});

test('one sign-in connects all three; the token goes in the header only, and is renewed when refused', async (t) => {
  const { all, state } = await connected(t, signedIn());
  assert.deepEqual(all.map((c) => [c.id, c.state, c.accountEmail]), IDS.map((id) => [id, 'ready', 'me@example.test']));
  assert.equal(all[0].tools[0].outputSchema, undefined);
  assert.match(JSON.stringify(await all[0].callTool('read', { fileId: 'f' })), /contents/);
  assert.equal(state.calls[0].auth, 'Bearer token-1');
  assert.doesNotMatch(state.calls[0].body, /token-1/);
  // Refused early: one refresh, then the call goes through.
  state.valid = 'something else';
  assert.match(JSON.stringify(await all[1].callTool('read', {})), /contents/);
  assert.equal(state.refreshes, 1);
  // A file this sign-in can't change is that call's error, not a sign-out.
  state.forbid = true;
  await assert.rejects(all[2].callTool('read', {}));
  assert.deepEqual(all.map((c) => c.state), ['ready', 'ready', 'ready']);
  // Revoked at Google: all three say so.
  state.forbid = false;
  state.revoked = true;
  state.valid = 'gone';
  await assert.rejects(all[0].callTool('read', {}));
  assert.deepEqual(all.map((c) => c.state), ['needs_sign_in', 'needs_sign_in', 'needs_sign_in']);
});

test('signed out or half allowed shows as signed out, though Google lists its tools to anyone', async (t) => {
  const out = await connected(t, null);
  assert.deepEqual(out.all.map((c) => c.state), ['needs_sign_in', 'needs_sign_in', 'needs_sign_in']);
  const url = await out.all[0].beginSignIn('state');
  assert.deepEqual(new Set(url!.searchParams.get('scope')!.split(' ')), new Set(['openid', 'email', READ, OWN]));
  assert.equal(url!.searchParams.get('access_type'), 'offline');
  // Allowing it once connects the lot.
  await out.all[0].finishSignIn('code', undefined);
  await Promise.all(out.all.map((c) => c.connect()));
  assert.deepEqual(out.all.map((c) => c.state), ['ready', 'ready', 'ready']);

  const half = await connected(t, { ...signedIn(), scope: OWN });
  assert.equal(half.all[0].state, 'needs_sign_in');
  assert.match(half.all[0].status().message, /tick every box/);
});

test('setting up any of them saves one client and adds all three; a server prints its sign-in address', async (t) => {
  const home = tmpDir();
  const store = new SecretStore(path.join(home, 'secrets'));
  const started: string[] = [];
  const hub = new SharedConnectors({
    home,
    port: 0,
    startSetup: (p) => (started.push(p.text), { id: 'setup' }),
    askedDirs: () => store.dirs(),
    answerOwner: (name) => store.ownerOf(name),
    open: async () => assert.fail('nothing opens here'),
  });
  t.after(() => hub.stop());
  const row = (id: string) => hub.status().services.find((s) => s.id === id);
  for (const id of IDS) assert.equal(row(id)?.setup, 'agent');
  await hub.configure({ action: 'setup', id: 'gdocs' });
  assert.doesNotMatch(started[0], /\{\{/);
  assert.match(started[0], /Set up Google Drive, Docs and Sheets/);
  const save = (clientId: string) =>
    hub.saveClient({ id: 'gdocs', clientIdFile: store.write(clientId, 'setup').file, secretFile: store.write('sample-secret', 'setup').file, byThread: 'setup' });
  await assert.rejects(save('GOCSPX-a-secret'), /Client ID doesn't look right.*Google Cloud/);
  await save('123-abc.apps.googleusercontent.com');
  const dir = path.join(home, 'secrets', 'shared-connectors', 'secrets');
  assert.deepEqual(fs.readdirSync(path.join(dir, 'clients')), ['google-drive.json']);
  for (const id of IDS) assert.deepEqual([row(id)?.enabled, row(id)?.setup], [true, undefined], id);

  const linked = await hub.configure({ action: 'link', id: 'gdrive' });
  const link = new URL('signInUrl' in linked ? String(linked.signInUrl) : '');
  assert.deepEqual([link.hostname, link.pathname, link.searchParams.get('next')], ['127.0.0.1', '/admin/login', '/admin/connect/gdrive']);
  await assert.rejects(hub.configure({ action: 'link', id: 'notion' }), /Connect the service first/);

  // Once signed in, a thread can't swap the client behind it.
  put(path.join(dir, 'oauth', 'google-drive.json'), signedIn());
  await hub.configure({ action: 'setup', id: 'gsheets' });
  await assert.rejects(
    hub.saveClient({ id: 'gsheets', clientIdFile: store.write('9-z.apps.googleusercontent.com', 'setup').file, secretFile: store.write('x', 'setup').file, byThread: 'setup' }),
    /already signed in/,
  );
});

test("a limited login's threads get only its services, at once and after a restart; others keep theirs", async (t) => {
  const home = tmpDir();
  put(path.join(home, 'secrets', 'shared-connectors', 'config', 'provider-access.json'), { claude: ['deepwiki', 'gdrive'] });
  put(path.join(home, 'secrets', 'shared-connectors', 'choices.json'), { services: ['gdrive'] });
  const hub = new SharedConnectors({ home, port: 0 });
  t.after(() => hub.stop());
  await hub.start();
  const services = (login: string) => (hub.servers('t-' + login, 'claude', login), hub['byThread'].get('t-' + login)!.agent.upstreams);
  assert.deepEqual(services('work'), ['deepwiki', 'gdrive']);
  await hub.configure({ action: 'limitLogin', login: 'work', services: [] });
  assert.deepEqual(hub['byThread'].get('t-work')!.agent.upstreams, [], 'an open session is cut down too');
  assert.deepEqual(services('home'), ['deepwiki', 'gdrive']);
  await hub.configure({ action: 'limitLogin', login: 'work', services: ['deepwiki', 'gmail'] });
  assert.deepEqual(services('work'), ['deepwiki'], 'never more than the provider may use');
  const again = new SharedConnectors({ home, port: 0 });
  assert.deepEqual(again['prefs'].logins, { work: ['deepwiki', 'gmail'] });
  await hub.configure({ action: 'limitLogin', login: 'work', services: null });
  assert.deepEqual(services('work'), ['deepwiki', 'gdrive']);
});
