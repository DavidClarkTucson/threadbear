// `threadbear://thread/<id>`: a link that brings a thread up in the app, a port
// of ThreadbearCore's ThreadLink.swift. BrowserBear's Open thread pill on an
// agent's Chrome tab opens one (`open threadbear://thread/<id>`), so the thread
// shows in the app rather than on the website. It comes from outside the app,
// so all it can ever do is name a thread to show: anything else under the
// scheme (the phone's `threadbear://pair`, `quickask`) is no thread link here.

pub const SCHEME: &str = "threadbear";

/// The link for a thread.
pub fn url(thread_id: &str) -> String {
    format!("{SCHEME}://thread/{thread_id}")
}

/// The thread a link points at, or None for any other link
/// (`ThreadLink.threadId(from:)`). The scheme and the host are matched
/// whatever their case; the id is the path's first part.
pub fn thread_id(url: &str) -> Option<String> {
    let (scheme, rest) = url.split_once(':')?;
    if !scheme.eq_ignore_ascii_case(SCHEME) {
        return None;
    }
    let rest = rest.strip_prefix("//")?;
    // Cut the query and fragment off first, as a URL parser does.
    let rest = &rest[..rest.find(['?', '#']).unwrap_or(rest.len())];
    let (authority, path) = rest.split_at(rest.find('/').unwrap_or(rest.len()));
    // A user before the host, or a port after it, are still that host.
    let host = authority.rsplit('@').next().unwrap_or("");
    let host = host.split(':').next().unwrap_or("");
    if !host.eq_ignore_ascii_case("thread") {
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

/// A `threadbear://new?text=…&project=…&folder=…` link: another app (Earshot's
/// Ask Claude, say) asking for a new thread with words already in its message
/// box. It only fills the box: nothing is sent until Mike presses Send, so a
/// link from anywhere can't start work. `project` is a project's id and
/// `folder` one of its folders; the app checks both against what it has.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct NewThreadLink {
    pub text: String,
    pub project: Option<String>,
    pub folder: Option<String>,
}

/// The longest message a link may put in the box.
pub const NEW_THREAD_TEXT_MAX: usize = 20_000;

/// The new thread a link asks for, or None for any other link.
pub fn new_thread(url: &str) -> Option<NewThreadLink> {
    let (scheme, rest) = url.split_once(':')?;
    if !scheme.eq_ignore_ascii_case(SCHEME) {
        return None;
    }
    let rest = rest.strip_prefix("//")?;
    let rest = &rest[..rest.find('#').unwrap_or(rest.len())];
    let (authority, query) = rest.split_once('?').unwrap_or((rest, ""));
    if !authority.trim_end_matches('/').eq_ignore_ascii_case("new") {
        return None;
    }
    let mut link = NewThreadLink::default();
    let (mut text, mut context) = (String::new(), String::new());
    for pair in query.split('&') {
        let (key, value) = pair.split_once('=').unwrap_or((pair, ""));
        let value = crate::open_policy::percent_decode(&value.replace('+', " "));
        match key {
            "text" => text = clean_words(&value),
            // More words for the box, after a blank line (a ticket, notes).
            "context" => context = clean_words(&value),
            "project" if is_thread_id(&value) => link.project = Some(value),
            "folder" if link_folder_ok(&value) => link.folder = Some(value),
            _ => {}
        }
    }
    let words: Vec<String> = [text, context]
        .into_iter()
        .filter(|w| !w.is_empty())
        .collect();
    link.text = words
        .join("\n\n")
        .chars()
        .take(NEW_THREAD_TEXT_MAX)
        .collect();
    Some(link)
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

/// A link's folder is kept only when it's absolute or under `~`, with no
/// `..` and no control characters; the app then checks it's one of the
/// project's folders.
fn link_folder_ok(folder: &str) -> bool {
    (folder.starts_with('/') || folder == "~" || folder.starts_with("~/"))
        && !folder.split('/').any(|part| part == "..")
        && !folder.chars().any(char::is_control)
}

/// The last thread among links the system handed over at once, as the Swift
/// app's `application(_:open:)` takes the last of them.
pub fn last_thread<'a>(urls: impl IntoIterator<Item = &'a str>) -> Option<String> {
    urls.into_iter().filter_map(thread_id).last()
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
    fn a_new_thread_link_fills_the_box() {
        let link = new_thread("threadbear://new?project=p_d7b98e86&folder=~%2Fdev%2Fme%2Fearshot&text=Who%20was%20this%3F%0Aa+b%2Bc%20%E2%9C%B3").unwrap();
        assert_eq!(link.text, "Who was this?\na b+c \u{2733}");
        assert_eq!(link.project.as_deref(), Some("p_d7b98e86"));
        assert_eq!(link.folder.as_deref(), Some("~/dev/me/earshot"));
        assert_eq!(new_thread("THREADBEAR://New/?text=hi").unwrap().text, "hi");
        // A project id that isn't one is dropped, not passed on.
        assert_eq!(
            new_thread("threadbear://new?project=..%2Fx&text=hi")
                .unwrap()
                .project,
            None
        );
        assert_eq!(new_thread("threadbear://thread/abc"), None);
        assert_eq!(new_thread("https://new?text=hi"), None);
        // Not a thread link either.
        assert_eq!(thread_id("threadbear://new?text=hi"), None);
        let long = format!(
            "threadbear://new?text={}",
            "a".repeat(NEW_THREAD_TEXT_MAX + 5)
        );
        assert_eq!(new_thread(&long).unwrap().text.len(), NEW_THREAD_TEXT_MAX);
    }

    #[test]
    fn a_new_thread_link_adds_context_and_hides_nothing() {
        let link = new_thread(
            "threadbear://new?text=Review%20the%20PR%E2%80%AE%0D%0A&context=MACG-1234%E2%80%8B%07",
        )
        .unwrap();
        assert_eq!(link.text, "Review the PR\n\nMACG-1234");
        assert_eq!(
            new_thread("threadbear://new?context=only").unwrap().text,
            "only"
        );
        // A folder that climbs out, or isn't absolute, is dropped.
        for bad in ["..%2Fx", "%2Fa%2F..%2Fb", "dev%2Fme", "%2Fa%07"] {
            let url = format!("threadbear://new?text=hi&folder={bad}");
            assert_eq!(new_thread(&url).unwrap().folder, None, "{bad}");
        }
        assert_eq!(
            new_thread("threadbear://new?folder=%2FUsers%2Fme%2Fx")
                .unwrap()
                .folder
                .as_deref(),
            Some("/Users/me/x")
        );
    }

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
}
