import SwiftUI
import ThreadbearKit

// The parts of an iPhone Duo's two halves, open: the list on the left, the
// open thread on the right (InboxView; ThreadbearKit's InboxLayout has the rules).

/// On the right with no thread open.
struct NoThreadOpen: View {
    var body: some View {
        ContentUnavailableView("No thread open", systemImage: "text.bubble",
                               description: Text("Choose one in the list to read it here."))
    }
}

/// What the list was showing as it moved from one layout to the other.
struct ListPlace {
    /// Its top row, unless it was at its own top.
    var row: String?
    var searching: Bool
}

extension View {
    /// The row of the thread on show beside the list, marked as the Mac's
    /// sidebar marks one. Never over the list, where there's no thread on show.
    func chosenRow(_ chosen: Bool) -> some View {
        listRowBackground(chosen ? ChosenRowBackground() : nil)
            .accessibilityAddTraits(chosen ? .isSelected : [])
    }
}

private struct ChosenRowBackground: View {
    var body: some View {
        RoundedRectangle(cornerRadius: 12, style: .continuous)
            .fill(Color(uiColor: .secondarySystemFill))
            .padding(.horizontal, 6)
    }
}

/// What's typed to a thread, kept while another is chosen beside the list: one
/// tap there would lose it otherwise. In memory only. Over the list it's kept
/// only as a notification puts another thread in its place (`hold`).
@MainActor final class KeptDrafts {
    struct Draft {
        var text: String
        var photos: [PickedPhoto]
    }

    private var drafts: [String: Draft] = [:]
    /// In the message box on show, not kept yet.
    private var typing: (threadId: String, draft: Draft)?
    /// The list is beside the thread.
    var keeps = false

    /// The message box as it is now. Folded since, what was kept for it is old.
    func note(_ text: String, _ photos: [PickedPhoto], for threadId: String) {
        let draft = text.isEmpty && photos.isEmpty ? nil : Draft(text: text, photos: photos)
        typing = draft.map { (threadId, $0) }
        drafts[threadId] = keeps ? draft : nil
    }

    /// Keeps what's in the box of a thread another is about to take the place of.
    func hold(_ threadId: String) {
        if let typing, typing.threadId == threadId { drafts[threadId] = typing.draft }
    }

    func forget(_ threadId: String) {
        drafts[threadId] = nil
        typing = nil
    }

    func draft(for threadId: String) -> Draft? { drafts[threadId] }
}

extension EnvironmentValues {
    @Entry var keptDrafts: KeptDrafts?
    /// The open thread is the first one, beside the list, so its bar has no Back.
    @Entry var isFirstBesideList = false
}
