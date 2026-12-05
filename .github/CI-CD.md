# CI/CD 流程說明

[GitHub Actions 工作流程](workflows/ci.yml)會在推送到 `main`、向
`main` 開啟或更新 Pull Request、推送 `v*` tag，以及手動觸發時執行。

所有使用 Node.js 的階段皆讀取 `.nvmrc`，目前指定 Node.js 26 LTS。

| 階段 | 執行條件 | 產出或檢查 |
| --- | --- | --- |
| `quality` | 每次執行 | 檢查程式碼、語系、workflow、單元測試覆蓋率、依賴與 OpenSpec |
| `integration` | 每次執行 | 執行 Fake Redmine 整合測試 |
| `package` | 品質與整合測試通過 | 驗證版本與商店素材，打包並用 Chromium 測試 ZIP，保留 ZIP 和校驗檔 30 天 |
| `attest` | 打包成功且由 push 或手動觸發 | 為 ZIP 產生建置溯源證明 |
| `release` | 打包與溯源證明成功且本次推送 `v*` tag | 核對版本、校驗碼及建置溯源證明，建立 GitHub Release 並附上 ZIP 和校驗檔 |

設定 `CODECOV_TOKEN` 時，品質檢查會上傳 `coverage/lcov.info`。

- [CI 測試指南](../docs/CI_TESTING_GUIDE.md)
- [封裝與版本發布手冊](../docs/PACKAGE_AND_RELEASE.md)
- [Chrome Web Store 發布手冊](../docs/CHROME_WEB_STORE_RELEASE.md)
