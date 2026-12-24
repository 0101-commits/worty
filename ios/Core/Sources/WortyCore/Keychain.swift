import Foundation
import Security

/// 열쇠는 UserDefaults 가 아니라 키체인에 둔다. 다른 기기나 백업으로 옮겨지지 않는다.
public enum Keychain {
    private static func base(_ key: String) -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: "com.ecom0101.worty", kSecAttrAccount as String: key]
    }
    public static func get(_ key: String) -> String? {
        var q = base(key)
        q[kSecReturnData as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        var out: CFTypeRef?
        guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let d = out as? Data else { return nil }
        return String(data: d, encoding: .utf8)
    }
    @discardableResult
    public static func set(_ key: String, _ value: String?) -> Bool {
        SecItemDelete(base(key) as CFDictionary)
        guard let value else { return true }
        var q = base(key)
        q[kSecValueData as String] = Data(value.utf8)
        q[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        return SecItemAdd(q as CFDictionary, nil) == errSecSuccess
    }
}
