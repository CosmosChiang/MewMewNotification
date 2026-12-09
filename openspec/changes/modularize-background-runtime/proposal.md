## Why

Separate Redmine transport, notification state, and extension listeners so each can evolve without changing the runtime contract.

## What Changes

- Use the background service worker as the composition root.
- Extract the current implementation and retain its runtime, storage, alarm, and Redmine write semantics.

## Capabilities

### New Capabilities

- `modular-extension-runtime`: Background modules with explicit startup wiring.

### Modified Capabilities

## Impact

Background worker, package allowlist, and unit test loader.
