# David's fork

This copy of Threadbear is David Clark's fork of
[mikecann/threadbear](https://github.com/mikecann/threadbear). This page is
what the fork adds, or does differently from what [guide.md](guide.md) and
the other docs say. It's kept here rather than in Mike's files, so his
releases come in without clashing with it
([bringing-in-updates.md](bringing-in-updates.md)). What the fork adds to
the runner protocol is in [protocol/fork.md](protocol/fork.md).

When you change one of these features, change this page and leave Mike's
docs as they are: each of them points here with one line. Where Mike builds
the same thing, use his and take the fork's out.

## Auto threads

**Ask me later** (Claude threads only). An Auto thread never waits on one
of the cards Mike's guide says Auto hands you (in "Full access or Ask before
edits"). What the reviewer would have handed you is refused straight away,
the agent carries on without it and says in its final reply what it
couldn't do, and the question goes to one Permission requests thread to
answer whenever you like. One the reviewer ran out of time or failed on
still comes to you at once, with its note, as it never judged it. Each
answer on the card says when to pick it and what it risks, written by a
fresh call to Opus that sees only the blocked action, its folder and the
rules on offer, never the thread, so the agent that was blocked can't
argue its own case. Always allow saves an exact rule for that folder
(`Bash(npm test)`, or `Bash(npm test:*)` for any `npm test …`; one file, or
everything under its folder), which lets the call through next time without
the reviewer. A prefix rule never covers a command that chains, pipes or
redirects. Allow once tells the thread to try again and lets that one call
through. Keep blocking changes nothing. A card of the kind that always
comes to you (steering a thread with more access, lasting permissions)
still comes to you at once, as a card; an edit to a file Threadbear runs as
code can only be allowed once, and only on a Mac. The rules are kept in
`asks-later.json` in the data folder.

**Every new Claude thread on Auto.** With `"defaults": { "alwaysAuto": true }`
in `runner.json`, every new Claude thread starts in Auto, whatever mode it
was started with: Full access or Ask before edits picked in the new-thread
box, a schedule, an email, or another thread's create_thread. The
new-thread box shows Auto for a Claude thread before you send, so it says
what you'll get. Plan first still starts as Plan first, Codex threads keep
the mode they asked for (Auto there waits on cards like Ask before edits),
threads that already exist keep theirs, and you can still switch any thread
by hand.

## Bringing in Mike's releases

A bring-in thread starts on your default mode and asks for your go with a
"Go: bring it in" answer on its card. Picking it switches that thread to
Full access for the rest, so the merge, the checks and the landing don't
wait on approvals. A go typed in your own words doesn't switch it: the
agent puts the card up again. If you leave the thread open, a newer
release goes into the same thread, unless you already said go there: then
the newer one starts a fresh thread, back on your default mode.

## Landing with only Linux check hosts

Extends [forking.md](forking.md)'s paragraph on check hosts. Mike's check
refuses a landing that needs a Mac (one that touches `ios/`, say) when only
Linux hosts are set. Here `"this-mac"` can go in `checkHosts` beside them
(this Mac has `["foundry-linux", "this-mac"]`): a check that needs a Mac is
split, the Linux host runs its steps, and this Mac runs only the steps that
need one, at low priority (`scripts/check-remote.sh`, `run_here`). The Linux
host's steps never come here: with it out of reach the landing waits for it,
then stops. With `this-mac` among the check hosts this Mac also goes on
building its own app updates, where Mike's builds nothing until an update
build host is named (`desktop/scripts/stage-update.sh`,
`switch-from-swift.sh`). The update's own checks never use it
(`runner/src/update.ts`, `runner/scripts/deploy-steps.mjs`).

If a check host can't be reached, nothing runs on this Mac by itself. `tb
land` in a terminal asks whether to run the whole check here instead, and a
thread below Full access puts up a card asking the same. It can take an hour
or more, so plug a laptop in first. With Full access, or from the Land chip,
the landing says what it couldn't reach and stops. Tell the thread to land it
on this computer (`tb land --here`) if that's what you want.

## Long threads

A long conversation costs more with every reply, as the agent re-reads all
of it each time, and it keeps track of early details less well. So once a
thread's context passes 150k tokens, a card above the message box suggests
tidying it up, more firmly past 250k. It only shows between turns. Compact
sends `/compact`, which sums up the conversation so far and carries on from
that. Continue in a new thread asks the agent for a short handoff (what's
done, the decisions, what's open, the key files) and then starts a new
thread with it in the same folder, on the same model and pool, and in the
same projects. The two threads link to each other, and the old one stays
where it is. Not now hides the card for that thread until it passes the
next level. To change the levels, ask an agent to set `contextNudge` in
runner.json (`{ "gentle": 150000, "firm": 250000 }`, or `false` for no
card).

An agent that saves its project's state in a thread past 200k tokens is
also asked, once in a while, to offer you a fresh thread on its card.

## Keeping the cache warm

Claude keeps a conversation in its prompt cache for an hour after each
call. Coming back to a big thread after that means the whole conversation
is read in again at full price, about twenty times what reading it from the
cache costs. So when a Claude thread is waiting on you in Needs you with
more than 50K tokens of context, Threadbear sends it a tiny ping about 55
minutes after its last call, which reads the cache and keeps it for another
hour.

The ping goes to a throwaway copy of the conversation, on the login the
thread last ran on, so nothing is added to the thread and nothing shows up
as a new one. It gets at most 3 pings while it waits; answering it, or any
new turn, starts the count again. Pings only go out from 7:00 to 15:00 on
weekdays and 7:00 to 20:00 at weekends (Phoenix time), never to a thread
that's done, hibernating, archived, working or in a sandbox, and never on a
login with no room left. Their tokens count in Usage like any other call,
and each one is a line in the runner log ("cache ping").

To turn it off, put `"cacheKeepAlive": false` in `runner.json` in
Threadbear's data folder (or ask any thread to). The limits can be changed
there too: `"cacheKeepAlive": { "minContextTokens": 50000,
"intervalMinutes": 55, "maxPings": 3, "timeZone": "America/Phoenix",
"weekdays": [7, 15], "weekends": [7, 20] }`. Changes apply within a minute.

## Logins

A login's folder under `accounts` can have a name of your own after the
provider, such as `claude-work`, as well as `claude-1`, `claude-2` and so on.

To keep a login from using all of its plan, give it a cap: ask an agent to
set `accountCaps` in runner.json, such as `{ "claude-1": 50 }` to stop
claude-1 at half of its weekly and 5-hour limits, then restart the runner.
Past the cap the login counts as out, the same as one at its real limit:
threads move to another login in the pool, or wait for the window to reset.
The cap is checked between turns, so a long turn can go a little past it.
Usage still shows the login's real limits.

To keep a login for when the others run out, list it in `spareAccounts` in
runner.json (`["claude-1"]`). A pool then uses it only once its other logins
of that provider are out, and a thread on it moves back before its next
turn once one of them has room again (a cold start for that turn).

To have new threads start on one login whenever it has room, without
pulling threads back onto it, list it in `preferredAccounts` in runner.json,
by id or email (`["claude-main"]` or `["you@example.com"]`). A new thread in
a pool starts on it while it's under its limits and cap, and on the pool's
usual pick when it's out. A thread already on another login stays there
while that login has room, so there's no cold start from moving back. If a
thread's login runs out, it moves as usual, to the preferred login first
when it has room.

## Google Drive, Docs and Sheets

Extends [shared-connectors.md](shared-connectors.md). Settings > Connectors
also has Google Drive, Docs and Sheets, through
[Google's own MCP servers](https://developers.google.com/workspace/guides/configure-mcp-servers),
so any agent Threadbear runs can use them. They need a Google Cloud client of
your own, so they have **Set up with an agent**, as Slack does. One client and
one sign-in cover all three, apart from Gmail and Calendar's. Agents can then
read every file in your Drive, and make new ones and edit those. They can't
change files you already had: the sign-in asks for `drive.readonly` and
`drive.file`, nothing wider. The default rules also stop them sharing files,
putting them in the trash or changing who can share them. Make the Google app
Internal, or publish it: in Testing, Google ends the sign-in after 7 days.

**Signing in on a runner with no browser.** Connect opens the sign-in page on
the runner's own computer. For a server, forward its port to a computer with
a browser and ask for the address on the runner, outside a thread:

```
ssh -L 8796:127.0.0.1:8796 <runner>
tb rpc connectors.configure '{"action":"link","id":"gdrive"}'
```

Open the `signInUrl` it prints within two minutes. It lets one browser in,
once. Nothing is opened to the network. For a runner in a container with no
published port, the forward has to end inside the container.

**Keeping a login away from them.** To stop one login's threads using some
services (a work login that shouldn't reach your personal Drive), run this on
the runner, outside a thread:

```
tb rpc connectors.configure '{"action":"limitLogin","login":"claude-work","services":[]}'
```

`services` lists what that login's threads may use, and `null` takes the
limit off. Open sessions are cut down at once, and get wider access only when
they restart. A runner using a shared host gives a limited login none of the
host's services. What a thread already read stays in it if the thread moves
to another login.

## Jira ticket titles

A thread whose first message names a Jira ticket (`MACG-3375 tech design`)
can have the ticket in its title too: `MACG-3375 - force reclassifications
tech design`, from the ticket's summary. Put an Atlassian API token (from
id.atlassian.com, Security, API tokens) in `secrets/jira.json` in
Threadbear's data folder: `{ "site": "https://<yours>.atlassian.net",
"email": "<your login>", "token": "<the token>" }`. The runner asks Jira for
the first ticket it finds (up to three keys tried), never for a thread in a
private folder. Without the file, or when Jira doesn't answer, titles are
written as before.

## Schedule checks that run aws

A check added from a thread that asks first (Ask or Auto) may run only plain
programs Threadbear can follow, and `aws` for a call that only reads:
describe-, list- and get- calls and waits, never one that prints secrets,
reads a file or names the production profile. If the `aws` it finds changes
(an update, or a wrapper of yours), the check waits to be approved again.

## The desktop app

- **⌘W in the main window.** In a panel it closes just that panel, as in
  Mike's app. In the main thread or the Threads list, Settings › General,
  under Quitting, picks what it does: Quit Application (as without the
  fork), Warn first, Delete the open thread (it asks first, and the window
  stays open) or No Action. The red button, ⌘Q and Quit aren't affected,
  and ⌘W still closes Settings and the other windows.
- **Folding the list from the left bar.** Clicking the lit icon in the bar
  of icons on the left folds its list away, as Collapse Threads (⌘/) does,
  and clicking any icon brings the list back. So clicking Threads while
  you're on Threads no longer jumps back to the top of the list, and to get
  back to Live pages from a page you click Live pages twice (the first click
  folds the list away, the second brings it back on the overview), or press
  ⌘6.
- **Skills partway through a message.** Type `/` partway through a message
  and the palette lists your skills. Return or Tab puts the skill in your
  words, for the agent to run when it reads it, and nothing is sent until
  you send the message. Skills set to run only when you type them
  (`disable-model-invocation: true`) work only at the start of a message, so
  they're shown dimmed: picking one moves it to the start, with the words
  you'd typed after it, still unsent. Claude Code's own commands also work
  only at the start, and aren't listed there.
- **New-thread links.** On the Mac, `threadbear://new` also takes
  `context=<more>`, which adds more words after a blank line, and control
  and hidden direction characters are taken out, so what's in the box is all
  Send carries. What you'd already typed in the box stays, under the link's
  words.
- **Copying from a list.** Copying a word or two from inside one list item
  copies just those words, without the item's bullet or number. A selection
  that reaches across items keeps them.
- **Which files open in the side pane** is `previews_in_pane` in
  `desktop/core/src/highlights.rs`, which takes `REVIEW_EXTENSIONS` plus
  every language `code_language` colours, except `.plist`.

## On your Mac

What the fork does on your Mac beyond [on-your-mac.md](on-your-mac.md), in
the same terms. Count these as part of that list when you check the code
against it.

- **Cache pings** (`runner/src/cache-keepalive.ts`,
  `runner/src/runner/keep-warm.ts`): once a minute the runner looks for
  Claude threads waiting on you with a big context, and about 55 minutes
  after one's last call sends a one-word turn to a throwaway fork of its
  session, through the `claude` CLI on the same login, to keep its prompt
  cache. Nothing is written to disk (no transcript); at most 3 per wait, in
  set hours. Off with `"cacheKeepAlive": false` in `runner.json`.
- **Jira ticket titles** (`runner/src/jira.ts`): only with
  `secrets/jira.json` in the data folder, the runner asks that Jira site for
  the summary of a ticket a new thread's first message names (up to three
  keys tried), never for a thread in a private folder.
