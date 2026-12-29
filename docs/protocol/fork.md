# David Clark's fork

What this fork adds to the runner protocol, or changes in it. It's kept here
rather than in the files it extends, so Mike's releases come in without
clashing with it. Each section names the file and section it extends: read
it as part of that one, and where the two disagree, this page is what the
fork does. What a user sees of it is in [../fork.md](../fork.md).

## Fork fields

Extends [types.md](types.md), "Types". Older apps ignore them.

```ts
type Account = {
  // ...Mike's fields, and:
  usageCap?: number     // runner.json accountCaps: most of each 5-hour/weekly window it may use, percent
  spare?: boolean       // runner.json spareAccounts: used only when the pool's other logins are out
  preferred?: boolean   // runner.json preferredAccounts: a new pool thread starts on it while it has
                        // room; a started thread is never moved onto it
}

type ThreadSummary = {
  // ...Mike's fields, and:
  contextLong?: "gentle" | "firm" // contextTokens has passed runner.json's
                        // contextNudge thresholds (Long threads)
  continuing?: true     // writing the handoff for Continue in a new thread
  continuedIn?: { threadId: string, title: string } // carried on there (Long threads)
}
```

`keepAwake` in `Settings` ([types.md](types.md)) covers one more thing
here: the Mac also stays awake while the runner builds an update of itself.

`threads.land` ([connection.md](connection.md)) also takes `here?: boolean`:
land with the whole check on this machine (`tb land --here`, up to 3 hours).
Without it, if no check host could be reached (exit 68), a second card,
looked at afresh, offers the same.

## Long threads

Every model call in a thread re-reads its whole conversation, so a long
one costs more each turn and keeps track of early details less well. The
CLIs only compact near the window's end, so the runner says when a thread
has got long: `contextLong` on its summary is `"gentle"` from
`contextNudge.gentle` context tokens (150,000) and `"firm"` from
`contextNudge.firm` (250,000), both in runner.json; `"contextNudge": false`
turns it off. The Mac app shows a card by the composer between turns,
with three choices:

- **Compact** sends `/compact` (Claude and Codex both have it). When a
  `/compact` turn completes and no newer context count came in during it,
  the runner drops `contextTokens` until the next model call reports one,
  so the card goes.
- **Continue in a new thread** is `threads.continueFresh` (below). The
  runner sends the thread a message (no `origin`, as Mike asked for it)
  asking for a short handoff: what's done, decisions, open items and key
  files. When that turn completes with a reply, it starts a new thread in
  the same folder (the repo's main checkout for a thread with a live
  worktree, so the new one gets its own, and the message names the old
  branch), on the same pool (or pinned login), model, effort, permission
  mode and projects, with the handoff as its first message and `startedBy`
  `{ kind: "thread", label: "Continued", threadId, threadTitle }`. The old
  thread gets `continuedIn` and a `system.note`, and is left where it is.
  A turn that fails, is stopped or says nothing gets a `system.note` and
  no new thread. `continuing` is set while the handoff turn runs.
- **Not now** is the app's own: it hides the card for that thread until it
  reaches the next level, or its context drops (a compact) and grows back.

| Method | Params | Result |
|---|---|---|
| `threads.continueFresh` | `{ threadId }` | `{ turnId }`. Continue in a new thread: sends the thread a message asking its agent for a handoff, and once that turn completes starts a new thread with it. `-32020` busy while a turn is running or a handoff is already being written |

It's on this runner's own threads only: another runner's, the phone and the
website don't have it (`runner/src/parity.ts`).

The agent is asked too, when a job ends: end_turn refuses a card from a
turn whose `update_project` went through (`updatedProjectThisTurn`) in a
thread at 200,000 context tokens or more (`LONG_THREAD_TOKENS`), with
an error result starting `Not ended: this thread has grown long, and you
saved where its work stands this turn` (`longThreadNudge`). It asks the agent
to offer a fresh thread in `next` or an ask, and to write a handoff and
`create_thread` if the user takes it. Once a job: not again within three
cards (`LONG_THREAD_EVERY`), once a turn in memory for a Codex sub-agent. A card
that already offers one (a fresh or new thread, or a handoff), archives,
snoozes or waits on threads is taken at once, as is one in a thread another
thread started or already `continuedIn`. The same card sent again (needs,
asks and next unchanged) is refused again (`SAME_CARD_LONG_THREAD`) until it
changes. Since 1 Dec 2026: a thread chained seven jobs, saved its project's
state eight times and reached ~485K tokens without the offer David's
CLAUDE.md asks for.

## The fork's end_turn notes

Extends [needs-you.md](needs-you.md), "Needs you". The fork's notes are in
`runner/src/fork-notes.ts`, checked once in each end_turn handler, after
Mike's dead-end note and before his own project and plain-card notes. Each
is an error result, so the agent fixes its card and calls again. The fork
had its own rules for those two of Mike's notes until his releases of 22
and 23 Dec 2026 brought his: the plain-card note comes once a turn, and the
project-step note once, with a second call taken as it is.

