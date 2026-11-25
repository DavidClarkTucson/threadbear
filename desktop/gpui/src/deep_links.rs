// threadbear:// links from outside the app. `threadbear://thread/<id>`:
// BrowserBear's Open thread pill on an agent's Chrome tab runs `open` on one,
// and the thread comes up in the window as it does from a notification (the
// Swift app's `application(_:open:)`). `threadbear://new?text=…`: the
// new-thread box with those words in it, for Mike to read and send. The bundle
// claims the scheme in its Info.plist (desktop/scripts/install-app.sh, which
// also says which of the two apps gets the links while both are installed). A
// link is input from outside the app, so all it can do is name a thread to
// show or fill the box (threadbear_core::thread_link); it never sends, and
// anything else under the scheme is left alone.
use crate::app::Threadbear;
use futures::channel::mpsc::{unbounded, UnboundedReceiver};
use futures::StreamExt as _;
use gpui_kit::*;
use threadbear_core::thread_link::{self, Link, NewThreadLink};

/// The links the system hands over, from before the window is made. The
/// system's callback gets no app to work in, so it only queues them, and
/// `listen` takes them from there (macOS can hand one over while the app is
/// still starting, before there's a window to show it in).
pub(crate) fn receive(application: &Application) -> UnboundedReceiver<Vec<String>> {
    let (tx, rx) = unbounded();
    application.on_open_urls(move |urls| {
        let _ = tx.unbounded_send(urls);
    });
    rx
}

/// Shows each link's thread in the main window, in turn.
pub(crate) fn listen(
    mut links: UnboundedReceiver<Vec<String>>,
    app: WeakEntity<Threadbear>,
    window: AnyWindowHandle,
    cx: &mut App,
) {
    cx.spawn(async move |cx| {
        while let Some(urls) = links.next().await {
            let home = std::env::var("HOME").unwrap_or_default();
            let Some(link) = thread_link::last_link(urls.iter().map(String::as_str), &home) else {
                continue;
            };
            let app = app.clone();
            cx.update(|cx| follow(&app, window, link, true, cx));
        }
    })
    .detach();
}

/// The experiment `threadbear://new` links wait on.
pub(crate) const NEW_THREAD_LINKS: &str = "newThreadLinks";

/// What a link asks for: its thread shown, or the new-thread box filled.
pub(crate) fn follow(
    app: &WeakEntity<Threadbear>,
    window: AnyWindowHandle,
    link: Link,
    activate: bool,
    cx: &mut App,
) {
    match link {
        Link::Thread(id) => show(app, window, id, activate, cx),
        Link::NewThread(new) => {
            // An experiment for now (runner/src/experiments/newThreadLinks.md):
            // off, the link does nothing, as any other unknown link.
            let on = app
                .read_with(cx, |this, _| this.experiment_on(NEW_THREAD_LINKS))
                .unwrap_or(false);
            if !on {
                return;
            }
            if activate {
                cx.activate(true);
            }
            window
                .update(cx, |_, window, cx| {
                    app.update(cx, |this, cx| {
                        this.open_new_thread_link(new, activate, window, cx)
                    })
                    .ok();
                })
                .ok();
        }
    }
}

/// The thread a link names, in front: the app and its window come forward
/// (not a script's, which stays behind whatever's on that screen), and the
/// thread opens in the Inbox view, or once the list has loaded
/// (`open_from_outside`).
pub(crate) fn show(
    app: &WeakEntity<Threadbear>,
    window: AnyWindowHandle,
    id: String,
    activate: bool,
    cx: &mut App,
) {
    if activate {
        cx.activate(true);
    }
    window
        .update(cx, |_, window, cx| {
            app.update(cx, |this, cx| {
                this.open_linked_thread(id, activate, window, cx)
            })
            .ok();
        })
        .ok();
}

impl Threadbear {
    /// A link's thread, once the list is in: one it doesn't have says so
    /// rather than leaving the click with nothing to show for it.
    pub(crate) fn open_linked_thread(
        &mut self,
        id: String,
        activate: bool,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        if activate {
            window.activate_window();
        }
        // Not until the lists it could be in have come: this Mac's, and the
        // other Macs' (which can come later, and a link to one of their
        // threads opened at launch went nowhere: Codex's review, 12 Nov).
        if !self.sidebar.loaded || (!self.threads.contains_key(&id) && !self.remote.heard) {
            self.wait_for_link(id, cx);
            return;
        }
        if !self.threads.contains_key(&id) {
            self.show_error("That link is to a thread that isn't in your sidebar. It was deleted, or it's on a machine this app can't reach.".into(), cx);
            return;
        }
        self.set_mode(crate::shell::SidebarMode::Inbox, cx);
        self.open(id, window, cx);
    }
}

