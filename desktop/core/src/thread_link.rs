// `threadbear://thread/<id>`: a link that brings a thread up in the app, a port
// of ThreadbearCore's ThreadLink.swift. BrowserBear's Open thread pill on an
// agent's Chrome tab opens one (`open threadbear://thread/<id>`), so the thread
// shows in the app rather than on the website.
//
// `threadbear://new?text=…&context=…&folder=…&project=…`: the new-thread box
// with those words in it, in that folder or project (another app's "Start in
// Threadbear" button, say). It only fills the box: Mike reads it and sends.
//
// Both come from outside the app (any web page can open one), so all they can
// ever do is name a thread to show or words to put in the box: anything else
// under the scheme (the phone's `threadbear://pair`, `quickask`) is left alone.

pub const SCHEME: &str = "threadbear";

/// The link for a thread.
pub fn url(thread_id: &str) -> String {
    format!("{SCHEME}://thread/{thread_id}")
}

/// A `threadbear:` link's host (lowercased), path and query, or None for
/// any other link.
fn parts(url: &str) -> Option<(String, &str, &str)> {
    let (scheme, rest) = url.split_once(':')?;
    if !scheme.eq_ignore_ascii_case(SCHEME) {
        return None;
    }
    let rest = rest.strip_prefix("//")?;
    // The fragment goes first, then the query, as a URL parser does.
    let rest = &rest[..rest.find('#').unwrap_or(rest.len())];
    let (rest, query) = rest.split_once('?').unwrap_or((rest, ""));
    let (authority, path) = rest.split_at(rest.find('/').unwrap_or(rest.len()));
    // A user before the host, or a port after it, are still that host.
    let host = authority.rsplit('@').next().unwrap_or("");
    let host = host.split(':').next().unwrap_or("");
    Some((host.to_ascii_lowercase(), path, query))
}

/// The thread a link points at, or None for any other link
/// (`ThreadLink.threadId(from:)`). The scheme and the host are matched
/// whatever their case; the id is the path's first part.
pub fn thread_id(url: &str) -> Option<String> {
    let (host, path, _) = parts(url)?;
    if host != "thread" {
        return None;
    }
    let id = crate::open_policy::percent_decode(
        path.trim_start_matches('/').split('/').next().unwrap_or(""),
    );
    // Thread ids are UUIDs and the like: nothing that could be a path.
    if !is_thread_id(&id) {
        return None;
    }
    Some(id)
}

/// Whether `id` is shaped like a thread id: 1 to 64 letters, digits, `-`
/// and `_` (a runner's are UUIDs; the mock's and fixtures' are words). The
/// same rule as the backend's `isThreadId` (convex/runnerAccess.ts) and the
/// runner's (runner/src/thread-id.ts). Another runner's ids come through
/// the backend, and a compromised extra Mac can write any string there, so
/// an id from outside this runner is checked with this before it's kept:
/// one with a quote, a space, a `)` or a `$(` would otherwise end up in a
/// shell line (Copy debug info) or markdown (a thread chip).
pub fn is_thread_id(id: &str) -> bool {
    (1..=64).contains(&id.len())
        && id
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
}

/// The most a `threadbear://new` link puts in the box, in characters: a
/// task and its notes, not a document.
pub const MAX_NEW_TEXT: usize = 20_000;

/// What a `threadbear://new` link asks for: words for the new-thread box,
/// and where the thread starts. Nothing here is sent anywhere by itself.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct NewThreadLink {
    /// `text`, then a blank line and `context` when both are there.
    pub text: String,
    /// `folder`: an absolute path, `~/` already made the home folder. The
    /// app still checks it's a folder before using it.
    pub folder: Option<String>,
    /// `project`: a project's id, shaped like a thread id. The app uses it
    /// only if it's one of its projects.
    pub project: Option<String>,
}

/// A link from outside the app, as far as the app acts on it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Link {
    Thread(String),
    NewThread(NewThreadLink),
}

/// What a link asks the app to do, or None for any other link.
pub fn link(url: &str, home: &str) -> Option<Link> {
    if let Some(id) = thread_id(url) {
        return Some(Link::Thread(id));
    }
    new_thread(url, home).map(Link::NewThread)
}

