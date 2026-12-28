// David Clark's fork: the end_turn notes and checks Mike's Threadbear doesn't
// have. They live here rather than in needs.ts and threadbear-mcp.ts so his
// changes to those files come in without touching ours: in the fork audit of
// 19 Dec 2026 those two files clashed in 13 of 16 December bring-ins.
// threadbear-mcp.ts makes one set per thread (forkCardNotes) and calls
// check() once in each end_turn handler; cross-runner.ts starts its answer
// to an unanswered start card with START_UNANSWERED, and the Claude adapter's
// hook after a taken end_turn says AFTER_END_TURN.

import type { Ask, PersistedEvent, ThreadSummary } from './protocol.ts';
import { END_TURN_TOOL, needsFromTool, snoozeFromTool } from './needs.ts';

// Antigravity ACP prefixes thrown MCP tool errors (needs.ts does the same).
const ACP_ERROR_PREFIX = 'Encountered error in step execution: ';
function isNoteText(text: string, note: string): boolean {
  return text.startsWith(note) || text.startsWith(`${ACP_ERROR_PREFIX}${note}`);
}
// Whether a note starting `note` has been sent since this turn began.
function notedThisTurn(events: PersistedEvent[], note: string): boolean {
  const start = events.findLastIndex((e) => e.type === 'turn.started') + 1;
  return events.slice(start).some((e) => e.type === 'tool.result' && typeof e.text === 'string' && isNoteText(e.text, note));
}

// A create_thread whose start card on another runner closed unanswered this
// turn (cross-runner.ts, unansweredStart): ending with anything but needs
// "you" leaves the request where nobody sees it, as on 3 and 7 Dec 2026, when
// raven's threads said "nothing was started" and the work sat for days.
// Asked once a turn, as the user may already have said to drop it.
export const START_UNANSWERED = 'Nothing was started yet: nobody answered the start card';
const START_UNANSWERED_NUDGE = 'Not ended: a start card for a thread on another runner closed unanswered this turn, and this card leaves it where the user won\'t see it.';
function startUnansweredNudge(): string {
  return `${START_UNANSWERED_NUDGE} End with needs "you" and an ask to start it, with options "Ask again" and "Drop it", as create_thread's answer said. If the user already said to drop it, call end_turn again as you were: this note comes once a turn.`;
}
function startWentUnanswered(events: PersistedEvent[]): boolean {
  const start = events.findLastIndex((e) => e.type === 'turn.started') + 1;
  return events.slice(start).some((e) => e.type === 'tool.result' && typeof e.text === 'string' && isNoteText(e.text, START_UNANSWERED));
}

