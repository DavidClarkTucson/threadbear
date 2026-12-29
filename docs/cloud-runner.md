# Cloud runner on Fly

One private Linux machine in your own Fly account, shared by all the threads
you send there. It's an ordinary [runner](protocol/runners.md#personal-cloud-runner)
with a key of its own. Its disk keeps its threads and files while it sleeps,
and a message wakes it, with your Mac on or off. Behind the `cloudRunner`
[experiment](experiments.md). It replaced a machine per thread, taken
out on 28 Dec 2026.

**An awake machine costs money, and so does its disk while it sleeps.** See
[Fly pricing](https://fly.io/docs/about/pricing/). The encrypted 10 GB
volume has automatic backups turned off, so push work you want to keep.

## Setting it up

The main Mac's runner does this for the person at the app
(`cloudRunner.*` in [the protocol](protocol/connection.md)). A thread's key
is refused, as someone pays for it, and so are the runner's own jobs, which a
thread can write ([cloud-methods.ts](../runner/src/cloud-methods.ts)).

The window says what a cloud runner is, then where it runs, before any of
this. Fly is the only provider. Request a provider opens a GitHub issue for
the person to post, and Have an agent add one opens a new thread in their
copy of Threadbear with the words for it. It also asks how big the machine is:

| Size | On Fly | About, while awake |
|---|---|---|
| Small | 2 shared CPUs, 2 GB | 2¢ an hour |
| Medium | 4 shared CPUs, 4 GB | 5¢ an hour |
| Large | 8 shared CPUs, 8 GB | 10¢ an hour |

What each is on Fly is in [cloudFly.ts](../convex/cloudFly.ts) and the prices,
from Fly's dearest region, in [cloud.rs](../desktop/core/src/cloud.rs). The
size is kept for the machine's life: to change it, delete Cloud and make
another.

1. **Sign in to Fly.** [fly-connect.ts](../runner/src/fly-connect.ts) opens
   the same browser sign-in as `flyctl`, with PKCE and a listener on
   127.0.0.1 for 15 minutes.
2. **Say who pays.** The name "Personal" alone doesn't tell you, as an
   account can have two, so the app shows Fly's own short name as well. An
   organization with no way to pay is refused.
3. **One app, one key.** It makes a Fly app for this runner alone, on a
   private network of its own, and a deploy key that lasts a year. Fly's
   deploy keys can also add tunnels into the organization's private networks,
   so [fly-key.ts](../runner/src/fly-key.ts) limits it to the one app before
   it leaves the Mac. A key it can't limit isn't used. Then it ends the Fly sign-in, which was only ever in
   memory. If Fly won't end it, `create` says so.
4. **The machine.** The key goes to your Convex deployment, which makes the
   disk and machine in the Fly region nearest your Mac, or where Fly is moving
   that region to, as it closes 11 of them by the end of March 2027.

Setup gives your deployment `BOX_SEAL_KEY` if it has none: 32 random bytes in
base64, which seal the app's Fly key there. Change it and the sealed key can't be
read. Your deployment must be able to reach the release your Mac runs on
`mikecann/threadbear`, as the machine installs that.

### The first thread

Cloud is in Runs on before it exists, and picking it opens its setup in a
window ([cloud_setup.rs](../desktop/gpui/src/cloud_setup.rs)). A thread sent
to it waits on the Mac while it's set up, then starts there ([cloud-start.md](protocol/cloud-start.md)).
Later threads go the same way, in seconds when it's awake.

- **Logins.** With "Use this Mac's Claude logins", each login with a year-long
  token goes to the machine sealed to its own key, as in
  [settings.md](protocol/settings.md).
- **Codex.** OpenAI wants a sign-in for each machine, so your Mac's never goes.
  The first Codex thread sent there shows a code on its card, which you type on
  ChatGPT's page. Settings > Runners does the same, and adds more accounts. It's
  Codex's own sign-in ([codex-sign-in.ts](../runner/src/codex-sign-in.ts)), so it
  needs device code sign-in turned on in ChatGPT's security settings.
  Your Mac opens only OpenAI's own page for it. It can't tell whether the code
  is the one Codex got there: someone who had taken the machine over could show
  you one of their own, and approving it would sign them in. They would have
  every login on that machine by then anyway.
- **Gemini, Grok and OpenCode** can't run there yet.
- **Repos.** Each thread gets a copy of its own, `~/work/<repo>-<start of its
  id>`, on the branch the Mac was on as origin has it. See
  [A copy for each thread](#a-copy-for-each-thread).
- **GitHub.** A repo it can't fetch asks for GitHub's own sign-in, with a code
  you enter on github.com. The Mac's GitHub token is never read. The one GitHub
  gives stays on the machine's disk, where every agent there can use it.

### A copy for each thread

`~/work/<repo>` is cloned once and fetched for each new thread. The thread's
own copy is a local clone of that ([cloud-copies.ts](../runner/src/cloud-copies.ts)):
the history is hard-linked, so it takes no more disk, only the files do. It has
origin's branches, and none that threads made in the first one. Its `origin` is the
real one. If origin hasn't got the branch asked for, it starts on origin's
default, looked up again with each fetch, and says so. If Cloud can't tell which
that is, the start fails. `cloud-copies.json` in the data folder says which
thread each is for.

These work in `~/work/<repo>` itself, as every thread did before:

- threads that started there before copies, or whose Mac is too old to say
  which thread it's asking for;
- a repo whose own `.threadbear/worktree.json` gives threads a worktree
  ([thread-worktrees.md](thread-worktrees.md)), which is made from there.

A thread started on Cloud any other way (its sub-threads, one from the phone)
works in the folder it's given, which can be another thread's copy.

When a thread is archived or deleted its copy goes, to leave room on the
disk, once nothing of it is still running and origin itself has been asked what
it has. It stays, and the thread says why, if there's any of:

- a change that isn't committed, a new file, or a stash;
- a commit on any branch, or on none, that isn't on origin. One cherry-picked
  or rebased into the branch the thread started from counts as there, and so does
  a branch squashed into it, whose own commits are in the `.git` that's kept;
- a tag origin hasn't got, or has on something else, unless it's as origin had it
  when the copy was made;
- a git worktree or submodule in it, anything where the empty folder of a submodule
  nobody checked out would be, or another git repo anywhere inside, a bare one too,
  folders git ignores included (it gives up, and the copy stays, after a million
  files or a minute);
- another thread still using it, one just archived too, or one about to start in it.
  One moved to another folder still is while a turn, hook or action it left there runs;
- a program running in it, such as a shell an agent sent there;
- something else in the folder's place, such as a link;
- no answer from origin within a minute, or anything that stopped it looking.

It's looked over again after origin has answered, then moved out of `~/work` in
one step and looked over once more there. Anything new puts it back, as does the
next wake if Cloud stopped halfway.

Files git ignores (installed dependencies, builds, a local `.env`) go with it.
Its `.git` stays for 14 days in `removed-copies` in the data folder, which only the
runner's own account can open, for what those checks can't see: a commit only the reflog
has, or the repo's own config. The thread says where. Its history is shared with
`~/work/<repo>` by hard links, so it takes about 0.1 MB. If that one repacks (`git gc`), the
old pack stays until the last copy that has it goes, once for all of them. A copy that
repacked itself takes a whole history of its own.

One that stayed is looked at again a day later, on the next wake, as is one whose
thread never came. A thread brought back gets its copy again in the same
place, which is kept for it, with its next message: on the branch it was on if origin
still has that, else the one it started from, and its agent is told. If its part of
the repo has gone, or is a link out of the copy now, it works at the top.

### Who holds what

| Secret | Where | Reaches |
|---|---|---|
| Your Fly sign-in | the Mac runner's memory, until the app's key is made | your whole Fly account |
| The app's Fly key | your Convex deployment, sealed | makes, wakes and deletes machines in that one app |
| The boot token | the machine's settings | says which key is the runner's, once, before it first checks in |
| Claude logins you share, and its own to Codex and GitHub | the machine's disk | those accounts, for every agent on the machine |
| The runner key | the machine's disk, where it's made | that runner's own threads and commands |

Convex can wake the machine for a year without your Mac. The price is that
whoever controls the deployment can also create machines in that one app.
The machine never has a Fly key. Anyone you let into that Fly organization
can reach the machine and its disk, so they can act as the runner.

### Lifecycle

[cloudHostMachine.ts](../convex/cloudHostMachine.ts) holds it: `creating`,
`booting`, `ready`, `updating`, `reverting`, `removing` and `failed`. Each step on Fly lists what's
there first, so a lost answer never makes a second machine.

- Making it is tried again every 90 seconds for up to 10 minutes.
- The first boot has 15 minutes to check in. It downloads the release, its
  packages and the CLIs.
- Anything that fails goes through `removing` first, so `failed` means
  nothing is left on Fly.
- One step on Fly runs at a time, so two tries never overlap.
- Its runner key can't be revoked or replaced by itself: without one it
  couldn't ask whether to sleep, and would stay on.
- Deleting revokes the runner key at once and goes on, up to an hour apart,
  until the app itself is gone, with the machine and disk in it.
  Anything you put in that app yourself is left alone, and so is the app.
- If Fly stops taking the app's key first, only you can delete the app, on
  fly.io. Saying you have (`gone`) then puts the runner away here.
- A copy of the data on another deployment never touches the machine.
  Deleting the runner there only drops the row.

### Tools

The machine's own [boot step](../convex/cloudFly.ts) puts the release on the
disk and hands over to [fly-runner.sh](../runner/scripts/fly-runner.sh),
under the unprivileged `node` user, with its home at `/data`. The image
brings Node and git. Each boot then runs the
[tools script](../runner/scripts/cloud-tools.sh), which puts Claude Code and
GitHub's `gh` in `/data/.local/bin` when they aren't there, checking each
download first. The runner installs its own Codex and keeps Claude Code and
Codex up to date, as on any machine. Fly's disk reads about 16 MB a second,
so the runner remembers its check of the Codex files
([codex-integrity.ts](../runner/src/updates/codex-integrity.ts)) and reads
again only the ones that changed, instead of all 600 MB at every wake. If a download fails the runner starts
without that tool and the next boot tries again. Signing in is still by hand.
The image has no bubblewrap, jq, lsof or rsync.

## Waking

The [command queue](protocol/runners.md#personal-cloud-runner) handles both
the phone and the Mac. A message from another agent waits until the next
start, and so does [tidying](#tidying-while-its-asleep). The Mac shows the runner as reachable even after its
last heartbeat ages out. Convex checks that the machine is the one it made,
and that the message is still waiting, right before it starts it.

A thread there that hibernates until a set time starts it too, when that time comes
(`cloudRunner:due`), whoever set it. Cloud then ends the hibernation itself, as it would
have awake, with its note, unread mark and notification. The backend never ends one.

- Each thread's time has its own look (`cloudTidy.ts` `noteSleep`), booked when that time
  changes, the thread moves here or it's brought back from the archive. It does nothing if
  the row says otherwise by then. Threads due together share a start, and an archived
  thread doesn't start Cloud.
- A start Fly turns down is tried again as a message's is, then every hour for a day. After
  that the thread comes back when Cloud next starts. While Cloud changes release, it looks
  again each minute.
- One time gets three starts at most, however many threads are due then: a start Fly took
  counts even if Cloud was never heard from after it, and the next waits 90 seconds or more.
- If Cloud starts and is heard from, but dies before it has ended the hibernation, it isn't
  started again for that time: the thread comes back when Cloud next starts.
- Rarely, after a crash, a hibernation that already ended is done again from the queue,
  and you're notified of it a second time.

## Tidying while it's asleep

Archiving a thread, bringing it back, hibernating it to a time (or waking it),
starring, renaming and marking it seen are bookkeeping, not work, so none of
them starts the machine. They show at once on the Mac, the phones and the
website, and Cloud does them when it next wakes. The commands stay queued, and
`convex/cloudTidy.ts` shows them over the rows Cloud last sent:

- A thread tidied this way has a `cloudTidies` row: Cloud's own values for its
  `threads` and `threadIndex` rows, and the changes over them, in order. What you see
  is always the one with the other over it. What Cloud sends only ever changes its own
  values, so the older row it sends as it wakes changes nothing you see.
- Only what somebody asked for is shown this way. A hibernation that runs out is
  Cloud's to end ([Waking](#waking)).
- A change goes when Cloud proves it has it. The runner does the `update`, sends both of
  the thread's rows once any older write of them is over, and only then finishes the
  command, with `rowsSent` (API 199). When a row or a take came is never evidence. The thread is
  saved to disk before its rows go, and a save or a row that fails is no proof: it tries
  again after 2 seconds, then twice as long each time up to a minute.
- A row too big for the backend isn't sent (`setThreadIndex` answers with `skipped`), so
  `rowsSent` is false, and the change is put to the old row, which stays until one fits.
- Of one thing (archived or not, hibernating, star, name, seen) only the last change
  counts. It ends the one before at once if that came from the same device and Cloud
  hasn't taken it. Another device's, or one Cloud has taken, stays under it until Cloud has done the
  later one, so it stands again if the later one's device is signed out first.
- Such a command is marked `kept` as it's queued, whether Cloud is asleep, awake or
  changing release. `relay:commandState` and `phone:command` answer `done` for it while it
  waits, so every app settles, older ones too. If Cloud won't do it after all, or
  whoever asked was signed out before Cloud had it, the thread goes back to how Cloud has it.
  The same goes for an owner key that was retired: its tidying ends within the hour, or as soon as
  Cloud starts, sends that thread's row or takes anything for it.
- A `kept` command doesn't expire. One that Cloud took and never finished waits again as
  itself, with its own id and time: as Cloud next starts, or when its three hours are up. Doing it
  twice changes nothing. Cloud can't take anything later for the thread, a message say,
  before it has finished it (`retryLater`), and a message waiting for that isn't failed as
  long as Cloud is up.
- As it wakes, Cloud does what was asked, in order, then ends the hibernations that ran out
  or were until it started (`Runner.holdSnoozes`), unless what was asked ended them or
  put the thread away again. If it stopped with something in hand, that goes back in its
  queue first: until it has (`askingAgain`), its heartbeats say there's more to come
  (`cloudIdle.changing`), and it ends none.
- Seen means seen up to when it was asked. What came after that stays unread, on the
  rows and once Cloud has done it: a reply, a hibernation ending, or a note for you
  (`newsAt` on the row, `Runner.markUnread`).
- Deleting Cloud drops the tidying with it. Its threads stay as they're shown.
- A Cloud on a release from before API 199 doesn't say its rows have gone. Its change
  is held for 15 seconds after it says it's done, which is nearly always enough. It also marks a
  thread seen up to when it does it, not when it was asked. Cloud moves to your Mac's release by
  itself, so this is short.

What only Cloud can do isn't shown early. Hibernating in words (its model reads
them) and Not it, keep waiting start the machine. A thread's access is never
changed late: with Cloud asleep it fails, as with any runner that doesn't answer in 15
seconds. A model, effort or login picked while it sleeps waits, and counts
from the next message. An archived thread's copy of its repo goes when Cloud next
wakes. Hibernating until it restarts ends the second time it starts after that, as
it's only put away on the first.

A laptop that's shut isn't Cloud: its commands wait, and its rows stay as it sent them.

## Sleep and crash recovery

The machine shuts down after five minutes with all its threads
idle. A turn, command, background job, hook or move keeps it up. So does
a sign-in to GitHub or Codex while its code is out, and an active schedule assigned to this runner, since a stopped runner cannot
fire a local timer. Pause those schedules to let it sleep. For a short
test set `CLOUD_RUNNER_IDLE_SECONDS` on the deployment to an integer from
10 to 7200. The runner picks it up on its next heartbeat.

Before exiting it sends outstanding changes to Convex and checks the
queue again. A message arriving during shutdown stays in the queue while
Convex waits for the machine to stop and starts it again. If the runner
can't confirm the queue is clear, it stays up. A machine that's running still
shuts down when idle after its Fly key has run out, but nothing can wake it then.

Fly [retries a crash](https://fly.io/docs/machines/guides-examples/machine-restart-policy/)
up to three times in five minutes. A normal idle exit leaves the machine
stopped. An explicit runner restart uses one of the retries. The next boot reads interrupted turns from disk. Once a runner
has taken a command, Convex won't hand it out again, unless it's only
[tidying](#tidying-while-its-asleep). A crash between the
take and saving the message can leave delivery uncertain. Check the thread
and the result of any external action before retrying.

## Keeping it current

It moves to the release your main Mac runs, by itself, while it's asleep. The
backend does it ([cloudHost.ts](../convex/cloudHost.ts), `considerUpdate`), so
it reaches a machine whose own runner knows nothing of this.

1. A Mac release that has stayed up for a minute is offered to the backend, then
   again every hour ([cloud-runner.ts](../runner/src/cloud-runner.ts)). Only
   one GitHub says is on `mikecann/threadbear`'s main, and only with the
   owner key.
2. The backend looks when it's offered one and 45 seconds after Cloud goes to sleep.
   It goes on only if Cloud is asleep, nothing is waiting for it, the release is
   another than it runs and not one that failed, and the last update began over
   20 hours ago. A Mac that has gone back to the release Cloud is on takes the
   newer one back.
3. It changes the commit in the machine's settings through Fly, if Fly says
   the machine is stopped, and starts it. The boot step downloads the
   release beside the old one, as a first boot does. The disk isn't touched.
4. The first heartbeat naming that release makes it the one Cloud is on, and
   until then its runner is given no messages. With
   nothing to do it goes back to sleep after five minutes.

If that heartbeat hasn't come in ten minutes, the old commit is put back and
the machine left asleep. A release Fly started that never checked in isn't tried again;
the next one is, a day later. One Fly wouldn't start (its key, the money, Fly being
down) isn't blamed for that. One that checks in late is kept if Fly hasn't been
asked for the old one yet. Once it may have been, the old one is put back whatever
answer was lost and whoever checks in. Putting it back changes the machine's
settings even if they name that release already, so an update still on its way to
Fly is refused as out of date.

If the old one can't be put back, Settings > Runners says why, messages for Cloud
fail with that reason, and it's tried again, up to an hour apart, until it can be.
A heartbeat naming the old release, however it was started, ends that too. A release
from before API 196 names none, so then it ends when Fly says that one is back. The disk keeps the release it runs and the one
before ([fly-runner.sh](../runner/scripts/fly-runner.sh)). A release that comes up
and breaks later isn't gone back from: the next one replaces it.

**What it costs a message.** Nothing is added to an ordinary wake, which never
updates. One sent during an update waits for the rest of the download and
start, a few minutes at most when it works and about 11 when the release never
comes up. A thread waiting to start there waits for as long, and says Cloud is
updating. Each update is also up to ten minutes of the machine being on.

**Who is trusted.** The owner key can name any commit here, as it can already run
anything on every runner. Cloud's own key could claim a release it isn't on, but
that machine already runs whatever it likes as itself.

A schedule that keeps Cloud awake also keeps it on the release it has. A sign-in
to Codex or GitHub does so only until its code is entered or runs out, so an
update never stops one. Logins, copies and threads are all on the disk
(`/data`), which an update leaves alone.

## Private usage estimate

Convex reads [Fly machine events](https://fly.io/docs/machines/api/machines-resource/)
on boot and shortly after shutdown. Every 15 minutes a live runner also
leaves a delayed check for stops that happen without a goodbye. These
checks only read existing events. To see the most recent 512 completed
intervals, run the internal query on your deployment. The machine ID is in
the `cloudHosts` row. Replace the two
rates with the cost of 30 days of compute and the full volume in your
region. This example uses [Ashburn rates](https://fly.io/docs/about/pricing/)
for two shared CPUs, 2 GB of memory and a 10 GB volume.

```bash
host=${URL#https://}
npx convex run cloudRunner:usage \
  "{\"machineId\":\"$MACHINE\",\"computeUsd30Days\":13.39,\"volumeUsd30Days\":1.5}" \
  --deployment "${host%%.*}"
```

The times are UTC milliseconds. `runningMs` and `stoppedMs` cover observed
pairs of events. `unknownMs` covers gaps between them. The open interval
since the last event is excluded. `null` means there is no complete pair.
Check `from`, `until` and `more` for the covered window. Volume cost covers
that whole window. The estimate omits the stopped root filesystem, traffic,
backups and discounts. Fly's invoice is authoritative.

## Not built yet

- Renewing the app's Fly key before its year is up.
- Its threads stay listed after it's deleted, on a runner that's offline.
