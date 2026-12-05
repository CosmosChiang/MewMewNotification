# Multi-Language Support Guide

The extension includes English, Traditional Chinese, Simplified Chinese, and Japanese. Translations use Chrome's `messages.json` format.

## Add a language

The following steps add French (`fr`).

1. Copy the [English translation file](../_locales/en/messages.json) to `_locales/fr/messages.json`. Translate each `message` and preserve the existing keys, substitution markers, and `placeholders` definitions. Use Chrome's underscore format for language and region codes, such as `zh_TW`.
2. Add `<option value="fr">Français</option>` to the [language menu](../options.html) and `{ code: 'fr', name: 'Français' }` to the list in [`OptionsManager.getAvailableLanguages()`](../scripts/options.js). Options checks that each registered locale's translation file loads, then builds the menu from the available locales.
3. Add `language_fr` in every existing and new locale, using that locale's name for French as the `message`. Options translates the menu name into the current language and uses the registered name when a translation is missing.
4. Add `_locales/fr/messages.json` to the [package allowlist](../tools/package-allowlist.json) so the ZIP includes the new locale.
5. Add the locale's store copy and screenshot captions to [listing-data.js](webstore-screenshots/source/listing-data.js). Translate the example data displayed in the screenshots in [screenshot-scenes.js](webstore-screenshots/source/screenshot-scenes.js).

## Verify translations

- Run `npm run locale:check` to confirm that all locale files parse and have the same keys as English.
- Load the unpacked extension in Chrome. Select and save the new language in Options, then check Options, the notification inbox, and desktop notifications.
- Regenerate the store copy and screenshots, then run `npm run webstore:check`. [Chrome Web Store release runbook](CHROME_WEB_STORE_RELEASE.md)
- Run `npm run package` and `npm run package:validate` to verify the package. [Packaging and Release Runbook](PACKAGE_AND_RELEASE.md)

The `default_locale` in `manifest.json` is `en`. The shared translation loader tries English if it cannot load the selected locale.
