// A personal cloud runner's machine on Fly as a state machine
// (docs/cloud-runner.md, docs/lifecycles.md): made once, woken for each
// message after that (cloudRunner.ts), moved to newer releases while it's
// asleep, and deleted. Whatever goes wrong
// before its runner checks in ends in `removing`, so a setup that failed
// never leaves a machine or disk being billed.
//
// Each step on Fly is an action (cloudHost.ts) that looks at what's there
// before it does anything, so one run twice changes nothing. The owner's
// calls carry the owner key in their args, and cloudHost.ts checks it
// before it sends.
import { defineMachine } from '@convex-dev/state-machines';
import { v } from 'convex/values';
import { appSchema } from './schema';
import { internal } from './_generated/api';
import type { Id } from './_generated/dataModel';
import type { MutationCtx } from './_generated/server';
import { CREATE_MS, HOST_BOOT_MS, REMOVE_MAX_MS, TRY_MS, UPDATE_MS } from './cloudHostStates';

// Its key stops working at once. A try at making it that's still out there
// (or was late to start) is over by `settledAt`. The first look at Fly is now, and it's
// looked at again until nothing's left and nothing could still be made.
async function remove(ctx: MutationCtx, row: { _id: Id<'cloudHosts'>; runnerId: string; keyId: Id<'runnerKeys'> }, settledAt: number, error?: string) {
  await ctx.scheduler.runAfter(0, internal.cloudHost.dropKey, { runnerId: row.runnerId, keyId: row.keyId });
  await ctx.scheduler.runAfter(0, internal.cloudHost.destroy, { hostId: row._id });
  return { kind: 'removing' as const, settledAt, retryAt: Date.now() + TRY_MS, tries: 0, ...(error ? { error } : {}) };
}

const backOff = (tries: number) => Math.min(TRY_MS * 2 ** Math.min(tries, 10), REMOVE_MAX_MS);