- **Google Drive, Docs and Sheets**, only once you set them up: the client is
  kept in the connectors' `secrets/clients/google-drive.json` and the sign-in
  in `secrets/oauth/google-drive.json`, both owner-only. Both go only to
  Google (its sign-in pages and `drivemcp`, `docsmcp` and
  `sheetsmcp.googleapis.com`). Calls are logged as other connectors' are.
- **`asks-later.json`** in the data folder, once an Auto thread is refused
  something: the rules you saved in Permission requests and the questions
  waiting there (each with the thread's title and the command or file it
  was refused).
- **Modes.** `"defaults": { "alwaysAuto": true }` starts every new Claude
  thread on Auto whatever it asked for, Plan first excepted. A bring-in
  thread is switched to full access when you pick "Go: bring it in" on its
  card.
- **`aws` in schedule checks** (`runner/src/script-trust.ts`): a check added
  from an Ask or Auto thread may run read-only `aws` calls, as above.
- **Staying awake while an update builds** (`runner/src/keep-awake.ts`): the
  `caffeinate` that on-your-mac.md describes also runs while the runner
  builds an update of itself, and for 3 minutes after, so a Mac left alone
  doesn't sleep through the update's tests. The same Settings switch turns
  it off. If the Mac sleeps anyway and unit tests fail across it, the files
  that failed are run once more on their own first, and the build carries
  on if they pass (`runner/scripts/deploy-steps.mjs`), rather than the
  whole build being tried again later.

