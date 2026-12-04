# Redmine Profile State Isolation

MewMewNotification stores credentials and notification state locally. A profile is activated only after Redmine verifies the current user.

## Profile identity

`profileId` is a SHA-256 digest of the normalized Redmine origin/path, verified Redmine user ID, and a random local credential binding. Changing the API key or server rotates the binding. The stored binding records which server may use the local key, so a server URL received through Chrome Sync requires compatible credentials on that device.

## Local storage schema

Profile state uses `profileStateV1:<profileId>:<domain>` keys. Domains include history, issue snapshots, read and seen IDs, sync cursor, project cache, and sync health. API keys, credential bindings, profile state, and migration outcomes remain in `chrome.storage.local`; only non-sensitive preferences use sync storage.

At most five recent profile namespaces are retained. Cleanup never removes the active profile. Read IDs are bounded by both entry count and serialized byte size.

## Action boundary

Notification records and issue-action messages carry their `profileId`. Background handlers compare the request, record, and active profile and use the verified connection throughout the operation. A stale card receives `profileMismatch` before any Redmine request for that action.

## Legacy migration

Legacy notification history is eligible for import after Redmine verifies the profile and the record identifies that profile and server. Unattributed legacy state is kept in a separate local storage entry that the inbox and sync never read. A new profile starts with an empty sync cursor. After the migration writes succeed, the worker removes the original keys and records completion. Restarting between writes and cleanup resumes cleanup.