/// A `threadbear://new` link's words and place, or None for any other link.
/// Unknown keys are left alone; of a key given twice the last one counts.
pub fn new_thread(url: &str, home: &str) -> Option<NewThreadLink> {
    let (host, path, query) = parts(url)?;
    if host != "new" || !path.trim_matches('/').is_empty() {
        return None;
    }
    let (mut text, mut context, mut folder, mut project) = (None, None, None, None);
    for pair in query.split('&').filter(|p| !p.is_empty()) {
        let (key, value) = pair.split_once('=').unwrap_or((pair, ""));
        // A form's `+` is a space (URLSearchParams writes one for each).
        let value = crate::open_policy::percent_decode(&value.replace('+', " "));
        match key {
            "text" => text = Some(value),
            "context" => context = Some(value),
            "folder" => folder = Some(value),
            "project" => project = Some(value),
            _ => {}
        }
    }
    let words: Vec<String> = [text, context]
        .into_iter()
        .flatten()
        .map(|w| clean_words(&w))
        .filter(|w| !w.is_empty())
        .collect();
    Some(NewThreadLink {
        text: words.join("\n\n").chars().take(MAX_NEW_TEXT).collect(),
        folder: folder.and_then(|f| link_folder(&f, home)),
        project: project.filter(|p| is_thread_id(p)),
    })
}

/// Words from a link as plain lines: `\r\n` made `\n`, and control and
/// direction-changing characters taken out, so what shows in the box is all
/// there is (nothing hidden that Send would carry).
fn clean_words(text: &str) -> String {
    text.replace("\r\n", "\n")
        .replace('\r', "\n")
        .chars()
        .filter(|c| {
            *c == '\n'
                || *c == '\t'
                || !(c.is_control()
                    || matches!(c, '\u{200B}'..='\u{200F}' | '\u{202A}'..='\u{202E}' | '\u{2066}'..='\u{2069}' | '\u{FEFF}'))
        })
        .collect::<String>()
        .trim()
        .to_owned()
}

/// A link's folder as an absolute path (`~` and `~/x` under `home`), or
/// None for a relative one or one with `..` in it.
fn link_folder(folder: &str, home: &str) -> Option<String> {
    let folder = folder.trim();
    let path = if folder == "~" {
        home.to_owned()
    } else if let Some(rest) = folder.strip_prefix("~/") {
        format!("{}/{rest}", home.trim_end_matches('/'))
    } else {
        folder.to_owned()
    };
    let ok = path.starts_with('/')
        && !path.split('/').any(|part| part == "..")
        && !path.chars().any(char::is_control);
    ok.then(|| {
        let trimmed = path.trim_end_matches('/');
        if trimmed.is_empty() {
            "/".to_owned()
        } else {
            trimmed.to_owned()
        }
    })
}

/// The last thread among links the system handed over at once, as the Swift
/// app's `application(_:open:)` takes the last of them.
pub fn last_thread<'a>(urls: impl IntoIterator<Item = &'a str>) -> Option<String> {
    urls.into_iter().filter_map(thread_id).last()
}

/// The last link the app acts on among several handed over at once.
pub fn last_link<'a>(urls: impl IntoIterator<Item = &'a str>, home: &str) -> Option<Link> {
    urls.into_iter().filter_map(|u| link(u, home)).last()
}

