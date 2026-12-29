// The patch files left in people's folders now that Threadbear runs none
// (docs/protocol/plugins.md, "Old patches"): where they are, by name, so the
// Plugins page can say so, and what a thread that turns them into plugins is
// told. Never opens one: a file a stranger's repo left there is only a name.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { realpath } from './module-scan.ts';
import { mainProject } from './plugin-projects.ts';
import { shownLine } from './plugin-ui.ts';

export type OldPatches = {
  /** The folder holding the `.threadbear` they're in, and its name. */
  repo: string;
  repoName: string;
  /** The user's own, in their home folder. */
  home?: true;
  /** From `repo`: ".threadbear/patches/checks.ts". */
  files: string[];
};

const PATCHES = path.join('.threadbear', 'patches');
const PATCH_FILE = /^(?!\.).*(?<!\.d)\.(ts|js|mjs)$/;
const MAX_FOLDERS = 40;
const MAX_FILES = 50;

function filesIn(folder: string): string[] {
  let names: string[];
  try {
    names = fs.readdirSync(path.join(folder, PATCHES), { withFileTypes: true }).filter((e) => !e.isDirectory() && PATCH_FILE.test(e.name)).map((e) => e.name);
  } catch {
    return [];
  }
  // The names go in what an agent is told, so none that could say more than a name does.
  const plain = (n: string) => shownLine(n, 200) === n && !n.includes('`');
  return names.filter((n) => plain(n) && !isTourExample(folder, n)).sort().slice(0, MAX_FILES).map((n) => `.threadbear/patches/${n}`);
}

// Threadbear wrote this one itself, for the welcome tour (until 29 Dec 2026).
function isTourExample(folder: string, name: string): boolean {
  return name === 'welcome.ts' && path.basename(folder) === 'Welcome' && path.basename(path.dirname(folder)) === 'ThreadbearThreads';
}

/** The folders with patch files in them that these folders' threads used to have patches from: the user's own first. */
export function oldPatches(folders: Iterable<string>, homeDir: string = os.homedir()): OldPatches[] {
  const home = realpath(homeDir);
  const own = filesIn(home);
  const out: OldPatches[] = own.length ? [{ repo: home, repoName: path.basename(home), home: true, files: own }] : [];
  const seen = new Set([home]);
  for (const folder of new Set(folders)) {
    // Each folder it's in too, as patches were, up to the home folder. In the
    // main checkout for a worktree, which is never named itself.
    for (let dir = mainProject(folder); !seen.has(dir); dir = path.dirname(dir)) {
      seen.add(dir);
      const files = filesIn(dir);
      if (files.length) out.push({ repo: dir, repoName: path.basename(dir) || dir, files });
      if (out.length >= MAX_FOLDERS) return out;
    }
  }
  return out;
}

/** What a thread that turns a folder's patch files into plugins is told, and where it runs. */
export function oldPatchesBrief(of: OldPatches, guide: string | undefined): { cwd: string; text: string } {
  const plugins = path.join(of.repo, '.threadbear', 'plugins');
  const list = path.join(of.repo, '.threadbear', 'plugins.json');
  const cwd = of.home ? path.join(of.repo, '.threadbear') : of.repo;
  const place = of.home
    ? `They're just mine, in my home folder, so put each plugin in ${path.join(plugins, '<name>')}, with a line in the "suggests" list of ${list}: \`{ "path": "./.threadbear/plugins/<name>", "why": "…" }\`. One that was only ever about one project gets a \`where\` naming files only that project has at its top.`
    : "They're this repo's, so put each plugin in `.threadbear/plugins/<name>` here, with a line in the \"suggests\" list of `.threadbear/plugins.json`: `{ \"path\": \"./.threadbear/plugins/<name>\", \"why\": \"…\" }`. If you're in a worktree, work in its copy. It shows in Plugins once it's on the main branch.";
  return {
    cwd,
    text: [
      `Turn ${of.files.length === 1 ? 'this old Threadbear patch into a plugin' : 'these old Threadbear patches into plugins'}. Threadbear doesn't run patches any more:`,
      '',
      ...of.files.map((f) => `- \`${of.home ? path.join(of.repo, f) : f}\``),
      '',
      place,
      '',
      `${guide ? `Read ${guide} first: it says how to make one.` : '`tb plugin new <folder>` starts one from a working example.'} Then, for each file:`,
      '',
      '- Read what it does. If it isn\'t worth having any more, say so and make nothing for it. Make one plugin for the rest of it, with the same titles.',
      '- A plugin can do what most patches did: buttons, web panels, panels of rows, badges, summaries, and a check after a turn (`afterTurn`). Its script has no Node, files or network: put anything that needs those in a script in the project that prints JSON, and have the plugin run that by name.',
      '- It can\'t put switches on rows: leave them out, or make a button for the one or two that matter. For `appliesTo`, use `where` with `files`. A `worktree` block is now `.threadbear/worktree.json`.',
      '- Check it with `tb plugin check` and look at what `tb plugin preview` draws, beside what the patch gave. Show me.',
      '- Delete the patch file once its plugin does the same, or once you\'ve told me why it isn\'t worth having.',
      '',
      'Then tell me what each plugin adds and what it can do, so I can turn it on in Plugins.',
    ].join('\n'),
  };
}
