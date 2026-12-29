import Foundation
import Testing
@testable import ThreadbearKit

/// What's typed to a thread and not sent, as threads open over the list and
/// beside it (issue 194). A box is its thread's `MessageDraft`, and what's open
/// is a list of them, the one on show last.
@MainActor @Suite struct MessageDraftsTests {
    typealias Draft = MessageDraft<String>
    let drafts = MessageDrafts<String>()

    /// From the list, or a link in the one on show.
    private func push(_ id: String, on open: inout [Draft], in layout: InboxLayout) {
        show(open + [drafts.opens(id, over: open, in: layout)], &open, in: layout)
    }

    /// From the list beside it, in place of what's open.
    private func swap(_ id: String, for open: inout [Draft]) {
        show([drafts.opens(id, over: open, in: .beside)], &open, in: .beside)
    }

    private func back(_ open: inout [Draft], in layout: InboxLayout) { show(Array(open.dropLast()), &open, in: layout) }

    private func show(_ new: [Draft], _ open: inout [Draft], in layout: InboxLayout) {
        drafts.changed(from: open, to: new, in: layout)
        open = new
    }

    @Test func besideTheListWhatsTypedIsKeptAsAnothersChosen() {
        var open: [Draft] = []
        push("a", on: &open, in: .beside)
        open[0].text = "Half a sentence"
        open[0].photos = ["p1"]
        swap("b", for: &open)
        #expect(open[0].text.isEmpty && open[0].photos.isEmpty)
        open[0].text = "For b"
        swap("a", for: &open)
        #expect(open[0].text == "Half a sentence" && open[0].photos == ["p1"])
        swap("b", for: &open)
        #expect(open[0].text == "For b")
    }

    /// Opened unfolded, typed in folded, then another chosen unfolded.
    @Test func whatsTypedFoldedIsKeptOnceUnfolded() {
        var open: [Draft] = []
        push("a", on: &open, in: .beside)
        open[0].text = "Typed folded"
        swap("b", for: &open)
        swap("a", for: &open)
        #expect(open[0].text == "Typed folded")
    }

    @Test func overTheListGoingBackDropsIt() {
        var open: [Draft] = []
        push("a", on: &open, in: .stacked)
        open[0].text = "Half a sentence"
        back(&open, in: .stacked)
        push("a", on: &open, in: .stacked)
        #expect(open[0].text.isEmpty)
    }

    /// Kept beside the list and opened again folded, it goes like any other.
    @Test func keptBesideTheListThenLeftFoldedItGoes() {
        var open: [Draft] = []
        push("a", on: &open, in: .beside)
        open[0].text = "Half a sentence"
        swap("b", for: &open)
        back(&open, in: .stacked)
        push("a", on: &open, in: .stacked)
        #expect(open[0].text == "Half a sentence")
        back(&open, in: .stacked)
        push("a", on: &open, in: .stacked)
        #expect(open[0].text.isEmpty)
    }

    /// Another's on show, folded since, as it turns out it didn't go.
    @Test func wordsThatDidntGoAreInTheirOwnBox() async {
        var open: [Draft] = []
        push("a", on: &open, in: .beside)
        let sent = open[0]
        sent.text = "Didn't go"
        sent.photos = ["p1"]
        await sent.send {
            #expect(sent.sending)
            swap("b", for: &open)
            open[0].text = "For b"
            return false
        }
        #expect(open[0].text == "For b" && open[0].photos.isEmpty && !open[0].sending)
        swap("a", for: &open)
        #expect(open[0].text == "Didn't go" && open[0].photos == ["p1"] && !open[0].sending)
        swap("b", for: &open)
        #expect(open[0].text == "For b")
    }

    /// On show again while it's on its way: it says so, and takes no typing.
    @Test(arguments: [true, false]) func comingBackToASendOnItsWay(goes: Bool) async {
        var open: [Draft] = []
        push("a", on: &open, in: .beside)
        open[0].text = "On its way"
        await open[0].send {
            swap("b", for: &open)
            swap("a", for: &open)
            #expect(open[0].sending && open[0].text == "On its way")
            return goes
        }
        #expect(!open[0].sending && open[0].text == (goes ? "" : "On its way"))
    }

    /// It went while another was on show: nothing's there to send again.
    @Test func whatsSentIsntKept() async {
        var open: [Draft] = []
        push("a", on: &open, in: .beside)
        open[0].text = "Went"
        open[0].photos = ["p1"]
        await open[0].send {
            swap("b", for: &open)
            return true
        }
        swap("a", for: &open)
        #expect(open[0].isEmpty)
    }