export const cloudHost = defineMachine(
  appSchema,
  {
    name: 'cloudHost',
    table: 'cloudHosts',
    field: 'hostState',
    description: "The owner's cloud runner: one machine and disk in a Fly app of its own, made from the app, woken for messages, and deleted when the owner says or when it never came up.",
    callers: {
      owner: "Only the main Mac's runner makes or deletes it.",
      runner: "Only the runner on the machine, on the key it traded its boot token for, says it's up.",
    },
    events: {
      owner: { CREATE: {}, REMOVE: {}, FORGET: {} },
      runner: { READY: {}, BACK: {} },
      server: { CREATED: { machineId: v.string() }, FAILED: { error: v.string() }, GONE: {}, REFUSED: {}, UPDATE: { commit: v.string() }, AWAKE: {}, STARTED: {}, ASKING: {}, REVERTED: {}, STUCK: { error: v.string() } },
    },
    guards: {
      timeLeft: 'It has been tried for less than ten minutes.',
      notAskedYet: 'Fly has not been asked for the old release yet. From then on it can be on its way back whatever Fly answered.',
      settled: 'No earlier try at making it can still be under way.',
      outOfReach: "Fly doesn't take the app's key any more, or this is a copy of another deployment's data, so it can't be deleted from here.",
      neverCameUp: 'It is being deleted because it never came up, not because the owner asked.',
    },
    states: {
      start: { on: { CREATE: { to: 'creating', effect: 'create', description: 'The owner has connected Fly and said who pays: its disk and machine are asked for.' } } },
      creating: {
        description: 'Fly is being asked for its disk and machine.',
        timers: { RETRY: { at: 'retryAt', description: "This try has had long enough, and hasn't said the machine is made." } },
        on: {
          CREATED: { to: 'booting', effect: 'created', description: 'The machine is made and is starting.' },
          FAILED: { to: 'removing', effect: 'failed', description: "Fly said no in a way that trying again won't change." },
          RETRY: [
            { guard: 'timeLeft', effect: 'createAgain', description: 'Another try, which finds whatever the last one made.' },
            { to: 'removing', effect: 'createTimeout', description: 'Ten minutes of trying: whatever was made is deleted.' },
          ],
          REMOVE: { to: 'removing', effect: 'cancel', description: 'The owner cancels: whatever was made is deleted.' },
        },
      },
      booting: {
        description: 'The machine is on, installing the runner and the CLIs. It checks in once they are there.',
        timers: { BOOT_TIMEOUT: { at: 'giveUpAt', description: "Fifteen minutes, and its runner hasn't checked in." } },
        on: {
          READY: { to: 'ready', effect: 'ready', description: "Its runner's first heartbeat. Its boot token stops working." },
          BOOT_TIMEOUT: { to: 'removing', effect: 'bootTimeout', description: 'It never came up, so it is deleted rather than left on.' },
          REMOVE: { to: 'removing', effect: 'remove', description: 'The owner cancels.' },
        },
      },
      ready: {
        description: 'In use: asleep when idle, and woken by a message (cloudRunner.ts).',
        on: {
          UPDATE: { to: 'updating', effect: 'update', description: 'It is asleep with nothing waiting for it, and the main Mac runs another release: it is started on that one.' },
          REMOVE: { to: 'removing', effect: 'remove', description: 'The owner deletes it, with everything on its disk.' },
        },
      },
      updating: {
        description: 'Being started on another release, which it downloads as it boots. Messages for it wait.',
        timers: { RETRY: { at: 'retryAt', description: "It hasn't checked in on that release yet." } },
        on: {
          READY: { to: 'ready', effect: 'updated', description: 'Its first heartbeat on the new release, which is now the one to go back to.' },
          AWAKE: { to: 'ready', effect: 'leftAlone', description: "Fly says it's on after all, so nothing was changed. It's updated another time." },
          STARTED: { effect: 'started', description: 'Fly has started it on that release. If it never checks in now, the release is why.' },
          FAILED: { to: 'reverting', effect: 'notItsFault', description: "Fly said no (its key, the money) in a way that trying again won't change. That says nothing of the release." },
          RETRY: [
            { guard: 'timeLeft', effect: 'updateAgain', description: 'Fly is looked at again, and started if it stopped.' },
            { to: 'reverting', effect: 'revert', description: 'Ten minutes, and the new release never checked in.' },
          ],
          REMOVE: { to: 'removing', effect: 'remove', description: 'The owner deletes it.' },
        },
      },
      reverting: {
        description: "The new release never came up: the last one that worked, still on its disk, is being put back. A release that was started and never checked in isn't tried again. No runner on it takes a message meanwhile.",
        timers: { RETRY: { at: 'retryAt', description: "Fly hasn't said the old release is back." } },
        on: {
          REVERTED: { to: 'ready', effect: 'reverted', description: 'Asleep on the release it had, and woken by the next message as before.' },
          READY: { to: 'ready', guard: 'notAskedYet', effect: 'updated', description: 'The new release came up late, before Fly was asked for the old one, so it is kept.' },
          ASKING: { effect: 'asking', description: 'Fly is about to be asked for the old release. From here this goes on until that one is back.' },
          BACK: { to: 'ready', effect: 'reverted', description: 'A heartbeat from a runner that says it is on the old release, however it was started: there is nothing to put back.' },
          STUCK: { effect: 'stuck', description: "Fly won't let it be put back. The owner is told why, messages fail with that, and it goes on being tried." },
          RETRY: { effect: 'revertAgain', description: 'Fly is asked again, up to an hour apart.' },
          REMOVE: { to: 'removing', effect: 'remove', description: 'The owner deletes it.' },
        },
      },
      removing: {
        description: 'Its key is dead, and its machine, disk and app are being deleted. This goes on until Fly says they are gone.',
        timers: { RETRY: { at: 'retryAt', description: "Fly hasn't said it's all gone." } },
        on: {
          GONE: [
            { to: 'failed', guard: 'neverCameUp', effect: 'gone', description: 'Nothing is left on Fly. What went wrong is kept for the owner.' },
            { to: 'removed', guard: 'settled', effect: 'removed', description: 'Nothing is left on Fly, and the row goes in this step.' },
          ],
          REFUSED: { effect: 'refused', description: "Fly turned the app's key down: the owner is asked to delete the app on fly.io. It goes on being tried." },
          RETRY: { effect: 'removeAgain', description: 'Fly is asked again.' },
          FORGET: { to: 'removed', guard: 'outOfReach', effect: 'removed', description: 'The owner says they have deleted the app on fly.io themselves, or a copy of the data lets go of it.' },
        },
      },
      failed: {
        description: "It never came up, and nothing of it is on Fly. The owner can see why, and set one up again.",
        on: { REMOVE: { to: 'removed', effect: 'removed', description: 'The owner puts it away, or sets up another.' } },
      },
      removed: { description: 'Gone: the row is deleted in the step that put it here.' },
    },
  },
  {
    callers: { owner: () => true, runner: () => true },
    guards: {
      timeLeft: (_ctx, { state }) => state.giveUpAt > Date.now(),
      notAskedYet: (_ctx, { state }) => state.asked !== true,
      settled: (_ctx, { state }) => state.settledAt <= Date.now(),
      outOfReach: (_ctx, { row, state }) => state.refused === true || row.url !== process.env.CONVEX_CLOUD_URL,
      neverCameUp: (_ctx, { state }) => state.error !== undefined && state.settledAt <= Date.now(),
    },
    effects: {
      // cloudHost.ts add schedules the first try, as the row has no id yet.
      create: async () => ({ kind: 'creating' as const, retryAt: Date.now() + TRY_MS, giveUpAt: Date.now() + CREATE_MS }),
      createAgain: async (ctx, { id, state }) => {
        await ctx.scheduler.runAfter(0, internal.cloudHost.provision, { hostId: id });
        return { ...state, retryAt: Date.now() + TRY_MS };
      },
      created: async (_ctx, { event }) => ({ kind: 'booting' as const, machineId: event.machineId, giveUpAt: Date.now() + HOST_BOOT_MS }),
      failed: async (ctx, { row, state, event }) => remove(ctx as unknown as MutationCtx, row, state.retryAt + TRY_MS, event.error),
      createTimeout: async (ctx, { row }) => remove(ctx as unknown as MutationCtx, row, Date.now() + TRY_MS, "Fly couldn't make the machine. Try again in a while."),
      cancel: async (ctx, { row, state }) => remove(ctx as unknown as MutationCtx, row, state.retryAt + TRY_MS),
      ready: async (ctx, { id, state }) => {
        await ctx.db.patch('cloudHosts', id, { bootTokenHash: '' });
        return { kind: 'ready' as const, machineId: state.machineId, at: Date.now() };
      },
      bootTimeout: async (ctx, { row }) => remove(ctx as unknown as MutationCtx, row, Date.now(), "The machine started, but its runner didn't check in within 15 minutes."),
      remove: async (ctx, { row }) => remove(ctx as unknown as MutationCtx, row, Date.now()),
      // `triedAt` before anything is asked of Fly, so one that goes wrong isn't begun again at once.
      update: async (ctx, { id, row, state, event }) => {
        await ctx.db.patch('cloudHosts', id, { release: { ...row.release, triedAt: Date.now() } });
        await ctx.scheduler.runAfter(0, internal.cloudHost.changeRelease, { hostId: id, back: false, commit: event.commit });
        return { kind: 'updating' as const, machineId: state.machineId, commit: event.commit, retryAt: Date.now() + TRY_MS, giveUpAt: Date.now() + UPDATE_MS, tries: 0 };
      },
      updateAgain: async (ctx, { id, state }) => {
        await ctx.scheduler.runAfter(0, internal.cloudHost.changeRelease, { hostId: id, back: false, commit: state.commit });
        return { ...state, tries: state.tries + 1, retryAt: Date.now() + TRY_MS };
      },
      updated: async (ctx, { id, row, state }) => {
        const { failed: _failed, ...release } = row.release ?? {};
        await ctx.db.patch('cloudHosts', id, { commit: state.commit, release });
        return { kind: 'ready' as const, machineId: state.machineId, at: Date.now() };
      },
      leftAlone: async (ctx, { id, row, state }) => {
        const { triedAt: _triedAt, ...release } = row.release ?? {};
        await ctx.db.patch('cloudHosts', id, { release });
        return { kind: 'ready' as const, machineId: state.machineId, at: Date.now() };
      },
      revert: async (ctx, { id, state }) => {
        await ctx.scheduler.runAfter(0, internal.cloudHost.changeRelease, { hostId: id, back: true, commit: state.commit });
        return { kind: 'reverting' as const, machineId: state.machineId, commit: state.commit, retryAt: Date.now() + TRY_MS, tries: 0, blame: state.started === true };
      },
      notItsFault: async (ctx, { id, state }) => {
        await ctx.scheduler.runAfter(0, internal.cloudHost.changeRelease, { hostId: id, back: true, commit: state.commit });
        return { kind: 'reverting' as const, machineId: state.machineId, commit: state.commit, retryAt: Date.now() + TRY_MS, tries: 0, blame: false };
      },
      started: async (_ctx, { state }) => ({ ...state, started: true }),
      asking: async (_ctx, { state }) => ({ ...state, asked: true }),
      stuck: async (_ctx, { state, event }) => ({ ...state, error: event.error }),
      revertAgain: async (ctx, { id, state }) => {
        await ctx.scheduler.runAfter(0, internal.cloudHost.changeRelease, { hostId: id, back: true, commit: state.commit });
        // Fly not answering for minutes is as much a reason as its saying no.
        const error = state.error ?? (state.tries >= 2 ? "Fly isn't answering, so Cloud couldn't be put back on the release that worked. It goes on trying." : undefined);
        return { ...state, ...(error ? { error } : {}), tries: state.tries + 1, retryAt: Date.now() + backOff(state.tries) };
      },
      reverted: async (ctx, { id, row, state }) => {
        if (state.blame) await ctx.db.patch('cloudHosts', id, { release: { ...row.release, failed: state.commit } });
        return { kind: 'ready' as const, machineId: state.machineId, at: Date.now() };
      },
      refused: async (_ctx, { state }) => ({ ...state, refused: true }),
      removeAgain: async (ctx, { id, state }) => {
        await ctx.scheduler.runAfter(0, internal.cloudHost.destroy, { hostId: id });
        return { ...state, tries: state.tries + 1, retryAt: Date.now() + backOff(state.tries) };
      },
      gone: async (ctx, { id, state }) => {
        // Nothing left for the key to reach.
        await ctx.db.patch('cloudHosts', id, { sealed: '', bootTokenHash: '' });
        return { kind: 'failed' as const, error: state.error ?? '', at: Date.now() };
      },
      removed: async () => ({ kind: 'removed' as const, at: Date.now() }),
    },
  },
);
