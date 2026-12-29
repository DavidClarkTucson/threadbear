// The accounts of yours that plugins use (docs/protocol/plugins.md, "Signing
// in"): a key you pasted, or a sign-in in your browser. Kept here, put on a
// request here (plugin-fetch.ts), and never given to a plugin's script.
//
// Each is kept with what you said yes to, so a version that sends it anywhere
// else, or signs you in anywhere else, has none until you sign in again.
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { realClock, type Clock } from './clock.ts';
import { deleteSecretFile, readSecretFile, writeSecretFile } from './connector-engine/src/secretFiles.ts';
import { createGuardedFetch } from './connector-engine/src/ssrf.ts';
import type { Logger } from './log.ts';
import { NotSignedIn, type HeldKey, type SiteKeys, type SiteSend } from './plugin-fetch.ts';
import type { PluginUi, SignInAsk } from './plugin-ui.ts';
import { ErrorCode, RpcError } from './protocol.ts';

const SIGN_IN_MS = 10 * 60_000;
const TOKEN_MS = 20_000;
const MAX_TOKEN_BYTES = 64 * 1024;
const MAX_SECRET_CHARS = 8000;
// Renewed this long before it runs out, so it doesn't on the way there.
const EARLY_MS = 60_000;

/** docs/protocol/plugins.md, `PluginSignIn`. */
export type PluginSignIn = {
  plugin: string;
  name: string;
  title: string;
  hosts: string[];
  how: 'key' | 'browser';
  at?: string;
  key: string;
  state: 'out' | 'going' | 'in' | 'refused';
  since?: number;
  problem?: string;
};

// `for`: what was agreed to, as a hash: the runner masks what's in these files
// wherever it turns up, and that would be the words of the list.
type Kept = { for: string; at: number; secret: string; refresh?: string; until?: number; refused?: true };
type Going = { for: string; url: string; server: http.Server; timer: { cancel(): void }; taken: boolean };
type Plugin = { id: string; ui: PluginUi };

export type PluginSignInsDeps = {
  /** config.ts paths.secrets. */
  secrets: string;
  /** The plugin as it's running now, if it's on. */
  on(id: string): Plugin | undefined;
  /** Whether what's kept for it stays: it's among yours, and not blocked. */
  keeps(id: string): boolean;
  /** One came, went or stopped working. `usable`: there's one to read with that there wasn't. */
  changed(id: string, usable: boolean): void;
  /** Told each secret before it's written down, to mask it (secret-values.ts). */
  known?(value: string): void;
  log: Logger;
  send?: SiteSend;
  clock?: Clock;
};

const hash = (s: string) => crypto.createHash('sha256').update(s).digest('base64url');
const random = () => crypto.randomBytes(32).toString('base64url');
const same = (a: string, b: string) => crypto.timingSafeEqual(Buffer.from(hash(a)), Buffer.from(hash(b)));
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
// One line that a header can hold.
const isSecret = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= MAX_SECRET_CHARS && /^[\x21-\x7e]+(?: [\x21-\x7e]+)*$/.test(v);

export class PluginSignIns {
  private readonly deps: PluginSignInsDeps;
  private readonly send: SiteSend;
  private readonly clock: Clock;
  private going = new Map<string, Going>();
  private opening = new Map<string, Promise<string>>();
  private renewing = new Map<string, Promise<Kept>>();
  private problems = new Map<string, string>();

  constructor(deps: PluginSignInsDeps) {
    this.deps = deps;
    const guard = createGuardedFetch();
    this.send = deps.send ?? ((url, init) => guard(url, init));
    this.clock = deps.clock ?? realClock;
  }

  /** What a plugin that's on has to sign in to, and whether you have. */
  of({ id, ui }: Plugin): PluginSignIn[] {
    return Object.entries(ui.signIns).map(([name, ask]) => {
      const kept = this.kept(id, name, ask);
      const at = ask.oauth?.authorize ?? ask.key?.getOneAt;
      const problem = this.problems.get(where(id, name));
      return {
        plugin: id,
        name,
        title: ask.title,
        hosts: ask.hosts,
        how: ask.oauth ? 'browser' : 'key',
        ...(at ? { at } : {}),
        key: ask.reach,
        state: this.going.get(where(id, name))?.for === ask.reach ? 'going' : !kept ? 'out' : kept.refused ? 'refused' : 'in',
        ...(kept ? { since: kept.at } : {}),
        ...(problem ? { problem } : {}),
      };
    });
  }

