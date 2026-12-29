// Add a Claude account (Usage, and Add on the setup cards): a claude-N folder
// in the data dir's accounts that nobody has signed in to yet
// (docs/protocol/settings.md, Accounts, "Being added").
//
// The folder holds a marker file until then, and one with it isn't a login:
// discoverAccounts (accounts.ts) leaves it out, so no pool, thread, probe,
// phone or other runner ever sees it. The app opens Terminal on `claude auth
// login` there; the runner takes the marker off once the CLI itself says the
// folder is signed in, asked by SignInState with every other login.
//
// Nothing here deletes a folder. One given up (Cancel, Terminal closed, the app
// or the runner quitting) stays as it is, and the next Add is given it again,
// so there's never more than one, and a sign-in finished late still counts.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ADDING_FILE, addingFolders, loginFolders, type DiscoveryConfig } from './accounts.ts';
import type { Account } from './protocol.ts';

/** What accounts.add answers: where to sign in, and what its marker holds, for the app to see it's looking at the same folder. */
export type NewLogin = { accountId: string; configDir: string; marker: string };

// Made under this name, then renamed, so a claude-N without its marker (a
// login like any other) is never there even for a moment.
const MAKING = '.threadbear-new-login';
const MARKER = /^[0-9a-f]{32}$/;

// Sign-ins that aren't the folder's own: a key or token in the environment
// or in managed settings makes the CLI call an empty folder signed in too
// (2.1.358, 29 Dec 2026).
const NOT_THE_FOLDERS = new Set(['none', 'oauth_token', 'api_key_helper', 'third_party']);

/** Whether `claude auth status --json` says somebody signed in to this very folder. */
export function signedInThere(stdout: string, configDir: string): boolean {
  let v: { loggedIn?: unknown; authMethod?: unknown; apiKeySource?: unknown; configDirectory?: unknown } | null;
  try {
    v = JSON.parse(stdout) as typeof v;
  } catch {
    return false;
  }
  if (v?.loggedIn !== true || NOT_THE_FOLDERS.has(v.authMethod as string) || v.apiKeySource === 'ANTHROPIC_API_KEY') return false;
  // An older CLI doesn't say which folder it read.
  return typeof v.configDirectory !== 'string' || folderKey(v.configDirectory) === folderKey(configDir);
}

function folderKey(dir: string): string | undefined {
  try {
    const st = fs.statSync(dir, { bigint: true });
    return `${st.dev}:${st.ino}`;
  } catch {
    return undefined;
  }
}

export class NewLogins {
  private cfg: DiscoveryConfig;
  /** Where the folders are made: the app offers Add only when that's its own data folder's (hello.accountsDir). */
  readonly folder: string;
  // What each folder's .claude.json was like when the CLI was last asked.
  private asked = new Map<string, string>();
  // Told when one has become a login (main.ts: the registry reads its folders again).
  onAdded?: (accountId: string) => void;

  constructor(cfg: DiscoveryConfig, folder: string) {
    this.cfg = cfg;
    this.folder = folder;
  }

  /** The folders waiting for a sign-in, as the accounts they'd be. */
  waiting(): Account[] {
    return addingFolders(this.cfg).map(({ id, dir }) => ({ id, provider: 'claude', title: id, configDir: dir }));
  }

  /** The folder for the next sign-in: the one already waiting, else a new one. */
  add(): NewLogin {
    const hidden = new Set(this.cfg.hiddenLogins ?? []);
    const waiting = this.waiting().find((a) => path.dirname(a.configDir) === this.folder && !hidden.has(a.id));
    if (waiting) return { accountId: waiting.id, configDir: waiting.configDir, marker: markerIn(waiting.configDir) };
    const making = path.join(this.folder, MAKING);
    fs.mkdirSync(making, { recursive: true, mode: 0o700 });
    const marker = markerIn(making);
    const id = this.nextId();
    const configDir = path.join(this.folder, id);
    fs.renameSync(making, configDir);
    return { accountId: id, configDir, marker };
  }

  // After every number there is or that something still goes by: a hidden
  // login's, a note's, and whatever else is in the folders by such a name.
  private nextId(): string {
    const ids = [...loginFolders(this.cfg).keys(), ...(this.cfg.hiddenLogins ?? []), ...Object.keys(this.cfg.accountNotes ?? {})];
    const top = Math.max(0, ...ids.map((id) => Number(/^claude-(\d{1,9})$/i.exec(id)?.[1] ?? 0)));
    return `claude-${top + 1}`;
  }

  /** The CLI's been asked about one of `waiting`. If it's signed in, it's a login from here on. */
  answered(account: Account, asked: string, stdout: string): boolean {
    this.asked.set(account.configDir, asked);
    if (!signedInThere(stdout, account.configDir)) return false;
    fs.unlinkSync(path.join(account.configDir, ADDING_FILE));
    this.asked.delete(account.configDir);
    this.onAdded?.(account.id);
    return true;
  }

  /** A sign-in may have been finished in one since the CLI was asked: it writes who it is in .claude.json. */
  moved(): boolean {
    return this.waiting().some((a) => stampOf(a.configDir) !== (this.asked.get(a.configDir) ?? ''));
  }

  /** What `answered` keeps of the moment before the CLI was asked. */
  stamp(account: Account): string {
    return stampOf(account.configDir);
  }
}

function stampOf(configDir: string): string {
  try {
    const st = fs.statSync(path.join(configDir, '.claude.json'), { bigint: true });
    return `${st.ino}:${st.size}:${st.mtimeNs}`;
  } catch {
    return '';
  }
}

// What the marker holds, written if it's new or can't be read.
function markerIn(dir: string): string {
  const file = path.join(dir, ADDING_FILE);
  try {
    const text = fs.readFileSync(file, 'utf8');
    if (MARKER.test(text)) return text;
  } catch {
    // Written below.
  }
  const marker = crypto.randomBytes(16).toString('hex');
  fs.writeFileSync(file, marker, { mode: 0o600 });
  return marker;
}
