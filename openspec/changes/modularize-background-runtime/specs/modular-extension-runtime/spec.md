## ADDED Requirements

### Requirement: Background modules have an explicit composition root
The packaged worker SHALL compose Redmine transport, notification state, and runtime listeners. Loading a component SHALL NOT register events or start synchronization on its own.

#### Scenario: Worker starts
- **WHEN** Chromium loads the packaged worker
- **THEN** the composition root installs the existing listeners and repairs the periodic alarm without starting synchronization

### Requirement: Runtime contracts survive the module extraction
The worker SHALL retain its existing message and response shapes, alarm names, and local and synchronized storage formats.

#### Scenario: An existing profile is used after upgrade
- **WHEN** the modular worker starts with existing configuration, notification state, and an unresolved write intent
- **THEN** it uses the existing profile state and requires verification before retrying an uncertain issue update