  /** The keys for what one version of a plugin asks its sites, noting in `wanted` the ones it had to do without. */
  keys({ id, ui }: Plugin, wanted?: Set<string>): SiteKeys {
    return async (name, refused) => {
      const ask = ui.signIns[name]!;
      const out = (why: string): never => {
        wanted?.add(name);
        throw new NotSignedIn(why);
      };
      let kept = this.kept(id, name, ask);
      if (!kept || kept.refused) return out(`${kept ? 'signed out of' : 'not signed in to'} ${ask.title}`);
      // Another read may have renewed it since this one was turned down.
      const turnedDown = refused !== undefined && refused.secrets.includes(kept.secret);
      if (turnedDown || (kept.until !== undefined && kept.until - EARLY_MS <= this.clock.now())) {
        if (!kept.refresh || !ask.oauth) {
          if (turnedDown || kept.until! <= this.clock.now()) {
            this.refuse(id, name, ask, kept);
            return out(`signed out of ${ask.title}`);
          }
        } else {
          const renewed = await this.renew(id, name, ask, kept);
          if (renewed.refused) return out(`signed out of ${ask.title}`);
          kept = renewed;
        }
      }
      const sent = kept;
      return {
        header: ask.key?.header ?? 'Authorization',
        value: `${ask.key?.prefix ?? 'Bearer '}${sent.secret}`,
        secrets: [sent.secret],
        said: (ok) => {
          if (ok) return;
          wanted?.add(name);
          this.refuse(id, name, ask, sent);
        },
      } satisfies HeldKey;
    };
  }

  /** The user's own: a key they pasted, or the page to sign in on. `key` is what was on the screen. */
  async signIn(id: string, name: string, key: string, secret?: string): Promise<{ url?: string }> {
    const ask = this.mustAsk(id, name);
    if (ask.reach !== key) throw new RpcError(ErrorCode.badParams, 'What it signs in to has changed. Look at it again first.');
    if (!ask.oauth) {
      const s = secret?.trim();
      if (!isSecret(s)) throw new RpcError(ErrorCode.badParams, s ? "That doesn't look like a key: it should be one line of plain characters." : 'Paste the key first.');
      this.problems.delete(where(id, name));
      this.keep(id, name, ask, { secret: s });
      return {};
    }
    if (secret !== undefined) throw new RpcError(ErrorCode.badParams, `${ask.title} is signed in to in your browser, not with a key.`);
    const at = where(id, name);
    const had = this.going.get(at);
    if (had?.for === ask.reach) return { url: had.url };
    // Pressed twice, it's the one page, and one wait for what comes back.
    const opening = this.opening.get(at) ?? this.open(id, name, ask, ask.oauth).finally(() => this.opening.delete(at));
    this.opening.set(at, opening);
    return { url: await opening };
  }

  signOut(id: string, name: string): void {
    this.mustAsk(id, name);
    this.end(where(id, name));
    this.problems.delete(where(id, name));
    deleteSecretFile(this.file(id, name));
    this.deps.changed(id, false);
  }

  /** Which plugins are yours, on or blocked has changed. */
  changed(): void {
    for (const [at, g] of this.going) {
      const [id, name] = at.split('/') as [string, string];
      if (this.deps.on(id)?.ui.signIns[name]?.reach !== g.for) this.end(at);
    }
    let ids: string[];
    try {
      ids = fs.readdirSync(this.root());
    } catch {
      return;
    }
    for (const id of ids) {
      if (this.deps.keeps(id)) continue;
      fs.rmSync(path.join(this.root(), id), { recursive: true, force: true });
      for (const k of this.problems.keys()) if (k.startsWith(`${id}/`)) this.problems.delete(k);
    }
  }

  stop(): void {
    for (const at of this.going.keys()) this.end(at);
  }

  private mustAsk(id: string, name: string): SignInAsk {
    const signIns = this.deps.on(id)?.ui.signIns;
    if (!signIns || !Object.hasOwn(signIns, name)) throw new RpcError(ErrorCode.badParams, "That plugin isn't on, or doesn't sign in to that now.");
    return signIns[name]!;
  }

  private root(): string {
    return path.join(this.deps.secrets, 'plugins');
  }

  private file(id: string, name: string): string {
    // Both are names we've held to letters, digits and hyphens: this is for if that ever changes.
    for (const part of [id, name]) if (!/^[A-Za-z0-9][\w.-]*$/.test(part)) throw new Error('not a name for a file');
    return path.join(this.root(), id, `${name}.json`);
  }

