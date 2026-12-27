// How many test files run-test-files.mjs runs at once when it isn't told.
//
// Node's own answer is one fewer than the cores. On a machine with 12 or
// more it's half as many again as it has: most files spend their time
// waiting on processes they start, not working. The cloud box's 16 ran at a
// load of 9 with node's 15, and with 24 the whole run took 138 s rather than
// 200, with nothing failing that hadn't (24 Nov 2026). A machine with fewer
// is left as it was: Tinker Desk's 8 also run other threads' builds.
//
// An Intel Mac counts each core twice (two threads a core), and macOS is slow
// to start processes: 24 at once on an 8-core i9 put the load past 60, 23
// tests failed on their own time limits, and the run started over three
// times (David, 26 Dec 2026). So there it's the real cores. Every Intel Mac
// showing 12 or more has two threads a core.
//
// `asked` is THREADBEAR_TEST_CONCURRENCY, as for scripts/test-windows.mjs.
export function testConcurrency({ asked, cores, platform, arch }) {
  const n = Number(asked);
  if (Number.isInteger(n) && n > 0) return n;
  if (cores < 12) return Math.max(cores - 1, 1);
  return platform === 'darwin' && arch === 'x64' ? Math.floor(cores / 2) : Math.floor(cores * 1.5);
}
