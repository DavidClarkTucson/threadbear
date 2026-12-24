import Foundation
import Testing
@testable import ThreadbearKit

/// The share extension's half of starting a thread (ShareStart.swift).
struct ShareStartTests {
    private let pairing = SharedPairing(deploymentURL: URL(string: "https://bear-1.convex.cloud")!, token: "tok")

    /// Answers each request in turn and keeps what was asked.
    private actor Server {
        var answers: [Result<(String, Int), URLError>]
        private(set) var asked: [(url: String, type: String?, body: Data)] = []
        init(_ answers: [Result<(String, Int), URLError>]) { self.answers = answers }
        func answer(_ request: URLRequest, _ body: Data) throws -> (Data, Int) {
            asked.append((request.url!.absoluteString, request.value(forHTTPHeaderField: "Content-Type"), body))
            let (text, status) = try answers.removeFirst().get()
            return (Data(text.utf8), status)
        }
        private func json(_ i: Int) -> [String: Any] { (try? JSONSerialization.jsonObject(with: asked[i].body) as? [String: Any]) ?? [:] }
        func args(_ i: Int) -> String {
            let data = try? JSONSerialization.data(withJSONObject: json(i)["args"] ?? [:], options: [.sortedKeys])
            return String(decoding: data ?? Data(), as: UTF8.self)
        }
        func path(_ i: Int) -> String? { json(i)["path"] as? String }
    }

    private func sender(_ server: Server) -> ShareSender {
        ShareSender(pairing: pairing) { try await server.answer($0, $1) }
    }

    @Test func aPictureGoesUpAndThenStartsTheThread() async throws {
        let server = Server([.success((#"{"status":"success","value":"https://up.example/1"}"#, 200)),
                             .success((#"{"storageId":"s1"}"#, 200)),
                             .success((#"{"status":"success","value":"c1"}"#, 200))])
        let send = sender(server)
        let id = try await send.upload(Data([1, 2]))
        try await send.start(text: "Look", images: [id], startKey: "k")
        #expect(await server.path(0) == "phone:imageUploadUrl")
        #expect(await server.asked[1].url == "https://up.example/1")
        #expect(await server.asked[1].type == "image/jpeg")
        #expect(await server.asked[1].body == Data([1, 2]))
        #expect(await server.asked[2].url == "https://bear-1.convex.cloud/api/mutation")
        #expect(await server.path(2) == "phone:create")
        // The backend refuses a startKey beside photos.
        #expect(await server.args(2) == #"{"images":["s1"],"text":"Look","token":"tok"}"#)
    }

    @Test func wordsAloneCarryAKeySoTryingAgainStartsOneThread() async throws {
        let server = Server([.success((#"{"status":"success","value":"c1"}"#, 200))])
        let key = ShareSender.startKey(now: Date(timeIntervalSince1970: 1_766_000_000))
        try await sender(server).start(text: "Hi", images: [], startKey: key)
        #expect(await server.args(0) == #"{"startKey":"\#(key)","text":"Hi","token":"tok"}"#)
        // phone.ts checks this shape.
        #expect(key.wholeMatch(of: /\d{13}-[A-Fa-f0-9]{8}-(?:[A-Fa-f0-9]{4}-){3}[A-Fa-f0-9]{12}/) != nil)
    }

    @Test(arguments: [
        (Result<(String, Int), URLError>.failure(URLError(.notConnectedToInternet)), ShareFailure.offline),
        (.failure(URLError(.timedOut)), .unsure),
        (.failure(URLError(.networkConnectionLost)), .unsure),
        (.success(("<html>", 502)), .unsure),
        (.success((#"{"status":"error","errorMessage":"x","errorData":{"kind":"auth","message":"No"}}"#, 560)), .signedOut),
        (.success((#"{"status":"error","errorMessage":"x","errorData":{"kind":"tooMany","message":"Too much is waiting"}}"#, 560)), .refused("Too much is waiting")),
    ])
    func aFailedStartSaysWhetherItCouldHaveStarted(answer: Result<(String, Int), URLError>, expected: ShareFailure) async {
        await #expect(throws: expected) { try await sender(Server([answer])).start(text: "Hi", images: [], startKey: "k") }
    }

    @Test func troubleUploadingIsNeverUnsure() async {
        await #expect(throws: ShareFailure.offline) { try await sender(Server([.failure(URLError(.timedOut))])).upload(Data()) }
        let lost = Server([.success((#"{"status":"success","value":"https://up.example/1"}"#, 200)), .failure(URLError(.networkConnectionLost))])
        await #expect(throws: ShareFailure.offline) { try await sender(lost).upload(Data()) }
    }

    @Test func theNoteComesFirstAndNothingIsSaidTwice() {
        let shared = SharedWords.tidy(["A page", " A page\n", "https://example.com/", ""])
        #expect(shared == ["A page", "https://example.com/"])
        #expect(SharedWords.message(note: " Read this \n", shared: shared) == "Read this\n\nA page\n\nhttps://example.com/")
        #expect(SharedWords.message(note: "", shared: []) == "")
    }

    @Test func hiddenCharactersAreLeftOutAndEmojiKept() {
        #expect(SharedWords.tidy(["a\u{200B}\u{202E}b\u{E0041}\u{0007}\r\nc"]) == ["ab\nc"])
        #expect(SharedWords.tidy(["👩‍💻 ❤️"]) == ["👩‍💻 ❤️"])
        #expect(SharedWords.tidy([String(repeating: "a", count: 30_000)])[0].count == SharedWords.maxScalars)
    }

    @Test func aKeptShareWaitsForTheAppOldestFirst() throws {
        let folder = FileManager.default.temporaryDirectory.appending(path: "outbox-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: folder) }
        let outbox = ShareOutbox(folder: folder)
        #expect(outbox.next() == nil)
        try outbox.save(text: "Second", photos: [], now: Date(timeIntervalSince1970: 1_766_000_002))
        try outbox.save(text: "First", photos: [Data([1]), Data([2])], now: Date(timeIntervalSince1970: 1_766_000_001))
        let first = try #require(outbox.next())
        #expect(first.text == "First")
        #expect(first.photos == [Data([1]), Data([2])])
        #expect(outbox.next()?.id == first.id)
        outbox.remove(first.id)
        #expect(outbox.next()?.text == "Second")
        outbox.clear()
        #expect(outbox.next() == nil)
    }
}
