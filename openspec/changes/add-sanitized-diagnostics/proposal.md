## Why

Provide device-local troubleshooting for Redmine synchronization without disclosing credentials or issue content.

## What Changes

- Add an opt-in, bounded event store and safe JSON export in Options.
- Allow only a fixed set of synchronization outcome events and validate the snapshot before export.

## Capabilities

### New Capabilities

- `sanitized-diagnostics`: Local operational events and validated health snapshots.

### Modified Capabilities

## Impact

Background runtime messaging, Options, local storage, packaging, and the public privacy policy.
