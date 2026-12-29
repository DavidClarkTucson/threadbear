import Foundation
import Observation

/// Where a message box's cursor is, in its words (UTF-16). A plain reference,
/// so moving the cursor doesn't redraw the box; the text field keeps it up to
/// date and puts the cursor back there after the words change.
public final class TextCursor {
    public var range = NSRange(location: NSNotFound, length: 0)

    public init() {}
}

/// What's in a thread's message box and not sent. The box only shows it, so a
/// photo that's ready, or a send that didn't go, once the box is off the screen
/// still ends up in its own thread's.
@MainActor @Observable public final class MessageDraft<Photo>: Hashable {
    public let threadId: String
    public var text = ""
    public var photos: [Photo] = []
    /// Photos still being prepared.
    public var adding = 0
    /// On its way. The words stay until it's gone, and nothing more goes in.
    public private(set) var sending = false
    @ObservationIgnored public let cursor = TextCursor()

    init(threadId: String) { self.threadId = threadId }

    public var isEmpty: Bool { text.isEmpty && photos.isEmpty && adding == 0 }

    /// Empties it if `go` says it went, and otherwise leaves it as it was.
    public func send(_ go: @MainActor () async -> Bool) async {
        guard !sending else { return }
        sending = true
        if await go() {
            text = ""
            photos = []
        }
        sending = false
    }

    nonisolated public static func == (a: MessageDraft, b: MessageDraft) -> Bool { a === b }
    nonisolated public func hash(into hasher: inout Hasher) { hasher.combine(ObjectIdentifier(self)) }
}

/// Which draft each open thread's box shows, and which are kept as threads
/// close. In memory only. Over the list, a box starts empty and goes with its
/// page, as on every iPhone. Beside it (InboxLayout), where one tap in the list
/// closes what's open, a thread has one draft, there again when it's next opened.
@MainActor public final class MessageDrafts<Photo> {
    public typealias Draft = MessageDraft<Photo>

    /// Of threads that aren't open.
    private var kept: [String: Draft] = [:]

    public init() {}

    /// For a thread that's opening, over the ones in `open` or in their place.
    public func opens(_ threadId: String, over open: [Draft], in layout: InboxLayout) -> Draft {
        if layout == .beside, let same = open.last(where: { $0.threadId == threadId }) { return same }
        return kept.removeValue(forKey: threadId) ?? Draft(threadId: threadId)
    }

    /// For a thread a notification opens in place of all that's open over the
    /// list. He didn't leave them, so their words are kept.
    public func takesOver(_ threadId: String, from open: [Draft]) -> Draft {
        let draft = opens(threadId, over: open, in: .beside)
        keep(open.filter { $0 != draft })
        return draft
    }

    /// The open threads have changed, in this layout.
    public func changed(from old: [Draft], to new: [Draft], in layout: InboxLayout) {
        if layout == .beside { keep(old.filter { !new.contains($0) }) }
    }

    /// An empty one too: words can still come back to it. Of a thread's two boxes
    /// from when they were over the list, the upper one's words.
    private func keep(_ closed: [Draft]) {
        for draft in closed where !draft.isEmpty || kept[draft.threadId] == nil { kept[draft.threadId] = draft }
    }
}
