import Foundation
import Observation
import UIKit
import UniformTypeIdentifiers

/// What's being shared, and sending it.
@MainActor @Observable final class ShareModel {
    enum Phase: Equatable {
        case loading, ready, sending, started, kept
        case failed(ShareFailure)
    }

    struct Picture: Identifiable {
        let id = UUID()
        let jpeg: Data
        let thumbnail: UIImage
        /// Once it's up, so trying again doesn't send it twice.
        var storageId: String?
    }

    var note = ""
    private(set) var phase = Phase.loading
    private(set) var pictures: [Picture] = []
    private(set) var words: [String] = []
    /// Something was shared that couldn't be read, so it isn't left out silently.
    private(set) var missing = 0
    let pairing = SharedPairingStore.load()
    @ObservationIgnored var close: () -> Void = {}
    @ObservationIgnored private var sending: Task<Void, Never>?
    @ObservationIgnored private let startKey = ShareSender.startKey()

    var isEmpty: Bool { pictures.isEmpty && words.isEmpty && note.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
    var canStart: Bool {
        guard pairing != nil, !isEmpty else { return false }
        return switch phase {
        case .ready, .failed: phase != .failed(.signedOut)
        case .loading, .sending, .started, .kept: false
        }
    }

    func load(_ items: [NSExtensionItem]) async {
        var pieces: [String] = []
        for item in items {
            if let text = item.attributedContentText?.string { pieces.append(text) }
            // One at a time: an extension has little memory for pictures.
            for provider in (item.attachments ?? []).map(Attachment.init) {
                switch await provider.read() {
                case .picture(let picture) where pictures.count < PhotoPrep.maxPhotos:
                    pictures.append(Picture(jpeg: picture.jpeg, thumbnail: UIImage(cgImage: picture.thumbnail)))
                case .words(let text): pieces.append(text)
                case .picture, .unreadable: missing += 1
                }
            }
        }
        words = SharedWords.tidy(pieces)
        phase = .ready
    }

    func start() {
        guard canStart, let pairing else { return }
        phase = .sending
        let message = SharedWords.message(note: note, shared: words)
        sending = Task {
            let sender = ShareSender(pairing: pairing)
            do {
                for i in pictures.indices where pictures[i].storageId == nil {
                    pictures[i].storageId = try await sender.upload(pictures[i].jpeg)
                }
                try Task.checkCancellation()
                try await sender.start(text: message, images: pictures.compactMap(\.storageId), startKey: startKey)
                phase = .started
                await closeSoon()
            } catch let failure as ShareFailure {
                phase = .failed(failure)
            } catch is CancellationError {
            } catch {
                phase = .failed(.refused(error.localizedDescription))
            }
        }
    }

    /// Offline: left for the app to open in its New thread sheet.
    func keep() {
        do {
            guard let outbox = ShareOutbox.shared() else { throw CocoaError(.fileNoSuchFile) }
            try outbox.save(text: SharedWords.message(note: note, shared: words), photos: pictures.map(\.jpeg))
            phase = .kept
            Task { await closeSoon() }
        } catch {
            phase = .failed(.refused("Couldn't save it: \(error.localizedDescription)"))
        }
    }

    func cancel() {
        sending?.cancel()
        close()
    }

    /// Long enough to read that it worked.
    private func closeSoon() async {
        try? await Task.sleep(for: .seconds(1))
        close()
    }
}

/// One shared thing. NSItemProvider isn't marked Sendable, but it's made to
/// be read from any thread.
nonisolated struct Attachment: @unchecked Sendable {
    enum Content: Sendable {
        case picture(PhotoPrep.Prepared), words(String), unreadable
    }

    let provider: NSItemProvider

    func read() async -> Content {
        if provider.hasItemConformingToTypeIdentifier(UTType.image.identifier) {
            var data = await imageFile()
            if data == nil { data = await imageItem() }
            guard let data, let picture = await PhotoPrep.preparedInTurn(from: data) else { return .unreadable }
            return .picture(picture)
        }
        if provider.hasItemConformingToTypeIdentifier(UTType.url.identifier),
           !provider.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier) {
            return await item(.url) { ($0 as? URL)?.absoluteString }.map(Content.words) ?? .unreadable
        }
        if provider.hasItemConformingToTypeIdentifier(UTType.plainText.identifier) {
            return await item(.plainText) { value in
                if let text = value as? String { return text }
                if let data = value as? Data { return String(data: data, encoding: .utf8) }
                guard let url = value as? URL, Self.small(url) else { return nil }
                return try? String(contentsOf: url, encoding: .utf8)
            }.map(Content.words) ?? .unreadable
        }
        return .unreadable
    }

    /// As a file, so its size is known before it's read (PhotoWords.pastedData).
    private func imageFile() async -> Data? {
        await withCheckedContinuation { done in
            _ = provider.loadFileRepresentation(forTypeIdentifier: UTType.image.identifier) { url, _ in
                done.resume(returning: url.flatMap { Self.small($0) ? try? Data(contentsOf: $0) : nil })
            }
        }
    }

    /// The screenshot editor hands over a picture in memory, with no file.
    private func imageItem() async -> Data? {
        await item(.image) { value in
            if let url = value as? URL { return Self.small(url) ? try? Data(contentsOf: url) : nil }
            if let data = value as? Data { return data }
            return (value as? UIImage)?.pngData()
        }
    }

    private func item<T: Sendable>(_ type: UTType, _ read: @escaping @Sendable (Any?) -> T?) async -> T? {
        await withCheckedContinuation { done in
            provider.loadItem(forTypeIdentifier: type.identifier, options: nil) { value, _ in done.resume(returning: read(value)) }
        }
    }

    private static func small(_ url: URL) -> Bool {
        ((try? url.resourceValues(forKeys: [.fileSizeKey]))?.fileSize).map { $0 <= PhotoPrep.maxSourceBytes } ?? false
    }
}