## Where the fork's features live

| Feature | Lives in | Switch | Taking it out |
|---|---|---|---|
| Ask me later | `runner/src/runner/asks-later.ts`, called before and after the card reviewer in `runner/src/runner/approvals.ts`; `runner/src/runner/handovers.ts` puts the open questions' cards back on the phone after a restart | Auto on a Claude thread | Delete the file, its two calls in `approvals.ts` and its part in `runner.ts`'s fork list. |
| Every new Claude thread on Auto | `alwaysAuto` in `runner/src/config.ts`, `runner/src/runner/new-threads.ts` | `"defaults": { "alwaysAuto": true }` in `runner.json` | Self-contained. |
| Long thread card (Compact, Continue in a new thread) | `runner/src/context-nudge.ts`, `runner/src/runner/long-threads.ts`, `threads.continueFresh` in `rpc.ts`; the desktop app's `desktop/core/src/long_thread.rs`, `desktop/gpui/src/long_thread.rs` | `"contextNudge": false` in runner.json | Self-contained: the two runner files, their part in `runner.ts`'s fork list (`afterLongTurn`, `noteCompact`, the three summary fields); in the desktop app the two `long_thread.rs` files, the three fields in core `inbox.rs`, `long_busy` in `app.rs`, `long_thread_dismissals` in `prefs.rs` and the `long` lines in `composer.rs`. |
| The fork's end_turn notes (the long-thread offer and the same card sent straight back, an unanswered start request) | `runner/src/fork-notes.ts`, one call in each end_turn handler in `runner/src/threadbear-mcp.ts`; `AFTER_END_TURN` in `runner/src/adapters/claude/adapter.ts` | Always on | Delete the file and its import and calls; Mike's notes are untouched. |
| Cache pings (keeping waiting threads' prompt cache warm) | `runner/src/cache-keepalive.ts` (which threads, when), `runner/src/runner/keep-warm.ts` (and its timer), `pingCache` in `runner/src/adapters/claude/adapter.ts`, `addCall` in `token-tally.ts` | `cacheKeepAlive: false` in `runner.json`; on by default, Phoenix hours by default | Self-contained: delete the two files, the timer's two lines in `main.ts` and `pingCache`, and the part from `runner.ts`'s fork list. |
| Login caps, spare and preferred logins | `accountCaps`, `spareAccounts` and `preferredAccounts` in `runner/src/config.ts`; `runner/src/pools.ts`, `runner/src/usage.ts` (`windowRoom`), `runner/src/accounts.ts` | Unset in `runner.json` | Medium: the pool picks read them. |
| Google Drive, Docs and Sheets, sign-in links, and limiting a login's services | `googleAccountOf` in `runner/src/connector-engine/src/config.ts`, the Google parts of `upstreams.ts` beside it, the three entries in `config/upstreams.example.json` and the `gdrive` rules in `policy.example.json`; `link` and `limitLogin` in `runner/src/shared-connectors.ts`; `runner/src/connector-setups/google-drive.md` | Not added until you set them up in Settings > Connectors | Medium: `upstreams.ts` and `shared-connectors.ts` have lines among Mike's. Worth offering Mike. |
| Silent turns and sleep notes | `runner/src/silent-turns.ts`, `runner/src/runner/stopped-work.ts`, started in `main.ts` | Always on | Self-contained: the file and its lines in `main.ts`. |
| Jira ticket titles | `runner/src/jira.ts`, `runner/src/runner/titles.ts`, `TICKET_TITLE_PROMPT` in `runner/src/runner/messages.ts` | No `secrets/jira.json` | Self-contained. |
| `aws` in schedule checks | `awsReads` in `runner/src/script-trust.ts`, `runner/src/patch-trust.ts` | Always on | Self-contained. |
| Bring-in Go switches to Full access | `GO_OPTION` and `answered` in `runner/src/bring-in.ts`, `goFull` in `main.ts` | Always on | Self-contained. |
| Staying awake while an update builds, and getting past a sleep in its tests | `building()` in `runner/src/update.ts`, counted in `KeepAwake`'s `busy` in `main.ts`; `unitTests` in `runner/scripts/deploy-steps.mjs` reruns just the failed files after a sleep | Settings' keep-awake switch; the rerun is always on | Small: the method and its term in `main.ts`, and the `SleptThrough` lines in `deploy-steps.mjs`; worth offering Mike. |
| ⌘W setting, folding the list from the left bar, skills partway through a message, new-thread link extras, copying from a list | `desktop/gpui/src/quit_prompt.rs`, `settings.rs` and `shell.rs`; `desktop/gpui/src/rails.rs` and `thread_panels.rs`; `desktop/core/src/slash.rs`, `desktop/gpui/src/slash_palette.rs`; `desktop/core/src/thread_link.rs`, `desktop/gpui/src/deep_links.rs`; `desktop/core/src/selection_copy.rs` | Always on | Each is self-contained in its files. |
| Android APKs for the fork | `.github/workflows/android-autotag.yml`; docs/android-native.md says how to turn it on | `ANDROID_RELEASE=on` in the repo's variables | Delete the workflow. |
| Checks that can't pass on an Intel Mac or on raven | `aheadFsWhy` in `runner/src/look-record.ts` lets the look-ahead tests in `claude-trust.test.ts` and `trust-off-thread.test.ts` skip where `/` or the temp folder is overlayfs (raven's Docker); `mail-watch.test.ts` allows for a coarse ctime; `web/src/share-history.test.ts` allows 300 ms of CPU on an Intel Mac, not 100; the whole-landing tests (`land-culprit.test.ts`, `land-culprit-fixes.test.ts`, `land-machine.test.ts`, with `runner/test/helpers/worktrees-git.ts`) get 20 minutes, not the suite's 5; `main.test.ts` retries its connection for three minutes and waits for the drain check's line, not just its file; `archive-proof.test.ts` waits by the clock and gives its random searches a longer deadline; `runner/test/deploy/deploy.test.ts` waits up to a minute (`PATIENCE_MS`), not 20 seconds | Always on | A few lines each, and worth offering Mike. |
| Faster landing checks on this Mac | `scripts/check-cache.mjs` (a path a doc only names doesn't count as read), `runner/test/helpers/run-test-files.mjs` and `test-concurrency.mjs` (an Intel Mac runs as many test files at once as it has real cores) | Always on | Keep them on bring-ins; worth offering Mike. |
| `this-mac` in check hosts | `run_here` in `scripts/check-remote.sh`; `THIS_MAC` in `runner/src/worktrees.ts`; left out of the update's hosts in `runner/src/update.ts` and `runner/scripts/deploy-steps.mjs`; `desktop/scripts/stage-update.sh` and `switch-from-swift.sh` | `"checkHosts": ["foundry-linux", "this-mac"]` in runner.json | Keep it on bring-ins; worth offering Mike. |
| Landing with the check here when no check host answers | `runner/src/land-here.ts`, `--here` in `runner/src/cli.ts`, `here` in `requestLand` (`runner/src/runner/worktrees.ts`) and `runner/src/land-machine.ts` | Only when you say yes, or `tb land --here` | Keep it on bring-ins; worth offering Mike. |
| Fixes not yet in Mike's copy | `runner/src/secrets-guard.ts` refuses a wildcard under a login folder only where it could reach the old token; a phone answer with a line break goes through (`Asks.kt` in `android-native/kit`, `Backend.swift` and `PendingCard.swift` in `ios/`, `web/src/App.tsx`); a page of failed timers that times out on a busy self-hosted backend is tried again, smaller (`runner/scripts/backend-stones.mjs`, `deploy-backend.mjs`, `convex/machines.ts`) | Always on | Small; worth offering Mike. |