  // What's kept for exactly this, or nothing.
  private kept(id: string, name: string, ask: SignInAsk): Kept | undefined {
    try {
      const v: unknown = JSON.parse(readSecretFile(this.file(id, name)) ?? 'null');
      return isObject(v) && v.for === hash(ask.reach) && isSecret(v.secret) && typeof v.at === 'number' ? (v as Kept) : undefined;
    } catch {
      return undefined;
    }
  }

  private keep(id: string, name: string, ask: SignInAsk, v: Pick<Kept, 'secret' | 'refresh' | 'until'>, at = this.clock.now()): Kept {
    const kept: Kept = { for: hash(ask.reach), at, ...v };
    this.deps.known?.(kept.secret);
    if (kept.refresh) this.deps.known?.(kept.refresh);
    writeSecretFile(this.file(id, name), JSON.stringify(kept));
    this.deps.changed(id, true);
    return kept;
  }

  // Only the one that was sent: they may have signed in again since.
  private refuse(id: string, name: string, ask: SignInAsk, sent: Kept): void {
    const now = this.kept(id, name, ask);
    if (!now || now.refused || now.secret !== sent.secret) return;
    writeSecretFile(this.file(id, name), JSON.stringify({ ...now, refused: true } satisfies Kept));
    this.deps.changed(id, false);
  }

  // One at a time: a service may take each refresh token only once.
  private renew(id: string, name: string, ask: SignInAsk, kept: Kept): Promise<Kept> {
    const at = where(id, name);
    const going = this.renewing.get(at);
    if (going) return going;
    const renewing = (async (): Promise<Kept> => {
      const got = await this.token(ask, { grant_type: 'refresh_token', refresh_token: kept.refresh! });
      const now = this.kept(id, name, ask);
      // Signed out, or in again, while it was asked.
      if (!now) throw new NotSignedIn(`not signed in to ${ask.title}`);
      if (now.secret !== kept.secret) return now;
      if ('refused' in got) {
        // A runner this one is taking over from may have renewed it first.
        this.refuse(id, name, ask, kept);
        return this.kept(id, name, ask) ?? { ...kept, refused: true };
      }
      return this.keep(id, name, ask, { refresh: kept.refresh, ...got }, kept.at);
    })().finally(() => this.renewing.delete(at));
    this.renewing.set(at, renewing);
    return renewing;
  }