// What end_turn says to a card closing a job in a long thread: offer to
// carry on in a fresh one. David's own CLAUDE.md asks for that offer once a
// job is done and its state saved, and it never came: on 30 Nov 2026 a
// thread ("Sort and analyze Gaggle repos") chained seven jobs, called
// update_project eight times, grew to ~485K tokens of context and cost $34,
// about 65% of it in calls above 300K. A saved project state is the
// mechanical sign a job just finished, so the note comes on a turn that
// called update_project, past LONG_THREAD_TOKENS, and then not again for
// LONG_THREAD_EVERY cards: once a job, not every turn.
export const LONG_THREAD_NUDGE = 'Not ended: this thread has grown long, and you saved where its work stands this turn.';
export const LONG_THREAD_TOKENS = 200_000;
const LONG_THREAD_EVERY = 3;
function longThreadNudge(tokens: number): string {
  return `${LONG_THREAD_NUDGE} Its context is about ${Math.round(tokens / 1000)}K tokens, and every call re-reads all of it, so the next job costs far more here than in a new thread. Offer to carry on in a fresh thread: with needs "nothing", a follow-up in next such as "Start the next job in a fresh thread with a handoff"; with needs "you", that as an ask or an option. If the user takes it, write a short handoff (what's done, decisions and why, what's next, key files and commands) and start the new thread with create_thread. If they already said to keep going here, or there's no next job, say that in next instead: the same card sent again unchanged is refused.`;
}
// Whether the card already offers a fresh thread.
function offersHandoff(asks: Ask[], next: string[] | undefined): boolean {
  const said = [...(next ?? []), ...asks.flatMap((a) => [a.action, a.why ?? '', ...(a.options ?? []), ...(a.optionNotes ?? [])])];
  return said.some((t) => /\b(?:fresh|new) thread\b|\bhand-?off\b/i.test(t));
}
// Whether this turn called update_project and it went through. Not a Codex
// child's call (<child>/<id>): its job isn't the thread's.
function updatedProjectThisTurn(events: PersistedEvent[], serverName: string): boolean {
  const name = `mcp__${serverName}__update_project`;
  const start = events.findLastIndex((e) => e.type === 'turn.started') + 1;
  const calls = new Set<string>();
  for (const e of events.slice(start)) {
    if (e.type === 'tool.call' && e.name === name && !e.itemId.includes('/')) calls.add(e.itemId);
    else if (e.type === 'tool.result' && e.ok && calls.has(e.itemId)) return true;
  }
  return false;
}
// Whether the note went out within the last LONG_THREAD_EVERY turns that left a
// card, not since cut out by an edit. A compaction doesn't reset it: the
// thread is no shorter for it.
function longThreadNudged(events: PersistedEvent[]): boolean {
  const cuts = events.flatMap((e) => (e.type === 'thread.rewound' ? [{ from: e.fromSeq, to: e.toSeq }] : []));
  let cards = 0;
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (cuts.some((c) => e.seq >= c.from && e.seq <= c.to)) continue;
    if (e.type === 'turn.completed' && e.needs && ++cards >= LONG_THREAD_EVERY) return false;
    if (e.type === 'tool.result' && typeof e.text === 'string' && e.text.startsWith(LONG_THREAD_NUDGE)) return true;
  }
  return false;
}

// A card sent back by the long-thread note, then sent again unchanged, is
// refused again (sameCardAgain) until the card changes: a thread re-sent
// the same next list past the note (2 Dec 2026). Mike's project-step note
// has had its own once-only rule since his 23 Dec 2026 release
// (dismissedProjectStep), so the fork no longer refuses its repeats.
export const SAME_CARD_LONG_THREAD = 'Not ended: this is the same card the long-thread note above sent back, unchanged.';
function sameCardLongThreadNudge(): string {
  return `${SAME_CARD_LONG_THREAD} Change the card: offer the next job in a fresh thread, in next or as an ask. If the user already said to keep going here, say so in next instead ("Carry on in this thread rather than a fresh one, as you asked").`;
}
// The card's parts the notes are about: needs, asks and next.
function cardKey(input: unknown): string {
  const i = (input ?? {}) as Record<string, unknown>;
  const parsed = needsFromTool(i);
  return JSON.stringify({ needs: parsed?.needs ?? 'nothing', asks: i.asks ?? [], next: i.next ?? [] });
}
// The card the latest note starting with `note` sent back this turn (since
// the turn started or a message came in), with where its result is.
function refusedCard(events: PersistedEvent[], note: string, serverName: string): { input: Record<string, unknown>; at: number } | undefined {
  const endTurn = `mcp__${serverName}__${END_TURN_TOOL}`;
  const start = events.findLastIndex((e) => e.type === 'turn.started' || e.type === 'user.message') + 1;
  const calls = new Map<string, Record<string, unknown>>();
  let found: { input: Record<string, unknown>; at: number } | undefined;
  for (let i = start; i < events.length; i++) {
    const e = events[i];
    if (e.type === 'tool.call' && e.name === endTurn && !e.itemId.includes('/')) calls.set(e.itemId, e.input);
    else if (e.type === 'tool.result' && typeof e.text === 'string' && isNoteText(e.text, note) && calls.has(e.itemId)) found = { input: calls.get(e.itemId)!, at: i };
  }
  return found;
}
// Whether this call is the card the long-thread note (or a repeat of it)
// sent back, unchanged.
function sameCardAgain(events: PersistedEvent[], input: unknown, serverName: string): boolean {
  const notes = [LONG_THREAD_NUDGE, SAME_CARD_LONG_THREAD];
  const refused = notes.map((n) => refusedCard(events, n, serverName)).filter((r) => r !== undefined).sort((a, b) => b.at - a.at)[0];
  return refused !== undefined && cardKey(refused.input) === cardKey(input);
}

