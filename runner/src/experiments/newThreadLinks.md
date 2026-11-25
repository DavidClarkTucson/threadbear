---
id: newThreadLinks
name: New-thread links
title: New-thread links: threadbear://new links from other apps fill the New Thread box for you to send
added: 2026-11-25
on: false
reminder: bef70bdd
---

## What it does

Another app can open a new thread for you: a link like `threadbear://new?text=Review%20the%20PR&context=MACG-1234` opens the New Thread page with those words in the box, `context` under `text` after a blank line. `folder` (a path, `~/` allowed) and `project` (a project's id) pick where it starts when this Mac has them. It never sends: you read the words, change them if you like, and press Send. Anything you'd already typed stays, after the link's words. Only the desktop (GPUI) app takes these links. With the experiment off, a `threadbear://new` link does nothing.

## Lives in

The link's parsing in `desktop/core/src/thread_link.rs` (`new_thread`, `Link`, `last_link`), and in the desktop app `desktop/gpui/src/deep_links.rs` (`follow`, `open_new_thread_link`, with the `experiment_on` check in `follow`). The spec is `features/deep-links.feature` (`@new-thread-links`, the mock's `TB_MOCK_NEW_THREAD_LINKS`).

## Taking it out

Delete this file, the `NewThreadLink` half of `thread_link.rs` (`new_thread`, `clean_words`, `link_folder`, `Link`, `link`, `last_link`, `MAX_NEW_TEXT` and their tests, with `thread_id` back on its own parsing if wanted), `follow`'s `Link::NewThread` arm and `open_new_thread_link` in `deep_links.rs` (going back to `last_thread`), the new-thread scenarios and their step in `features/`, `TB_MOCK_NEW_THREAD_LINKS` in the mock and `features/support/world.ts`, and the paragraph in docs/guide.md and the mentions in docs/on-your-mac.md and docs/gpui-port/features.md.
