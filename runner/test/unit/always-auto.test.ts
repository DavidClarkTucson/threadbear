// Auto for every thread (runner.json's defaults.alwaysAuto,
// runner/new-threads.ts): with it on, a new Claude thread starts in Auto
// whatever mode it was asked for, so what it's refused waits in Permission
// requests (Ask me later) instead of the thread running unchecked or
// waiting on a card. hello tells the app, so its new-thread box shows Auto.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FakeAccounts, makeHarness, tmpDir, withCodex } from '../helpers/fakes.ts';
import { loadConfig, writeRunnerJson } from '../../src/config.ts';

function setup(on: boolean) {
  const home = tmpDir();
  const cfg = on ? { defaults: { cwd: home, alwaysAuto: true } } : {};
  return makeHarness(home, cfg, { accounts: new FakeAccounts(withCodex()) });
}

const mode = (h: ReturnType<typeof setup>, p: { accountId: string; permissionMode?: 'full' | 'ask' | 'auto' | 'plan' }) =>
  h.runner.create({ text: 'Tidy the build', ...p }).thread.permissionMode;

test('alwaysAuto: on, a Claude thread starts in Auto whatever it asked for', () => {
  const h = setup(true);
  assert.equal(mode(h, { accountId: 'claude-3', permissionMode: 'full' }), 'auto');
  assert.equal(mode(h, { accountId: 'claude-3', permissionMode: 'ask' }), 'auto');
  assert.equal(mode(h, { accountId: 'claude-3' }), 'auto');
});

test('alwaysAuto: Plan first, Codex threads and the setting off keep the mode asked for', () => {
  const h = setup(true);
  assert.equal(mode(h, { accountId: 'claude-3', permissionMode: 'plan' }), 'plan');
  const codex = withCodex().find((a) => a.provider === 'codex')!.id;
  assert.equal(mode(h, { accountId: codex, permissionMode: 'full' }), 'full');
  const off = setup(false);
  assert.equal(mode(off, { accountId: 'claude-3', permissionMode: 'full' }), 'full');
});

test('alwaysAuto: hello tells the app, so its new-thread box shows Auto before the thread starts', () => {
  assert.equal(setup(true).runner.hello().defaults.alwaysAuto, true);
  assert.equal(setup(false).runner.hello().defaults.alwaysAuto, undefined);
});

test('alwaysAuto: read from runner.json; only true turns it on', () => {
  const home = tmpDir();
  assert.equal(loadConfig({ THREADBEAR_HOME: home }).defaults.alwaysAuto, undefined);
  writeRunnerJson(home, { defaults: { alwaysAuto: true } });
  assert.equal(loadConfig({ THREADBEAR_HOME: home }).defaults.alwaysAuto, true);
  writeRunnerJson(home, { defaults: { alwaysAuto: 'yes' as never } });
  assert.equal(loadConfig({ THREADBEAR_HOME: home }).defaults.alwaysAuto, undefined);
});
