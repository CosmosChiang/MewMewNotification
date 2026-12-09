# MewMewNotification

[![CI/CD Pipeline](https://github.com/CosmosChiang/MewMewNotification/actions/workflows/ci.yml/badge.svg)](https://github.com/CosmosChiang/MewMewNotification/actions/workflows/ci.yml)
[![Test Coverage](https://codecov.io/gh/CosmosChiang/MewMewNotification/branch/main/graph/badge.svg)](https://codecov.io/gh/CosmosChiang/MewMewNotification)

![MewMewNotification Logo](icons/icon128.png)

[English README](README.en.md)

MewMewNotification 是一款支援多語言的 Chrome 擴充功能，會定期檢查 Redmine 議題更新，並提供通知收件匣與專案過濾功能。

## 螢幕截圖範例

![英文 Redmine 設定頁面，顯示伺服器網址、API 金鑰欄位與測試連線按鈕](docs/images/options.png)
![英文通知收件匣，顯示未讀、已讀、全部分頁、搜尋欄位與兩筆未讀範例](docs/images/popup.png)

## 主要功能

- 定期檢查 Redmine 議題更新，檢查間隔可設為 1 至 60 分鐘
- 桌面通知與聲音提示，重要訊息不漏接
- 30秒連線超時保護，避免連線卡住
- API 金鑰僅安全儲存於瀏覽器本機 extension storage，不跨裝置同步
- 一鍵標記所有通知為已讀，並可明確清除通知歷史
- 支援多語系介面（繁體中文、簡體中文、日文、英文，並可自行擴充）
- 直接連結 Redmine 議題頁面，快速追蹤
- 通知收件匣支援未讀、已讀、全部檢視與輕量搜尋
- 議題更新摘要可顯示狀態、優先權、指派人員與主旨變更
- 支援展開「更多操作」面板，可直接快速回覆、變更狀態與指派人員
- 議題篩選可只顯示分配給自己的議題，並可納入關注的議題
- 通知聚焦控制：支援專案納入/排除規則、變更類型篩選、安靜時段與短時間通知合併
- 收件匣與未讀徽章套用顯示數量上限，每個 Redmine 連線設定最多保留 100 筆歷史供搜尋

## 安裝與設定

1. 於 Chrome 線上應用程式商店安裝本擴充功能，或手動載入解壓縮套件。
2. 右鍵點擊瀏覽器右上角 MewMewNotification 圖示，選擇「選項」，或點擊彈出視窗中的設定按鈕。
3. 在設定頁面輸入你的 Redmine 伺服器網址（Redmine URL）及 API 金鑰（API Key）。
   - API 金鑰可於 Redmine 個人帳號設定頁面取得。
   - 建議使用 HTTPS；若使用 HTTP，擴充功能會允許連線，但會顯示紅色的不安全連線警告。
4. 儲存 Redmine 設定，並依 Chrome 提示授予該伺服器的主機存取權限。可點擊「測試連線」確認網址與 API 金鑰。
5. 在「通知」與「語言」分頁調整並分別儲存通知檢查間隔、最大顯示數量、專案規則與語言等偏好。

## 通知管理

- 支援通知收件匣管理：
  - **未讀 / 已讀 / 全部檢視**可分別篩選未讀、已讀或所有保留通知，各檢視皆套用顯示上限。
  - **搜尋**：可依議題 ID、標題、專案或指派人員篩選目前檢視。
  - **更新摘要**：當 Redmine 回傳可比較資料時，更新過的議題卡片會顯示變更欄位。
  - **全部標記為已讀**：僅將所有通知設為已讀，保留通知紀錄，方便日後查閱。
  - **清除歷史**：確認後刪除保留的通知歷史，且無法復原。
- 每張議題卡片都可展開「更多操作」：
  - **快速回覆**：可直接在 popup 內新增 Redmine 留言，並提供輕量 Markdown
    預覽。
  - **變更狀態**：可選擇可用狀態並立即更新，不必先開啟完整議題頁。
  - **變更指派人員**：若有可指派使用者，可直接在 popup 中完成改派。
  - 操作可用性會跟隨 Redmine 權限；若角色沒有權限，介面會明確顯示提示，而不
    是靜默失敗。
  - 如果擴充功能無法確認變更是否成功，請先在 Redmine 核對議題，再於彈窗重新載入議題詳細資料並點擊「確認已檢查 Redmine」。僅提交尚未套用的變更。
- 支援通知聚焦控制：
  - **專案規則**：可選擇所有專案皆通知，或只通知納入/排除後的專案。
  - **變更類型篩選**：可分別控制狀態、指派人員、優先權、留言/日誌活動與一般更新是否要出現。
  - **安靜時段**：在指定時段抑制桌面通知，但保留未讀與通知歷史，稍後可回來集中處理。
  - **短時間通知合併**：同一議題在短時間內連續更新時，會合併成單一保留通知並累積摘要。
- 可手動重新整理通知
- 同步失敗時會顯示錯誤或重試狀態
- 擴充功能以驗證過的 Redmine 伺服器、帳號與本機憑證區隔通知歷史和同步進度。[Redmine 連線資料隔離](docs/PROFILE_STATE_SECURITY.md)

## 多語言支援

- 內建繁體中文、簡體中文、日文、英文
- 可依照[多語言支援指南](docs/LANGUAGE_GUIDE.md)自訂新增語言
- 選項頁會載入已登錄的語系，並依目前語言翻譯選單中的語言名稱

## 開發者安裝與打包流程

1. 下載或 fork 本專案原始碼。
2. 使用 `.nvmrc` 指定的 Node.js 26 LTS。使用 nvm 時可在專案根目錄執行 `nvm install` 或 `nvm use`，再執行 `npm ci --ignore-scripts`。
3. 開發時可直接在 Chrome 擴充功能頁面載入「未封裝」模式：
   - 進入 chrome://extensions/
   - 開啟「開發人員模式」
   - 點擊「載入已解壓縮的擴充功能」，選擇本專案資料夾
4. 修改程式後可直接重新整理擴充功能。
5. 執行 `npm run package` 產生 `dist/mewmew-notification-extension.zip` 與對應的 `.sha256` 校驗檔，再執行 `npm run package:validate` 驗證 ZIP。完整流程見[打包與發布指南](docs/PACKAGE_AND_RELEASE.md)。

## 測試與 CI/CD

- `npm test` 執行 Jest 單元測試並輸出覆蓋率報告
- `npm run test:local`：執行較快的本地測試流程
- `npm run test:ci`：模擬 CI 環境執行測試
- `npm run test:coverage`：重新產生覆蓋率報告
- `npm run audit:high`：檢查 high / critical 依賴漏洞
- GitHub Actions 會在推送至 `main` 或建立以 `main` 為目標的 PR 時，使用 `.nvmrc` 指定的版本執行品質檢查、依賴稽核與整合測試。通過後驗證商店素材並打包，再以 Chromium 測試該 ZIP
- 推送符合擴充功能版本的 `v*` tag 且所有檢查通過後，GitHub Actions 會建立 GitHub Release 並附上 ZIP 與校驗檔
- 更完整的流程說明請參考 [CI/CD 測試流程說明](docs/CI_TESTING_GUIDE.md)

## 如何貢獻程式碼

1. fork 本專案並建立新分支。
2. 提交你的修改（請盡量附上說明與測試案例）。
3. 發送 Pull Request，並描述你的改動內容。
4. 維護者會審查並合併你的貢獻。

## 權限說明

- `storage`：儲存使用者設定；一般偏好可同步，API 金鑰僅保存在本機
- `notifications`：顯示桌面通知
- `alarms`：定期檢查 Redmine 更新，並排程失敗後的重試
- `background`：在 Chrome 啟用背景模式時，關閉所有瀏覽器視窗後仍可檢查 Redmine 更新並顯示通知
- `optional_host_permissions`：設定或測試連線時，只向你要求存取指定的 Redmine 主機

**⚠️ 安全提醒**: 建議優先使用 HTTPS；若使用 HTTP，擴充功能仍可連線，但會顯示紅色警告提示此連線不安全

## 常見問題

### Q: API 金鑰如何取得？

A: 登入 Redmine，點選右上角「我的帳號」，即可在頁面下方找到 API 金鑰。

### Q: 為什麼沒有收到通知？

A: 請確認 Redmine URL 與 API Key 是否正確，且瀏覽器已授予該 Redmine 伺服器的主機存取權限。可點擊「測試連線」確認設定。
若 Chrome 要求重新授予主機存取權限，請在選項頁重新儲存 Redmine 設定。

若你已啟用通知聚焦控制，也請一併確認：

- 該議題所屬專案沒有被排除，或已被納入允許清單
- 對應的變更類型沒有被停用
- 目前時間不在安靜時段內（安靜時段仍會保留通知歷史）

### Q: 如何只看分配給我的議題？

A: 在設定頁的「通知」分頁中啟用「只顯示分配給我的議題」選項。

### Q: 如何包含我關注的議題？

A: 在設定頁的「通知」分頁中啟用「包含我關注的議題」選項。

### Q: 為什麼有些進階議題操作是停用的？

A: popup 會依照 Redmine 伺服器回傳的權限與可用選項決定能否操作。若你的角色無
法變更狀態、改派指派人員，或新增留言，對應控制項會維持停用並顯示權限提示。

### Q: 如何新增語言？

A: 請參考 [多語言支援指南](docs/LANGUAGE_GUIDE.md) 說明。

### Q: 為什麼連線會超時？

A: 擴充功能設有 30 秒連線超時保護，如果你的 Redmine 伺服器響應較慢，請檢查網路連線或聯絡管理員。

### Q: API 金鑰安全嗎？

A: API 金鑰僅儲存在瀏覽器本機的 extension storage，不會同步到其他裝置。我們實施了多層安全防護：

- 嚴格的輸入驗證和過濾
- XSS 和注入攻擊防護
- 內容安全政策 (CSP) 保護
- 敏感資料與一般同步偏好的分離儲存

### Q: 擴充功能如何防護安全威脅？

A: MewMewNotification 實施了全面的安全措施：

- **XSS 防護**：使用安全的 DOM 操作，自動轉義所有用戶輸入
- **輸入驗證**：嚴格驗證所有 URL、API 金鑰和配置參數
- **API 安全**：白名單限制可訪問的 Redmine API 端點
- **傳輸安全**：優先建議使用 HTTPS；若使用 HTTP，擴充功能會明確顯示不安全連線警告
- **最小權限**：僅在設定的 Redmine origin 上請求主機存取權限
- **安全儲存**：敏感資料僅保存在本機 extension storage

## License

本專案採用 [MIT 授權條款](LICENSE)。

© 2025 MewMewNotification

[隱私權政策](PRIVACY.md)
