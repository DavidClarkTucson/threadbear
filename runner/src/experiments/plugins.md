---
id: plugins
name: Plugins
title: Plugins that add buttons, side panels and sections in the thread list, with a page of their own
added: 2026-12-22
on: false
reminder: 4891b52a
---

## What it does

Plugins can add buttons above the message box, panels beside a thread, sections in your thread list and checks that run after an agent's turn, not only skills and tools for your agents. **Plugins** in the left bar has a page for them: the ones you've added and the ones a repo suggests, what each is for, how you use it and a picture of it in a thread. Turning one on asks once, listing everything it will be able to do. Opening a repo never runs one: nothing shows or runs until you turn it on. Then it's in the threads of any project it can work in, with no projects to pick, and one that runs commands by itself waits in each until you press its Start there once. A plugin that only adds those is held to its list (the commands, git questions, thread details and sites it named), so a newer version goes in by itself and only one that wants more waits for you, with the version you had still running, and stops asking if you stay on that one. You can go back to an earlier version. One with skills or an MCP server can do anything you can, and still waits for you each time it changes. A check runs by itself only in a thread with Full access, and waits as a button in any other. A section in the thread list (pull requests waiting on you, say) is in no project: its commands run in an empty folder, by themselves, while your threads are on screen. Ask an agent for a button, a panel or a section and it writes a plugin, which you then turn on. Patches carry on working beside them for now. Not on another computer's threads, the phone or the website yet, a panel or section that runs a command doesn't work on Windows yet, and panels and sections filled by a script need the runner on Node 25 or newer.

## Lives in

`runner/src/plugin-*.ts` and `plugin-engine-child.mjs` (what a plugin adds, the engine its scripts run in, what they're given, a thread's buttons and panels, the thread list's sections, `tb plugin`), with what's installed and allowed in `runner/src/agent-plugins.ts` (`uiOn`), its panels joined to a thread's in `runner/src/runner/patches.ts`, and `pluginsLine` in `threadbear-mcp.ts`; the app's page in `desktop/core/src/plugins_page.rs` and `desktop/gpui/src/plugins_page.rs` (with its folder), and the sections in `plugin_sections.rs` beside each. The contract is `docs/protocol/plugins.md`, how to write one is `docs/writing-plugins.md`, and the plan is `docs/plugins-plan.md`. Uses `quickjs-emscripten-core` and `@jitl/quickjs-wasmfile-release-sync`.

## Taking it out

Delete the `plugin-*.ts` files, `plugin-engine-child.mjs` and their tests, `pluginPanels` in `runner.ts`, `runner/patches.ts` and `main.ts`, everything under `uiOn` in `agent-plugins.ts` with the `plugins.addSuggested`, `plugins.later`, `plugins.goBack` and `plugins.readSection` requests, `pluginsLine`, `tb plugin` in `cli.ts`, the page and `plugin_sections.rs` in `desktop/` (keys starting `plugin.` left in the app's section order do nothing), the three docs, and the two QuickJS packages. `ui` entries left in `agent-plugins.json` do nothing.