  // The service's answer, or that it said no. Any other trouble is thrown, as
  // it says nothing of the sign-in. Its own words can quote what it was sent, so
  // only the kind of failure is passed on.
  private async token(ask: SignInAsk, params: Record<string, string>): Promise<Pick<Kept, 'secret' | 'refresh' | 'until'> | { refused: true }> {
    const o = ask.oauth!;
    const host = new URL(o.token).hostname;
    let status: number;
    let text: string;
    try {
      const res = await this.send(new URL(o.token), {
        method: 'POST',
        redirect: 'manual',
        signal: AbortSignal.timeout(TOKEN_MS),
        headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'Threadbear' },
        body: new URLSearchParams({ ...params, client_id: o.clientId, ...(o.clientSecret ? { client_secret: o.clientSecret } : {}) }).toString(),
      });
      status = res.status;
      text = await most(res, MAX_TOKEN_BYTES);
    } catch {
      throw new Error(`couldn't reach ${host} to sign in`);
    }
    if (status === 408 || status === 429 || status >= 500) throw new Error(`${host} couldn't sign you in just now (${status})`);
    let v: Record<string, unknown> = {};
    try {
      const parsed: unknown = JSON.parse(text);
      if (isObject(parsed)) v = parsed;
    } catch {
      // Some answer as a form whatever they're asked for.
      v = Object.fromEntries(new URLSearchParams(text));
    }
    // GitHub says no with a 200.
    if (status !== 200 || !isSecret(v.access_token) || (v.token_type !== undefined && !/^bearer$/i.test(String(v.token_type)))) return { refused: true };
    const secs = Number(v.expires_in);
    return { secret: v.access_token, ...(isSecret(v.refresh_token) ? { refresh: v.refresh_token } : {}), ...(secs > 0 ? { until: this.clock.now() + secs * 1000 } : {}) };
  }

  private async open(id: string, name: string, ask: SignInAsk, o: NonNullable<SignInAsk['oauth']>): Promise<string> {
    const at = where(id, name);
    this.end(at);
    const [verifier, state] = [random(), random()];
    const server = http.createServer((req, res) => {
      const u = URL.canParse(req.url ?? '/', 'http://127.0.0.1') ? new URL(req.url ?? '/', 'http://127.0.0.1') : new URL('http://127.0.0.1/');
      const say = (status: number, words: string) => void res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8', connection: 'close', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' }).end(words);
      const g = this.going.get(at);
      // Anything on this computer, or a page in your browser, can call it: only
      // what was sent off with this state comes back with it.
      const ours = req.headers.host === `127.0.0.1:${(server.address() as AddressInfo | null)?.port}`;
      if (!ours || req.method !== 'GET' || u.pathname !== '/callback' || g?.server !== server || g.taken || !same(u.searchParams.get('state') ?? '', state)) return say(400, 'Not a sign-in Threadbear is waiting for.');
      const code = u.searchParams.get('code');
      if (!code) {
        this.fail(at, id, u.searchParams.get('error') === 'access_denied' ? 'It was turned down in the browser.' : `${ask.title} didn't sign you in.`);
        return say(200, "You're not signed in. Go back to Threadbear to try again.");
      }
      g.taken = true;
      this.token(ask, { grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: back }).then(
        (got) => {
          if (this.going.get(at) !== g) return say(200, 'That sign-in was stopped in Threadbear.');
          if ('refused' in got) {
            this.fail(at, id, `${ask.title} didn't sign you in.`);
            return say(200, "You're not signed in. Go back to Threadbear to try again.");
          }
          this.end(at);
          // Its version may have changed while you were in the browser.
          if (this.deps.on(id)?.ui.signIns[name]?.reach !== ask.reach) return say(200, 'That plugin has changed meanwhile. Go back to Threadbear.');
          this.problems.delete(at);
          this.keep(id, name, ask, got);
          say(200, "You're signed in. Go back to Threadbear.");
        },
      ).catch((e: unknown) => {
        if (this.going.get(at) === g) this.fail(at, id, `It didn't work: ${(e as Error).message}.`);
        say(200, "You're not signed in. Go back to Threadbear to try again.");
      });
    });
    await new Promise<void>((resolve, reject) => {
      server.once('error', (e: NodeJS.ErrnoException) => reject(new RpcError(ErrorCode.other, e.code === 'EADDRINUSE' ? `Something else on this computer is using port ${o.port}, which ${ask.title} sends you back to. Close it and try again.` : `Couldn't wait for the sign-in: ${e.message}`)));
      server.listen(o.port ?? 0, '127.0.0.1', resolve);
    });
    const back = `http://127.0.0.1:${(server.address() as AddressInfo).port}/callback`;
    const page = new URL(o.authorize);
    const params = { response_type: 'code', client_id: o.clientId, redirect_uri: back, state, code_challenge: hash(verifier), code_challenge_method: 'S256', ...(o.scopes.length ? { scope: o.scopes.join(' ') } : {}) };
    for (const [k, v] of Object.entries(params)) page.searchParams.set(k, v);
    this.problems.delete(at);
    this.going.set(at, { for: ask.reach, url: page.href, server, taken: false, timer: this.clock.setTimeout(() => this.fail(at, id, 'It ran out of time.'), SIGN_IN_MS) });
    this.deps.changed(id, false);
    return page.href;
  }

  private fail(at: string, id: string, why: string): void {
    this.end(at);
    this.problems.set(at, why);
    this.deps.log.info('a plugin could not be signed in', { plugin: id, signIn: at.slice(id.length + 1) });
    this.deps.changed(id, false);
  }

  private end(at: string): void {
    const g = this.going.get(at);
    if (!g) return;
    this.going.delete(at);
    g.timer.cancel();
    g.server.close();
  }
}

const where = (id: string, name: string) => `${id}/${name}`;

async function most(res: Response, max: number): Promise<string> {
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const part of res.body ?? []) {
    size += part.length;
    if (size > max) throw new Error('too much');
    parts.push(part);
  }
  return Buffer.concat(parts).toString('utf8');
}

export function pluginSignInMethods(signIns: Pick<PluginSignIns, 'signIn' | 'signOut'>): Record<string, (p: Record<string, unknown>) => unknown> {
  const str = (p: Record<string, unknown>, k: string) => {
    const v = p[k];
    if (typeof v !== 'string' || !v) throw new RpcError(ErrorCode.badParams, `${k} is required`);
    return v;
  };
  return {
    'plugins.signIn': (p) => {
      if (p.secret !== undefined && typeof p.secret !== 'string') throw new RpcError(ErrorCode.badParams, 'secret is text');
      return signIns.signIn(str(p, 'id'), str(p, 'name'), str(p, 'key'), p.secret);
    },
    'plugins.signOut': (p) => {
      signIns.signOut(str(p, 'id'), str(p, 'name'));
      return {};
    },
  };
}