// What the Claude adapter's PreToolUse hook says to a tool call after a
// taken end_turn (adapter.ts, onAfterEndTurn).
export const AFTER_END_TURN = 'Refused: this turn has had its end_turn, so it takes no more tools. Write your reply if you haven\'t, and stop. Anything more is for a later turn: offer it in next, or book it with schedule_message before ending the turn.';

// What check() needs from threadbear-mcp.ts: its once-a-turn marks (notedInTurn
// there) and the thread's events and state.
export type ForkNoteHost = {
  serverName: string;
  codex: boolean;
  alreadyNoted: (key: string, events: PersistedEvent[], inEvents: boolean) => boolean;
  markNoted: (key: string, events: PersistedEvent[]) => void;
  // The events back to the last few turns that left a card.
  recentEvents: (turns?: number) => Promise<PersistedEvent[]>;
  // Whether this end_turn call has landed in the thread's events (a sub-agent's never does).
  replied: () => Promise<{ landed: boolean }>;
  // The thread, or undefined if it can't be read in time.
  me: () => Promise<ThreadSummary | undefined>;
};

type CardInput = { archive?: unknown; snooze?: unknown; waitFor?: unknown };

// The fork's notes, in the order end_turn meets them. check() throws the note
// to send back, as the handler's own checks do; it runs after Mike's dead-end
// note and before his notes on other threads, jobs, the project and plain words.
export function forkCardNotes(host: ForkNoteHost): { check: (input: CardInput, needs: string, asks: Ask[], next: string[] | undefined, events: PersistedEvent[]) => Promise<void> } {
  const { serverName } = host;
  // The note to a card that closes a job in a long thread: this turn saved
  // the project's state, the context is past LONG_THREAD_TOKENS, the card
  // doesn't offer a fresh thread already, and the note hasn't gone out within
  // the last LONG_THREAD_EVERY cards. Not when the card archives, sleeps or
  // waits on other threads, nor in a thread another one started, nor in one
  // already carried on elsewhere. Capped at once a turn in memory too, for a
  // Codex sub-agent's call.
  const longThreadNote = async (input: CardInput, asks: Ask[], next: string[] | undefined, events: PersistedEvent[]): Promise<string | undefined> => {
    if (input.archive === true || snoozeFromTool({ ...input, needs: 'nothing' }) || (Array.isArray(input.waitFor) && input.waitFor.length)) return undefined;
    if (!updatedProjectThisTurn(events, serverName) || offersHandoff(asks, next)) return undefined;
    if (sameCardAgain(events, input, serverName)) return sameCardLongThreadNudge();
    if (host.alreadyNoted('handoff', events, false)) return undefined;
    const me = await host.me();
    const tokens = me?.contextTokens ?? 0;
    if (!me || me.startedBy?.kind === 'thread' || me.continuedIn || tokens < LONG_THREAD_TOKENS) return undefined;
    if (!host.codex && !(await host.replied()).landed) return undefined;
    if (longThreadNudged(await host.recentEvents(LONG_THREAD_EVERY))) return undefined;
    host.markNoted('handoff', events);
    return longThreadNudge(tokens);
  };
  return {
    check: async (input, needs, asks, next, events) => {
      if (needs !== 'you' && startWentUnanswered(events) && !host.alreadyNoted('startUnanswered', events, notedThisTurn(events, START_UNANSWERED_NUDGE))) {
        host.markNoted('startUnanswered', events);
        throw new Error(startUnansweredNudge());
      }
      const handoff = await longThreadNote(input, asks, next, events);
      if (handoff) throw new Error(handoff);
    },
  };
}
