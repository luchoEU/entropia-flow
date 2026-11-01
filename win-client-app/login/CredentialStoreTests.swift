import Foundation
import Security

final class FakeCredentialBackend: CredentialBackend {
    var value: Data?
    var fail = false
    func read() -> (OSStatus, Data?) { fail ? (errSecAuthFailed, nil) : value.map { (errSecSuccess, $0) } ?? (errSecItemNotFound, nil) }
    func update(_ data: Data) -> OSStatus { if fail { return errSecAuthFailed }; guard value != nil else { return errSecItemNotFound }; value = data; return errSecSuccess }
    func add(_ data: Data) -> OSStatus { if fail { return errSecAuthFailed }; value = data; return errSecSuccess }
    func delete() -> OSStatus { if fail { return errSecAuthFailed }; guard value != nil else { return errSecItemNotFound }; value = nil; return errSecSuccess }
}

final class BlockingCredentialBackend: CredentialBackend {
    var value: Data? = Data("existing".utf8)
    let saving = DispatchSemaphore(value: 0)
    let resume = DispatchSemaphore(value: 0)
    func read() -> (OSStatus, Data?) { value.map { (errSecSuccess, $0) } ?? (errSecItemNotFound, nil) }
    func update(_ data: Data) -> OSStatus { saving.signal(); _ = resume.wait(timeout: .now() + 5); value = data; return errSecSuccess }
    func add(_ data: Data) -> OSStatus { value = data; return errSecSuccess }
    func delete() -> OSStatus { value = nil; return errSecSuccess }
}

@main
struct CredentialStoreTests {
    static func main() throws {
        // ============================================================================
        // ARRANGE
        // ============================================================================
        let backend = FakeCredentialBackend()
        let store = CredentialStore(backend: backend)
        let first = LoginCredential(username: "synthetic", password: "synthetic secret")
        var transaction = CredentialTransaction()
        let epoch = CredentialEpoch()
        let stale = epoch.next()
        // ============================================================================
        // ACT
        // ============================================================================
        transaction.stage(first, remember: false)
        let current = epoch.next()
        let notRemembered = transaction.verified()
        transaction.stage(first, remember: true)
        transaction.cancel()
        let cancelled = transaction.verified()
        transaction.stage(first, remember: true)
        let verified = transaction.verified()
        if let verified { try store.save(verified) }
        let loaded = try store.load()
        backend.fail = true
        let failedUpdate = Result { try store.save(LoginCredential(username: "other", password: "other")) }
        let failedDelete = Result { try store.forget() }
        backend.fail = false
        let afterFailure = try store.load()
        try store.save(LoginCredential(username: "replacement", password: "synthetic replacement"))
        let replaced = try store.load()
        try store.forget()
        let afterForget = try store.load()
        // ============================================================================
        // ASSERT
        // ============================================================================
        precondition(loaded?.username == first.username && loaded?.password == first.password)
        precondition(notRemembered == nil && cancelled == nil && transaction.verified() == nil)
        precondition(!epoch.isCurrent(stale) && epoch.isCurrent(current))
        precondition((try? failedUpdate.get()) == nil && (try? failedDelete.get()) == nil && afterFailure?.username == first.username)
        precondition(replaced?.username == "replacement")
        precondition(afterForget == nil)

        // ============================================================================
        // ARRANGE: A verified save is already inside Keychain when Clear is pressed.
        // ============================================================================
        let blocking = BlockingCredentialBackend()
        let coordinator = CredentialCoordinator(store: CredentialStore(backend: blocking))
        let saveToken = coordinator.begin()
        let saved = DispatchSemaphore(value: 0)
        let cleared = DispatchSemaphore(value: 0)
        // ============================================================================
        // ACT
        // ============================================================================
        coordinator.save(first, token: saveToken) { _ in saved.signal() }
        precondition(blocking.saving.wait(timeout: .now() + 5) == .success)
        let clearToken = coordinator.clear { _ in cleared.signal() }
        blocking.resume.signal()
        precondition(saved.wait(timeout: .now() + 5) == .success)
        precondition(cleared.wait(timeout: .now() + 5) == .success)
        // ============================================================================
        // ASSERT
        // ============================================================================
        precondition(!coordinator.isCurrent(saveToken) && coordinator.isCurrent(clearToken))
        precondition(blocking.value == nil)
    }
}
