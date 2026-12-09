# CI/CD 流程說明

## 自動化流程概覽

這個專案使用 GitHub Actions 實現完整的 CI/CD 流程，確保程式碼品質和自動化部署。

## 流程階段

### 測試階段 (Test Job)

**觸發條件**: 所有 push 和 pull request

**執行內容**:

- 使用 `.nvmrc` 指定的 Node.js 26 LTS 執行品質檢查
- 安裝依賴 (`npm ci --ignore-scripts`)
- 程式碼檢查 (ESLint, 如果配置)
- 執行單元測試 (`npm test`)
- 生成測試覆蓋率報告
- 上傳覆蓋率到 Codecov（需設定 `CODECOV_TOKEN`）

### 建構階段 (Build Job)

**觸發條件**: 測試階段成功後

**執行內容**:

- 使用 Node.js 26.x 執行整合測試、Chromium 煙霧測試與擴充功能打包
- 驗證 `manifest.json` 格式
- 封裝成 ZIP 檔案
- 上傳建構產物 (保存 30 天)

### 發布階段 (Release Job)

**觸發條件**: main 分支 push 且前兩階段成功

**執行內容**:

- 創建 GitHub Release
- 自動產生版本標籤
- 上傳可安裝的擴充功能檔案
- 生成發布說明

## 本地開發流程

### 開發前檢查

```bash
# 確保測試通過
npm test

# 檢查程式碼風格 (如果有配置)
npm run lint
```

### 推送前檢查清單

- [ ] 所有測試通過 (`npm test`)
- [ ] 程式碼風格檢查通過
- [ ] `manifest.json` 版本已更新
- [ ] 新功能有對應的測試

## 分支策略

### main 分支

- 保護分支，需要 PR 審查
- 自動觸發完整 CI/CD 流程
- 自動發布新版本

### develop 分支

- 開發分支
- 本地開發和測試用，不觸發 CI/CD
- 需要手動測試後再合併到 main

### feature/* 分支

- 功能開發分支
- 創建 PR 到 main 時執行測試

## 品質保證

### 自動化檢查

- **單元測試**: 確保功能正確性
- **覆蓋率**: 追蹤測試覆蓋範圍
- **格式檢查**: 保持程式碼一致性
- **Manifest 驗證**: 確保擴充功能配置正確

### 手動檢查

- **程式碼審查**: PR 需要至少一位審查者
- **功能測試**: 新功能需要手動測試
- **瀏覽器相容性**: 確保在不同瀏覽器正常運作

## 發布流程

### 自動發布

1. 合併 PR 到 main 分支
2. GitHub Actions 自動執行 CI/CD
3. 創建新的 Release
4. 生成可下載的 ZIP 檔案

### 手動發布 (如需要)

```bash
# 建構專案
npm run build

# 手動封裝
zip -r extension.zip . -x "node_modules/*" ".git/*" "coverage/*"
```

## 故障排除

### 測試失敗

1. 檢查測試輸出日誌
2. 在本地執行相同測試
3. 確認環境變數和依賴

### 建構失敗

1. 檢查 `manifest.json` 格式
2. 確認所有檔案路徑正確
3. 檢查建構指令

### 發布失敗

1. 確認 GitHub token 權限
2. 檢查版本標籤是否衝突
3. 確認檔案上傳路徑

## 監控和指標

### GitHub Actions

- 查看工作流程執行歷史
- 監控成功/失敗率
- 追蹤執行時間趨勢

### 測試覆蓋率

- Codecov 報告
- 覆蓋率趨勢分析
- 找出未測試程式碼

## 進階配置

### 環境變數

如需要額外配置，可在 GitHub Secrets 中設置：

- `CODECOV_TOKEN`: Codecov 上傳權限
- `NPM_TOKEN`: 如需發布到 NPM
- 其他第三方服務 token

### Webhook 整合

可配置 webhook 整合其他服務：

- Slack 通知
- Discord 通知
- 專案管理工具更新