impl Threadbear {
    /// A `threadbear://new` link: the new-thread page, in the link's project
    /// or folder when it names one this Mac has, with its words in the box
    /// ahead of anything already typed there. Never sent from here: the link
    /// could come from any page, so Mike reads it and presses Send.
    pub(crate) fn open_new_thread_link(
        &mut self,
        link: NewThreadLink,
        activate: bool,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        if activate {
            window.activate_window();
        }
        let project = link.project.filter(|id| self.project(id).is_some());
        match project {
            Some(id) => self.new_thread_in_project(&id, cx),
            None => {
                self.set_mode(crate::shell::SidebarMode::Inbox, cx);
                self.new_thread(cx);
                // This Mac's runner, as the folder is a path on this Mac.
                self.choose_new_thread_runner(None, true, cx);
            }
        }
        if let Some(folder) = link.folder.filter(|f| std::path::Path::new(f).is_dir()) {
            self.new_thread.picks.cwd = Some(folder);
        }
        if !link.text.is_empty() {
            let composer = self.ensure_new_composer(window, cx);
            composer.update(cx, |c, cx| {
                c.restore_draft(crate::composer::RestoreDraft::plain(link.text, vec![]), cx)
            });
        }
        cx.notify();
    }
}

/// How long a link waits for the lists before saying its thread isn't there.
const LINK_WAIT: std::time::Duration = std::time::Duration::from_secs(15);

impl Threadbear {
    /// Holds a link's thread until the lists are in (`try_waiting_link`),
    /// and gives up after a while, saying so.
    fn wait_for_link(&mut self, id: String, cx: &mut Context<Self>) {
        self.waiting_link = Some((id, std::time::Instant::now()));
        cx.spawn(async move |this, cx| {
            cx.background_executor().timer(LINK_WAIT).await;
            this.update(cx, |this, cx| this.try_waiting_link(cx)).ok();
        })
        .detach();
    }

    /// A list has come: opens the waiting link's thread if it's there now,
    /// says it isn't once both lists are in or it's waited long enough, or
    /// goes on waiting.
    pub(crate) fn try_waiting_link(&mut self, cx: &mut Context<Self>) {
        let Some((id, since)) = self.waiting_link.clone() else {
            return;
        };
        let there = self.threads.contains_key(&id);
        let lists_in = self.sidebar.loaded && self.remote.heard;
        if !there && !lists_in && since.elapsed() < LINK_WAIT {
            return;
        }
        self.waiting_link = None;
        let (me, window) = (cx.entity().downgrade(), self.main_window);
        // Not from inside this update: opening needs the window, and the
        // window's update comes back to this entity.
        cx.defer(move |cx| {
            window
                .update(cx, |_, window, cx| {
                    me.update(cx, |this, cx| {
                        if this.threads.contains_key(&id) && this.sidebar.loaded {
                            this.set_mode(crate::shell::SidebarMode::Inbox, cx);
                            this.open(id, window, cx);
                        } else {
                            this.show_error("That link is to a thread that isn't in your sidebar. It was deleted, or it's on a machine this app can't reach.".into(), cx);
                        }
                    })
                    .ok();
                })
                .ok();
        });
    }
}

/// The automation's `open-url`: a link handed over as macOS hands one to the
/// app, through the same steps.
#[cfg(feature = "automation")]
pub(crate) fn automation(
    app: &Entity<Threadbear>,
    cmd: &serde_json::Value,
    window: AnyWindowHandle,
    cx: &mut App,
) -> Result<serde_json::Value, String> {
    let url = cmd["url"].as_str().ok_or("url is the link")?;
    let home = std::env::var("HOME").unwrap_or_default();
    match thread_link::link(url, &home) {
        Some(link) => {
            // After this command's own update of the window is over.
            let weak = app.downgrade();
            cx.defer(move |cx| follow(&weak, window, link, false, cx));
            Ok(serde_json::json!("ok"))
        }
        None => Ok(serde_json::json!("ok not a thread link")),
    }
}