- **A start request that went unanswered.** Extends
  [runners.md](runners.md), "Asking another runner": a start card that
  closes unanswered (the hour, or a restart) doesn't end the matter. The
  tool tells the agent to end its turn with needs "you" and an ask to start
  it ("Ask again", which calls `create_thread` again and brings the card
  back, or "Drop it"), and `end_turn` refuses a card without needs "you"
  once that turn (`START_UNANSWERED`; added 8 Dec 2026, after two of
  raven's requests sat unseen for days).
- **The long-thread offer**, and the same card sent straight back after it
  (Long threads, above).
- **Nothing after the card.** On Claude any other tool after an accepted
  end_turn is refused too, by a PreToolUse hook (`AFTER_END_TURN`), until a
  message or wake note is handed over (1 Dec 2026: a second reply buried the
  first).

## Connectors

Extends [panels.md](panels.md), `connectors.configure`. Two more actions are
for `tb` outside a thread. `link` with an `id` returns the status plus
`signInUrl`, the page Open would show, for a runner with no browser (in local
mode its code works once, for two minutes). `limitLogin` with `login` and
`services` (a list of ids, or null for no limit) holds that login's threads
to those services, kept in `choices.json` as `logins`.

`setup: "agent"` also marks Google Drive, Docs and Sheets, which share one
client and sign-in and are added together. `connectors.saveClient` takes a
client ID ending in `.apps.googleusercontent.com` for them, writes
`secrets/clients/google-drive.json`, and accepts keys only for a catalog entry
on Google's own server (`https://drivemcp.googleapis.com/mcp/v1self` and its
docs and sheets twins).

## Projects and slash commands

Extends [projects.md](projects.md), "Projects": an empty `editNotes` list
is no edits, not a refusal.

Extends [threads.md](threads.md), "Slash commands": a `userOnly` command
named partway through a message is shown dimmed there, not left out, and
moved to the start of the message when picked.

## Silent turns

Extends [updates.md](updates.md), "Frozen CLIs". A turn can also go quiet
with nothing frozen. On 11 Dec 2026 a thread carried on after a restart
while the Mac had no network: its CLI started, sent its first request and
heard nothing, then the Mac slept. The thread said "running" for 20 hours
with nothing on its card. A CLI retries a dead network by itself without a
word, and its main thread sits in `kevent`, so frozen CLIs doesn't see it.

So every minute the runner (silent-turns.ts) looks for turns, of any
provider, whose CLI has said nothing for 10 minutes with no tool call open
(a command, a subagent or a tool of any kind makes a turn quiet because of
it), leaving out any waiting on an approval and any frozen CLIs has already
told about. The thread gets a `system.note` saying there's been no word and
the network may be down, once a turn, and goes in Needs you (`forceUnread`).
The turn keeps running. The CLI's next output takes it out of Needs you, with
no second note.

A machine waking from sleep, or a box resumed, shows as the wall clock
jumping (clock-jump.ts). After a pause of 5 minutes or more, each turn going
gets a `system.note` saying the machine was asleep or paused and for how
long, and quiet is counted from the wake, for this check and frozen CLIs
alike. A sweep that comes long overdue is the wake itself, and looks at
nothing.

## Trust and patches

Extends [trust.md](trust.md), "Trusting a repo's patches", where it lists
what the follow can't follow: of the programs on PATH, a check a thread that
asks first wants approved may run only ones a Claude Code hook may run (the
hook's strict follow, `checkCardProblem`), and the fork counts `aws` among
them, only for a call that only reads (`awsReads`): `describe-`, `list-`
and `get-` calls and `wait`, every word known now, none in
`AWS_SECRET_CALLS` nor ssm's with `--with-decryption`, no `file://`, input
file, other endpoint or certificates, not a profile or account in
`AWS_REFUSED_PROFILES` and `AWS_REFUSED_WORDS`, and nothing in its
environment the check sets, exports or hands it, while what it could write
goes to the write rules.

Extends [trust.md](trust.md), "Trusting a folder's Claude Code hooks", on
what the folder check can't read: a repo met on a walk for agents, skills
and commands (nested skills, outside git, or through a link to a folder) is
listed by its git, not walked, up to 500.

Extends [patches.md](patches.md), "Patches": to read the thread itself from
a patch, read the file, not the runner:
`$THREADBEAR_HOME/threads/<threadId>/events.ndjson` (one event per line, as
`threads.events` returns them; `sh` has `THREADBEAR_HOME` set). `tb` from
`sh` works in a home patch (`~/.threadbear/patches`) and is refused in a
project's patch (`tb` isn't a script approved with it). Even where it works
it calls back into the runner that's waiting on the patch, and fails now and
then (`ECONNRESET`, "didn't prove itself in time" on a busy runner, 19 Nov).
`sh` rejects only on a non-zero exit, and a pipe's is its last command's: a
`tb events ... | jq` whose `tb` failed exits 0 with jq's empty output (and
`tb`'s error mixed in, as `sh` returns stderr with stdout), so the patch
shows nothing rather than an error.
