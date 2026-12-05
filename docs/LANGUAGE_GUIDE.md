# 多語言支援指南

本擴充功能內建英文、繁體中文、簡體中文與日文。翻譯檔採用 Chrome 擴充功能的 `messages.json` 格式。

## 新增語言

以新增法語（`fr`）為例。

1. 將 [英文翻譯檔](../_locales/en/messages.json) 複製到 `_locales/fr/messages.json`，翻譯各項 `message`，保留原有鍵名、替換標記和 `placeholders` 定義。語言與地區代碼請沿用 Chrome 的底線格式，例如 `zh_TW`。
2. 在 [選項頁的語言選單](../options.html) 加入 `<option value="fr">Français</option>`，並在 [`OptionsManager.getAvailableLanguages()`](../scripts/options.js) 的清單加入 `{ code: 'fr', name: 'Français' }`。選項頁會在啟動時驗證清單中各語言的翻譯檔能否載入，並據此建立選單。
3. 在既有語系與新語系都加入 `language_fr`，將 `message` 設為該語系使用的法語名稱。選項頁會依目前語言顯示這個名稱。若缺少翻譯，會沿用清單中的名稱。
4. 在 [打包允許清單](../tools/package-allowlist.json) 加入 `_locales/fr/messages.json`，讓產生的 ZIP 包含新語系。
5. 為新語系補上商店文案與圖片說明 [listing-data.js](webstore-screenshots/source/listing-data.js)，並翻譯截圖中的示例資料 [screenshot-scenes.js](webstore-screenshots/source/screenshot-scenes.js)。

## 驗證翻譯

- 執行 `npm run locale:check`，確認所有語系的 JSON 可解析，且鍵名與英文一致。
- 在 Chrome 載入解壓縮的擴充功能，到選項頁選取並儲存新語言，檢查選項頁、通知收件匣與桌面通知。
- 重新產生商店文案與截圖，再執行 `npm run webstore:check`。操作步驟見 [Chrome 線上應用程式商店發布指南](CHROME_WEB_STORE_RELEASE.md)。
- 執行 `npm run package` 與 `npm run package:validate` 驗證打包結果。完整步驟見 [打包與發布指南](PACKAGE_AND_RELEASE.md)。

`manifest.json` 的 `default_locale` 目前為 `en`。找不到已選取的語系檔時，共用語系載入器會嘗試載入英文。