    /// A links to B and B back to A.
    @Test func bothBoxesOfAThreadAreTheOneDraftBesideTheList() async {
        var open: [Draft] = []
        push("a", on: &open, in: .beside)
        open[0].text = "Only once"
        push("b", on: &open, in: .beside)
        push("a", on: &open, in: .beside)
        #expect(open[2].text == "Only once")
        await open[2].send { true }
        back(&open, in: .beside)
        back(&open, in: .beside)
        #expect(open.map(\.threadId) == ["a"] && open[0].text.isEmpty)
    }

    /// Going back to the first of them isn't leaving the thread.
    @Test func typedInTheUpperBoxItsInTheLowerOne() {
        var open: [Draft] = []
        push("a", on: &open, in: .beside)
        push("b", on: &open, in: .beside)
        push("a", on: &open, in: .beside)
        open[2].text = "Typed on top"
        back(&open, in: .beside)
        back(&open, in: .beside)
        #expect(open[0].text == "Typed on top")
        swap("c", for: &open)
        swap("a", for: &open)
        #expect(open[0].text == "Typed on top")
    }

    /// Over the list each has always had its own.
    @Test func overTheListEachBoxIsItsOwn() {
        var open: [Draft] = []
        push("a", on: &open, in: .stacked)
        open[0].text = "Below"
        push("b", on: &open, in: .stacked)
        push("a", on: &open, in: .stacked)
        #expect(open[2].text.isEmpty)
        open[2].text = "On top"
        back(&open, in: .stacked)
        back(&open, in: .stacked)
        #expect(open[0].text == "Below")
    }

    /// Two boxes from when it was folded, both closed by a tap in the list.
    @Test func ofTwoBoxesTheUpperOnesWordsAreKept() {
        for (below, onTop, kept) in [("Below", "On top", "On top"), ("Below", "", "Below")] {
            let drafts = MessageDrafts<String>()
            let lower = drafts.opens("a", over: [], in: .stacked)
            let upper = drafts.opens("a", over: [lower], in: .stacked)
            lower.text = below
            upper.text = onTop
            drafts.changed(from: [lower, upper], to: [], in: .beside)
            #expect(drafts.opens("a", over: [], in: .beside).text == kept)
        }
    }

    /// Still being prepared as another thread's chosen.
    @Test func aPhotoOnItsWayGoesToItsOwnThread() {
        var open: [Draft] = []
        push("a", on: &open, in: .beside)
        let first = open[0]
        first.adding = 1
        swap("b", for: &open)
        first.adding = 0
        first.photos.append("late")
        #expect(open[0].photos.isEmpty)
        swap("a", for: &open)
        #expect(open[0].photos == ["late"])
    }

    /// Words put back in an empty box (a message refused, or taken back) once
    /// another's been chosen.
    @Test func wordsPutBackInAClosedBoxAreThere() {
        var open: [Draft] = []
        push("a", on: &open, in: .beside)
        let first = open[0]
        swap("b", for: &open)
        first.text = "Refused"
        swap("a", for: &open)
        #expect(open[0].text == "Refused")
    }

    /// Over the list, the notification's thread takes the place of all that's open.
    @Test func aNotificationLeavesTheWordsWithTheirOwnThread() {
        var open: [Draft] = []
        push("a", on: &open, in: .stacked)
        open[0].text = "For a"
        push("c", on: &open, in: .stacked)
        open[1].text = "For c"
        show([drafts.takesOver("b", from: open)], &open, in: .stacked)
        #expect(open[0].threadId == "b" && open[0].text.isEmpty)
        back(&open, in: .stacked)
        push("a", on: &open, in: .stacked)
        #expect(open[0].text == "For a")
        push("c", on: &open, in: .stacked)
        #expect(open[1].text == "For c")
    }

    /// It was opened from a search, or is under another.
    @Test func aNotificationForAThreadThatsOpenKeepsItsWords() {
        var open: [Draft] = []
        push("a", on: &open, in: .stacked)
        open[0].text = "For a"
        show([drafts.takesOver("a", from: open)], &open, in: .stacked)
        #expect(open[0].text == "For a")
        push("b", on: &open, in: .stacked)
        open[1].text = "For b"
        show([drafts.takesOver("a", from: open)], &open, in: .stacked)
        #expect(open.map(\.threadId) == ["a"] && open[0].text == "For a")
        push("b", on: &open, in: .stacked)
        #expect(open[1].text == "For b")
    }
}
