// A node:test reporter that writes the test files with a failure, one
// path per line, and nothing else. check.sh runs the unit tests with it
// beside the spec reporter, so it can run just those files again, one at
// a time, when the whole suite under load failed tests that time out on a
// busy machine (6 Nov: six real-process tests took 13 to 145 s while other
// threads built the app). Plain .mjs so node loads it without a loader.
export default async function* failedFiles(source) {
  const files = new Set();
  const helperFails = new Set();
  const testFiles = new Set();
  for await (const event of source) {
    const d = event.data;
    if (!d?.file) continue;
    // The test files: the one each file's own process runs as, queued
    // before any of its tests.
    if (event.type === 'test:enqueue' && d.nesting === 0 && (d.line ?? 1) === 1 && (d.column ?? 1) === 1) testFiles.add(d.file);
    // A file that fails to load reports a test:fail for the file itself,
    // with the same `file`, so it's caught here too. A test that a helper
    // the file imports defines has the helper as its `file`, and the test
    // file as `entryFile`: the test file is the one to run again. Before
    // Node 24.22 there's no entryFile: the test file's own test:summary
    // says it failed, and the helper is no file to run.
    if (event.type === 'test:fail') (d.entryFile ? files.add(d.entryFile) : helperFails.add(d.file));
    if (event.type === 'test:summary' && d.success === false) files.add(d.file);
  }
  for (const f of helperFails) if (testFiles.has(f)) files.add(f);
  for (const f of files) yield `${f}\n`;
}
