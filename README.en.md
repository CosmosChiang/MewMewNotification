# MewMewNotification

[![CI/CD Pipeline](https://github.com/CosmosChiang/MewMewNotification/actions/workflows/ci.yml/badge.svg)](https://github.com/CosmosChiang/MewMewNotification/actions/workflows/ci.yml)
[![Test Coverage](https://codecov.io/gh/CosmosChiang/MewMewNotification/branch/main/graph/badge.svg)](https://codecov.io/gh/CosmosChiang/MewMewNotification)

![MewMewNotification Logo](icons/icon128.png)

[繁體中文 README](README.md)

MewMewNotification is a multilingual Chrome extension that checks Redmine for issue updates on a schedule and provides a notification inbox and project filtering.

## Screenshots

![Redmine settings with server URL and API key fields and the Test Connection button](docs/images/options.png)
![Notification inbox with Unread, Read, and All tabs, a search field, and two sample unread updates](docs/images/popup.png)

## Main Features

- Periodic checks for Redmine issue updates with a configurable interval from 1 to 60 minutes
- Desktop notifications and sound alerts, never miss important info
- 30-second connection timeout protection to prevent hanging connections
- Secure API key storage in local extension storage only, without cross-device sync
- One-click mark all notifications as read and explicit notification history clearing
- Multi-language interface (Traditional Chinese, Simplified Chinese, Japanese, English; easily extensible)
- Direct links to Redmine issue pages for quick tracking
- Notification inbox with unread, read, and all views plus lightweight search
- Update digest summaries for status, priority, assignee, and subject changes
- Expandable **More actions** panel for quick reply, status changes, and assignee updates
- Issue filters can limit results to issues assigned to you and include issues you watch
- Notification focus controls: per-project include/exclude rules, change-type filters, quiet hours, and short-window bundling
- The display limit applies to the inbox and unread badge, and each Redmine profile retains up to 100 notifications for searching

## Installation & Setup

1. Install from Chrome Web Store or load unpacked extension manually.
2. Right-click the MewMewNotification icon in the browser toolbar and select "Options", or click the settings button in the popup window.
3. Enter your Redmine server URL and API Key in the settings page.
   - API Key can be found in your Redmine account settings page.
   - HTTPS is recommended; if you use HTTP, the extension will still connect but show a red insecure-connection warning.
4. Save your Redmine settings and grant access to the server when Chrome prompts you. Use "Test Connection" to verify the URL and API key.
5. Set and save your check interval, display limit, and project rules in Notifications. Set and save your interface language in Language.

## Notification Management

- Supports notification inbox management:
  - **Unread / Read / All views** let you filter unread, read, or all retained notifications. The display limit applies in each view.
  - **Search**: Filter the selected inbox view by issue id, title, project, or assignee.
  - **Update digest**: Updated issue cards show changed fields when comparable Redmine data is available.
  - **Mark all as read**: Marks all notifications as read, keeps history for later review.
  - **Clear history**: Deletes retained notification history after confirmation and cannot be undone.
- Each issue card now includes a **More actions** button:
  - **Quick reply**: Post a Redmine note directly from the popup with lightweight
    Markdown preview.
  - **Change status**: Pick an available Redmine status and apply it without opening
    the full issue page.
  - **Change assignee**: Reassign the issue from the popup when assignable users are
    available.
  - Action availability follows Redmine permissions; if your role cannot perform an
    action, the popup shows a permission warning instead of silently failing.
  - If the extension cannot confirm an update, check the issue in Redmine, reload the issue details in the popup, and click "Confirm that I checked Redmine". Submit only changes that still need to be applied.
- Supports notification focus controls:
  - **Project rules**: Notify for all projects, or only the included / excluded project set.
  - **Change-type filters**: Control status, assignee, priority, comment or journal activity, and generic updates separately.
  - **Quiet hours**: Suppress desktop interruptions during a chosen time window while keeping unread state and retained history.
  - **Short-window bundling**: Merge bursty updates for the same issue into one retained notification with an accumulated digest.
- Manual refresh supported
- Sync failures show an error or retry status
- The extension separates notification history and sync progress by verified Redmine server, account, and local credentials. [Redmine profile state isolation](docs/PROFILE_STATE_SECURITY.md)

## Multi-Language Support

- Built-in: Traditional Chinese, Simplified Chinese, Japanese, English
- Add new languages via the [Multi-Language Support Guide](docs/LANGUAGE_GUIDE.en.md)
- Options loads the registered locales and translates the menu names into the current language

## Developer Installation & Packaging

1. Download or fork this repository.
2. Use Node.js 26 LTS as specified in `.nvmrc`. If you use nvm, run `nvm install` or `nvm use` from the project root, then run `npm ci --ignore-scripts`.
3. For development, load the extension as unpacked:
   - Go to chrome://extensions/
   - Enable "Developer mode"
   - Click "Load unpacked" and select the project folder
4. After making changes, simply refresh the extension.
5. Run `npm run package` to create `dist/mewmew-notification-extension.zip` and its `.sha256` checksum file, then run `npm run package:validate` to validate the ZIP. See the [Packaging and Release Runbook](docs/PACKAGE_AND_RELEASE.md).

## Testing & CI/CD

- `npm test` runs the Jest unit tests and generates a coverage report
- `npm run test:local`: run the faster local test flow
- `npm run test:ci`: run the CI-aligned test suite
- `npm run test:coverage`: regenerate the coverage report
- `npm run audit:high`: fail on high / critical dependency vulnerabilities
- On pushes to `main` and PRs targeting `main`, GitHub Actions uses the Node.js version in `.nvmrc` for quality checks, dependency audits, and integration tests. After those pass, it validates store assets, builds the ZIP, and smoke-tests it in Chromium
- Pushing a `v*` tag that matches the extension version creates a GitHub Release with the ZIP and checksum after all checks pass
- See the [CI/CD Testing Guide](docs/CI_TESTING_GUIDE.md) for the full workflow details

## How to Contribute

1. Fork the repository and create a new branch.
2. Commit your changes (please include explanations and test cases if possible).
3. Submit a Pull Request describing your changes.
4. Maintainers will review and merge your contribution.

## FAQ

### Q: How do I get my API Key?

A: Log in to Redmine, click "My Account" in the top right, and find the API Key at the bottom of the page.

### Q: Why am I not receiving notifications?

A: Check that your Redmine URL and API Key are correct, and that the extension has host access for the configured Redmine origin. You can click "Test Connection" to verify your settings.
If Chrome needs to grant host access again, open Options and save the Redmine settings.

If notification focus controls are enabled, also check that:

- the issue's project is not excluded, or is included in the allow list
- the matching change type is still enabled
- the current time is outside quiet hours (quiet hours still keep retained history)

### Q: How do I only see issues assigned to me?

A: Enable "Only show issues assigned to me" in the Notifications tab of the settings page.

### Q: How do I include issues I'm watching?

A: Enable "Include issues I'm watching" in the Notifications tab of the settings page.

### Q: Why are some advanced issue actions disabled?

A: The popup follows the permissions returned by your Redmine server. If your role
cannot update status, change assignee, or add notes for an issue, the corresponding
control will stay disabled and show a permission warning.

### Q: How do I add a new language?

A: See the [Multi-Language Support Guide](docs/LANGUAGE_GUIDE.en.md).

### Q: Why does connection timeout?

A: The extension has a 30-second connection timeout protection. If your Redmine server responds slowly, check your network connection or contact your administrator.

### Q: Is my API key secure?

A: Your API key is stored only in local extension storage and is not synced across devices. We implement multiple layers of security:

- Strict input validation and filtering
- XSS and injection attack protection
- Content Security Policy (CSP)
- Separate storage for sensitive credentials and synced preferences

### Q: How does the extension protect against security threats?

A: MewMewNotification implements comprehensive security measures:

- **XSS Protection**: Uses safe DOM operations and escapes all user input
- **Input Validation**: Strictly validates all URLs, API keys, and config parameters
- **API Security**: Whitelists accessible Redmine API endpoints
- **Transport Security**: Strongly recommends HTTPS and clearly warns when a server is configured over HTTP
- **Least Privilege**: Requests host access only for the configured Redmine origin
- **Secure Storage**: Sensitive data is stored in local extension storage only

## License

This project is licensed under the [MIT License](LICENSE).

© 2025 MewMewNotification

[Privacy Policy](PRIVACY.md)
