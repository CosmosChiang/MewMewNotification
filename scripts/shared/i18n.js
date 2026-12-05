class I18nManager {
  constructor() {
    this.currentLanguage = 'en';
    this.translations = {};
    this.loadVersion = 0;
  }

  async loadLanguage(languageOverride) {
    const version = ++this.loadVersion;
    let language = languageOverride || 'en';
    try {
      if (!languageOverride) {
        const result = await chrome.storage.sync.get(['language']);
        language = result?.language || 'en';
      }
    } catch (error) {
      console.error('Failed to load language:', error);
    }

    if (typeof language !== 'string' || !/^[a-z]{2,3}(?:_[a-z0-9]+)*$/i.test(language)) {
      language = 'en';
    }

    let translations = {};
    for (const candidate of new Set([language, 'en'])) {
      language = candidate;
      try {
        const file = `_locales/${candidate}/messages.json`;
        const response = await fetch(chrome.runtime?.getURL?.(file) || file);
        if (!response.ok) throw new Error(`Failed to load language file: ${response.status}`);
        translations = await response.json();
        break;
      } catch (error) {
        console.error('Failed to load language:', error);
      }
    }

    if (version === this.loadVersion) {
      this.currentLanguage = language;
      this.translations = translations;
    }
    return this.translations;
  }

  translate(key, substitutions = []) {
    const message = this.translations[key]?.message;
    if (typeof message !== 'string') {
      console.warn(`Translation missing for key: ${key}`);
      return key;
    }

    return message.replace(/\$([1-9]\d*)/g, (placeholder, index) => substitutions?.[index - 1] ?? placeholder);
  }

  getCurrentLanguage() {
    return this.currentLanguage;
  }

  getTranslations() {
    return this.translations;
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = I18nManager;
} else {
  globalThis.I18nManager = I18nManager;
}
