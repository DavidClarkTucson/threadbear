import type { Clock, TimerHandle } from './clock.ts';
import type { Logger } from './log.ts';
import { cliName, providerName } from './providers.ts';

// A turn whose CLI has gone quiet with no command running (docs/protocol/
// updates.md, "Silent turns"). On 11 Dec 2026 a thread carried on after a
// restart while the Mac's network was down: its CLI started, sent its first
// request and heard nothing, then the Mac slept. The thread said "running"
// for 20 hours with nothing on its card. The CLI retries a dead network by
// itself without a word, and the frozen CLI check (frozen-cli.ts) only
// catches a CLI stuck on a file, so nothing said so.
//
// A turn running a command, a subagent or another tool is quiet because of
// that, so only a turn with no tool call open counts. A model answers in a
// stream, so ten minutes with nothing from it is never a long answer.

export const SILENT_MS = 10 * 60_000;
export const SWEEP_MS = 60_000;

export type SilentTurn = { threadId: string; turnId: string; provider?: string; quietMs: number };

type Host = {
  silentTurns(minMs: number): SilentTurn[];
  turnSilent(threadId: string, turnId: string, text: string): void;
};

type Deps = { host: Host; clock: Clock; log: Logger };

export class SilentTurns {
  private deps: Deps;
  private timer?: TimerHandle;
  private lastSweep?: number;

  constructor(deps: Deps) {
    this.deps = deps;
  }

  start(): void {
    this.lastSweep = this.deps.clock.now();
    this.arm();
  }

  stop(): void {
    this.timer?.cancel();
    this.timer = undefined;
  }

  private arm(): void {
    this.timer = this.deps.clock.setTimeout(() => {
      this.sweep();
      if (this.timer) this.arm();
    }, SWEEP_MS);
  }

  sweep(): void {
    const { host, clock, log } = this.deps;
    const now = clock.now();
    const last = this.lastSweep;
    this.lastSweep = now;
    // A sweep long overdue is the machine waking from sleep: the turns'
    // quiet is the sleep's, and the runner's wake note (machineWoke) starts
    // their clocks again, which may not have happened yet.
    if (last !== undefined && now - last > 2 * SWEEP_MS) return;
    for (const t of host.silentTurns(SILENT_MS)) {
      log.warn('a turn has heard nothing from its CLI', { threadId: t.threadId, quietMs: t.quietMs });
      host.turnSilent(t.threadId, t.turnId, silentText(t.provider, t.quietMs));
    }
  }
}

export function silentText(provider: string | undefined, quietMs: number): string {
  return `No word from ${cliName(provider)} for ${minutes(quietMs)}, and it isn't running a command. It's most likely waiting for an answer from ${providerName(provider)}, and the network may be down. It keeps trying by itself. If nothing comes, press Stop and send your message again.`;
}

// Only a pause this long gets a note: a busy machine can starve the clock
// watch's ticks for a few seconds too.
export const WAKE_NOTE_MS = 5 * 60_000;

export function asleepText(machine: string, gapMs: number): string {
  return `${machine} was asleep or paused for ${duration(gapMs)} during this turn, so nothing happened meanwhile. It's carrying on now.`;
}

function minutes(ms: number): string {
  const m = Math.round(ms / 60_000);
  return m === 1 ? '1 minute' : `${m} minutes`;
}

function duration(ms: number): string {
  if (ms < 90 * 60_000) return minutes(ms);
  const h = Math.round(ms / 3_600_000);
  return h === 1 ? '1 hour' : `${h} hours`;
}
