import Foundation
import Security

struct LoginCredential: Codable {
    let username: String
    let password: String
}

struct CredentialTransaction {
    private var pending: LoginCredential?
    mutating func stage(_ credential: LoginCredential, remember: Bool) { pending = remember ? credential : nil }
    mutating func cancel() { pending = nil }
    mutating func verified() -> LoginCredential? { defer { pending = nil }; return pending }
}

final class CredentialEpoch {
    private let lock = NSLock()
    private var generation = 0
    func next() -> Int { lock.lock(); defer { lock.unlock() }; generation += 1; return generation }
    func isCurrent(_ value: Int) -> Bool { lock.lock(); defer { lock.unlock() }; return generation == value }
}

protocol CredentialBackend {
    func read() -> (OSStatus, Data?)
    func update(_ data: Data) -> OSStatus
    func add(_ data: Data) -> OSStatus
    func delete() -> OSStatus
}

struct SystemCredentialBackend: CredentialBackend {
    private var query: [String: Any] {
        [kSecClass as String: kSecClassGenericPassword,
         kSecAttrService as String: (Bundle.main.bundleIdentifier == "com.entropia.flow.mac.login" ? "com.entropia.flow.mac" : "com.entropia.flow.macdev") + ".account-login",
         kSecAttrAccount as String: "saved-login",
         kSecAttrSynchronizable as String: false]
    }

    func read() -> (OSStatus, Data?) {
        var request = query
        request[kSecReturnData as String] = true
        request[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?
        let status = SecItemCopyMatching(request as CFDictionary, &result)
        return (status, result as? Data)
    }
    func update(_ data: Data) -> OSStatus {
        SecItemUpdate(query as CFDictionary, [kSecValueData as String: data] as CFDictionary)
    }
    func add(_ data: Data) -> OSStatus {
        var request = query
        request[kSecValueData as String] = data
        return SecItemAdd(request as CFDictionary, nil)
    }
    func delete() -> OSStatus { SecItemDelete(query as CFDictionary) }
}

enum CredentialStoreError: Error { case unavailable }

struct CredentialStore {
    let backend: CredentialBackend
    init(backend: CredentialBackend = SystemCredentialBackend()) { self.backend = backend }

    func load() throws -> LoginCredential? {
        let (status, data) = backend.read()
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let data = data,
              let credential = try? JSONDecoder().decode(LoginCredential.self, from: data) else { throw CredentialStoreError.unavailable }
        return credential
    }
    func save(_ credential: LoginCredential) throws {
        let data = try JSONEncoder().encode(credential)
        let status = backend.update(data)
        if status == errSecItemNotFound {
            guard backend.add(data) == errSecSuccess else { throw CredentialStoreError.unavailable }
        } else if status != errSecSuccess { throw CredentialStoreError.unavailable }
    }
    func forget() throws {
        let status = backend.delete()
        guard status == errSecSuccess || status == errSecItemNotFound else { throw CredentialStoreError.unavailable }
    }
}

/// Serializing Keychain mutations ensures a Clear queued after a save deletes
/// that save, while the epoch prevents older pending work from starting later.
final class CredentialCoordinator {
    private let queue = DispatchQueue(label: "com.entropia.flow.login.keychain", qos: .userInitiated)
    private let epoch = CredentialEpoch()
    private let store: CredentialStore
    init(store: CredentialStore = CredentialStore()) { self.store = store }
    func begin() -> Int { epoch.next() }
    func isCurrent(_ token: Int) -> Bool { epoch.isCurrent(token) }
    func load(_ token: Int, completion: @escaping (Result<LoginCredential?, Error>?) -> Void) {
        queue.async {
            guard self.isCurrent(token) else { completion(nil); return }
            completion(Result { try self.store.load() })
        }
    }
    func save(_ credential: LoginCredential, token: Int, completion: @escaping (Result<Void, Error>?) -> Void) {
        queue.async {
            guard self.isCurrent(token) else { completion(nil); return }
            completion(Result { try self.store.save(credential) })
        }
    }
    func clear(completion: @escaping (Result<Void, Error>) -> Void) -> Int {
        let token = epoch.next()
        queue.async { completion(Result { try self.store.forget() }) }
        return token
    }
}