/// Why a reply's `thread:` link opened nothing, matching `matches` of the
/// threads in the sidebar (none, or more than one), as the Swift app's
/// error bar says it (`TranscriptController.openThreadLink`).
pub fn unopened_link_message(matches: usize) -> String {
    if matches == 0 {
        "That thread isn't in your sidebar, so it can't open here. It was deleted, or it's archived on another machine, and those aren't listed on this Mac.".to_owned()
    } else {
        format!("That link matches {matches} threads, so none was opened.")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_link_that_opens_nothing_says_why() {
        assert!(unopened_link_message(0).starts_with("That thread isn't in your sidebar"));
        assert_eq!(
            unopened_link_message(3),
            "That link matches 3 threads, so none was opened."
        );
    }

    #[test]
    fn a_thread_link_names_its_thread() {
        let id = "0cf430ac-f429-4b2e-9c1d-2f6a8b7c9d0e";
        assert_eq!(thread_id(&url(id)).as_deref(), Some(id));
        assert_eq!(
            thread_id("THREADBEAR://Thread/abc_1").as_deref(),
            Some("abc_1"),
            "scheme and host in any case"
        );
        assert_eq!(
            thread_id("threadbear://thread/abc/more").as_deref(),
            Some("abc"),
            "the path's first part"
        );
        assert_eq!(
            thread_id("threadbear://thread/abc?from=pill#top").as_deref(),
            Some("abc")
        );
        assert_eq!(
            thread_id("threadbear://thread/abc/").as_deref(),
            Some("abc")
        );
    }

    #[test]
    fn other_links_name_no_thread() {
        for link in [
            "threadbear://pair?url=https%3A%2F%2Fx.convex.cloud&token=tb_1",
            "threadbear://quickask?url=x",
            "threadbear://thread",
            "threadbear://thread/",
            "threadbear:thread/abc",
            "https://thread/abc",
            "thread/abc",
            "",
        ] {
            assert_eq!(thread_id(link), None, "{link}");
        }
    }

    #[test]
    fn nothing_that_could_be_a_path_or_more_gets_through() {
        for link in [
            "threadbear://thread/..",
            "threadbear://thread/a%2Fb",
            "threadbear://thread/a%20b",
            "threadbear://thread/a.b",
            "threadbear://thread/%2e%2e",
            "threadbear://thread/a;rm",
        ] {
            assert_eq!(thread_id(link), None, "{link}");
        }
    }

    #[test]
    fn the_last_thread_link_of_several_wins() {
        let links = [
            "threadbear://thread/one",
            "https://example.com",
            "threadbear://thread/two",
            "threadbear://pair?x",
        ];
        assert_eq!(last_thread(links).as_deref(), Some("two"));
        assert_eq!(last_thread(["https://example.com"]), None);
    }

    #[test]
    fn a_new_thread_link_carries_its_words_and_place() {
        let got = new_thread(
            "threadbear://new?text=Review+the%20PR&context=MACG-1234%0Ahttps%3A%2F%2Fexample.com&folder=~%2Fgaggle%2Fdevbox&project=p_1",
            "/Users/me",
        )
        .expect("a new-thread link");
        assert_eq!(got.text, "Review the PR\n\nMACG-1234\nhttps://example.com");
        assert_eq!(got.folder.as_deref(), Some("/Users/me/gaggle/devbox"));
        assert_eq!(got.project.as_deref(), Some("p_1"));
        assert_eq!(
            link("THREADBEAR://New/?text=hi", "/h"),
            Some(Link::NewThread(NewThreadLink {
                text: "hi".into(),
                ..Default::default()
            }))
        );
        assert_eq!(
            new_thread("threadbear://new", "/h"),
            Some(NewThreadLink::default()),
            "no words opens an empty box"
        );
        assert_eq!(
            new_thread("threadbear://new?context=only+this&text=", "/h")
                .unwrap()
                .text,
            "only this"
        );
        assert_eq!(
            new_thread("threadbear://new?text=a&text=b&colour=red#x", "/h")
                .unwrap()
                .text,
            "b",
            "the last of a key twice, unknown keys left alone"
        );
    }

    #[test]
    fn a_new_thread_link_hides_nothing_and_goes_nowhere_odd() {
        let got = new_thread(
            "threadbear://new?text=ok%E2%80%AEevil%00%1B[31m%0D%0Anext&folder=..%2Fx&project=a%20b",
            "/h",
        )
        .unwrap();
        assert_eq!(got.text, "okevil[31m\nnext");
        assert_eq!(got.folder, None, "relative");
        assert_eq!(got.project, None, "not id-shaped");
        for folder in ["/a/../b", "relative", "", "%2Fa%0Ab"] {
            let url = format!("threadbear://new?folder={folder}");
            assert_eq!(new_thread(&url, "/h").unwrap().folder, None, "{folder}");
        }
        assert_eq!(
            new_thread("threadbear://new?folder=%2Ftmp%2F", "/h")
                .unwrap()
                .folder
                .as_deref(),
            Some("/tmp")
        );
        assert_eq!(
            new_thread("threadbear://new?folder=~", "/h/")
                .unwrap()
                .folder
                .as_deref(),
            Some("/h")
        );
        let long = "x".repeat(MAX_NEW_TEXT + 50);
        assert_eq!(
            new_thread(&format!("threadbear://new?text={long}"), "/h")
                .unwrap()
                .text
                .len(),
            MAX_NEW_TEXT
        );
    }

    #[test]
    fn only_new_itself_is_a_new_thread_link() {
        for other in [
            "threadbear://new/more?text=x",
            "threadbear://newer?text=x",
            "threadbear:new?text=x",
            "https://new?text=x",
            "threadbear://thread/abc",
        ] {
            assert_eq!(new_thread(other, "/h"), None, "{other}");
        }
        assert_eq!(
            link("threadbear://thread/abc?x=1", "/h"),
            Some(Link::Thread("abc".into()))
        );
        assert_eq!(link("threadbear://pair?x", "/h"), None);
        assert_eq!(
            last_link(
                [
                    "threadbear://thread/one",
                    "threadbear://new?text=two",
                    "https://x"
                ],
                "/h"
            ),
            Some(Link::NewThread(NewThreadLink {
                text: "two".into(),
                ..Default::default()
            }))
        );
    }
}
