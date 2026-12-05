## GitHub Actions 工作流程

### 自動化流程概述

CI/CD 會在推送到 `main`、向 `main` 開啟或更新 Pull Request、推送 `v*` tag，以及手動觸發時執行。只有推送符合版本的 `v*` tag 且所有檢查通過後，才會建立 GitHub Release。

### 工作流程階段

所有使用 Node.js 的階段皆讀取 `.nvmrc`，目前指定 Node.js 26 LTS。

#### 品質檢查 (`quality` job)

- 執行 `npm ci --ignore-scripts`。
- 執行 lint、語系、workflow、單元測試與覆蓋率、依賴稽核和 OpenSpec 檢查。
- 設有 `CODECOV_TOKEN` 時，上傳 `coverage/lcov.info` 到 Codecov。

#### 整合測試 (`integration` job)

- 與品質檢查並行執行 Fake Redmine 整合測試。

#### 打包 (`package` job)

- 品質與整合測試通過後，取回 Git LFS 圖檔，檢查版本及 Chrome Web Store 文案與圖片。
- 依封裝清單建立擴充功能 ZIP，驗證封裝內容與校驗碼，再針對同一個 ZIP 執行 Chromium smoke test。
- 通過後上傳 ZIP 與 SHA-256 校驗檔，保留 30 天。

#### 建置溯源證明 (`attest` job)

- 由 push 或手動觸發且打包成功時，為 ZIP 產生 GitHub 建置溯源證明。

#### 發布階段 (`release` job)

- 在推送 `v*` tag 且打包與溯源證明成功後執行。
- 下載打包產物。
- 重新核對 tag、`manifest.json`、`package.json` 的版本，並驗證 ZIP 校驗碼與建置溯源證明。
- 使用本次推送的 tag 建立 GitHub Release，附上 ZIP 與 SHA-256 校驗檔。

## 本地測試命令

```bash
# 標準測試流程（含覆蓋率）
npm test

# 較快的本地測試流程
npm run test:local

# CI 對齊測試流程
npm run test:ci

# 重新產生覆蓋率報告
npm run test:coverage

# 執行 Fake Redmine 整合測試
npm run test:integration

# 檢查 high / critical 依賴漏洞
npm run audit:high
```

## 測試配置與覆蓋範圍

### 測試配置文件

- `jest.config.js`：標準測試與覆蓋率設定
- `jest.ci.config.js`：CI 專用設定
- `jest.lite.config.js`：較快的本地測試設定
- `jest.integration.config.js`：Fake Redmine 整合測試設定
- `test-setup.js`：Chrome API、fetch、alert/confirm 與基本 DOM mock

### 已覆蓋的模組

- `scripts/shared/config-manager.js`
- `scripts/shared/i18n.js`
- `scripts/shared/profile-state-manager.js`
- `scripts/options.js`
- `scripts/popup.js`
- `background.js`

### 測試策略

- 共用模組使用較完整的單元測試與覆蓋率門檻
- UI controller 以實際原始碼的 smoke/unit tests 驗證核心流程
- 所有測試檔統一使用 `.test.js` 命名
- 預設採單執行緒 (`--runInBand`) 降低記憶體壓力

## 覆蓋率門檻

| 範圍 | 分支 | 函式 | 行數 | 陳述式 |
| --- | ---: | ---: | ---: | ---: |
| 全域 | 50% | 55% | 55% | 55% |
| `background.js` | 50% | 60% | 55% | 55% |
| `scripts/options.js` | 35% | 40% | 40% | 40% |
| `scripts/popup.js` | 40% | 50% | 50% | 50% |
| `scripts/shared/config-manager.js` | 90% | 100% | 90% | 90% |

## 依賴安全門檻

- CI 使用 `npm run audit:high` 阻擋高風險與嚴重的依賴漏洞。
- 稽核結果依目前的鎖檔與漏洞資料庫而定。擴充功能的 ZIP 只包含[封裝清單](../tools/package-allowlist.json)列出的檔案。

## 故障排除

### 常見問題

1. 覆蓋率不達標：先檢查 `coverage` 輸出與 `jest.ci.config.js`
2. Chrome API mock 異常：檢查 `test-setup.js` 與個別測試檔的 mock
3. CI 上傳 coverage 失敗：確認 `CODECOV_TOKEN` 與 `coverage/lcov.info`

### 本地調試

```bash
# 驗證 workflow helper
node validate-workflow.js

# 用 CI 設定執行詳細測試輸出
npm run test:ci -- --verbose
```

此文件應與 README、workflow 與實際測試配置同步維護。
