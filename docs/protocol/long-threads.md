# Runner protocol: Long threads

Part of the runner protocol. [docs/protocol.md](../protocol.md) has the rules for all of it and which file each section is in.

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
- **Continue in a new thread** is `threads.continueFresh`. The runner
  sends the thread a message (no `origin`, as Mike asked for it) asking
  for a short handoff: what's done, decisions, open items and key files.
  When that turn completes with a reply, it starts a new thread in the
  same folder (the repo's main checkout for a thread with a live worktree,
  so the new one gets its own, and the message names the old branch), on
  the same pool (or pinned login), model, effort, permission mode and
  projects, with the handoff as its first message and `startedBy`
  `{ kind: "thread", label: "Continued", threadId, threadTitle }`. The old
  thread gets `continuedIn` and a `system.note`, and is left where it is.
  A turn that fails, is stopped or says nothing gets a `system.note` and
  no new thread. `continuing` is set while the handoff turn runs.
- **Not now** is the app's own: it hides the card for that thread until it
  reaches the next level, or its context drops (a compact) and grows back.

The agent is asked too, when a job ends: end_turn refuses a card from a
turn whose `update_project` went through (`updatedProjectThisTurn`) in a
thread at 200,000 context tokens or more (`LONG_THREAD_CONTEXT_TOKENS`), with
an error result starting `Not ended: this thread has grown long, and you
saved where its work stands this turn` (`longThreadNudge`). It asks the agent
to offer a fresh thread in `next` or an ask, and to write a handoff and
`create_thread` if the user takes it. Once a job: not again within three
cards (`LONG_THREAD_EVERY`), once a turn in memory for a Codex sub-agent. A card
that already offers one (a fresh or new thread, or a handoff), archives,
snoozes or waits on threads is taken at once, as is one in a thread another thread started or already `continuedIn`.
The same card sent again (needs, asks and next unchanged) is refused again (`SAME_CARD_LONG_THREAD`) until it changes.
Since 1 Dec 2026, in David Clark's fork: a thread chained seven jobs, saved
its project's state eight times and reached ~485K tokens without the offer
his CLAUDE.md asks for.
