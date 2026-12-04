# MewMewNotification 模組 Code Review 報告

審查日期為 2026 年 12 月 4 日，基準為 `eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c`（v1.5.2）。當時工作樹乾淨。六個子代理各自審查一個模組，主審核對跨模組發現、合併重複項目並執行驗證。

優先處理跨 Redmine 設定的資料隔離、同步中斷後漏通知、分頁漏抓議題，以及 CI 依賴稽核失敗。前三項影響使用者資料，第四項會讓現行發布流程停在 `quality`。

## 模組劃分與分工

| 子代理 | 模組 | 審查範圍 |
| --- | --- | --- |
| `sync` | 同步與排程 | MV3 Service Worker、Alarm、增量分頁、水位、對帳與重試 |
| `delivery` | 通知與歷史 | 過濾、合併、保留、已讀、徽章、桌面通知與按鈕 |
| `settings` | 設定與 Profile | Options、設定驗證、主機權限、帳號隔離與舊資料遷移 |
| `popup` | 收件匣 UI | Popup、搜尋、進階操作、狀態、鍵盤操作與多語系 |
| `api` | Redmine API | 傳輸、佇列、快取、錯誤、議題權限資料與寫入結果 |
| `release` | 測試與發布 | Jest、Chromium smoke、GitHub Actions、ZIP 與 Chrome Web Store 素材 |

P1 為高優先，涵蓋資料隔離、漏資料與發布阻斷。P2 為會影響使用者操作或增加日常維運負擔的缺陷。P3 為影響較侷限的缺陷。各項標註區分了動態重現與靜態確認。

## P1｜高優先缺陷

1. **設定 × 同步 × API｜切換 Redmine 時，舊伺服器的資料可能寫入新 Profile。** 同步先用當時的 API client 查詢身分，回應後再從可變動的全域設定取 URL 與憑證來建立 Profile。模擬暫停 A 的身分查詢、切換到 B、再讓 A 回應後，A 的議題標題被存入 B 的通知歷史，連結也指向 B。另由程式碼確認，只變更 URL 時舊 Profile 可留在記憶體，導致 Popup 繼續顯示舊收件匣，而議題操作可能以新版設定建立 client。建議讓授權、API 呼叫與資料提交共用同一份不可變 Profile 和設定版本，切換時立即使舊版工作失效。[身分建立](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/background.js#L1273) · [議題寫入](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/background.js#L1977) · [快取讀取](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/background.js#L2659) · [設定切換](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/background.js#L2735) · [設定分兩處儲存](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/scripts/options.js#L1180)
2. **同步｜通知歷史寫入失敗後，重跑可能永久漏掉該筆通知。** 同步先存議題快照，再寫通知歷史。模擬歷史寫入失敗一次並重啟 worker 後，下一輪因時間戳已被快照更新而跳過通知，最後提交水位，歷史仍是零筆。建議讓歷史、快照、已讀狀態與水位共同提交，或以持久化待提交記錄支援可重播的同步。[更新判斷](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/background.js#L2197) · [寫入順序](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/background.js#L2255) · [水位提交](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/background.js#L2292)
3. **同步｜增量分頁遇到資料變動時，可能漏掉從未追蹤的議題。** 模擬 Redmine 在兩次請求間更新第一頁上的議題，該議題移到排序末端，固定 offset 因此跳過另一筆。若被跳過議題的時間早於同步結束水位扣除兩分鐘，下一輪便不再搜尋該筆，既有 ID 對帳也無法補回。建議以伺服器時間界定有上限的掃描範圍，採用 API 支援的穩定分頁或可驗證的重掃策略，並依完成的範圍推進水位。[分頁](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/background.js#L479) · [用戶端水位](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/background.js#L2091) · [水位寫入](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/background.js#L2275)
4. **發布｜依賴稽核失敗，會阻擋現行發布流程。** 本次 `npm run audit:high` 回報 2 項 critical、5 項 high、14 項 moderate 並以非零狀態結束。`quality` 會執行這項稽核，`integration` 與 `package` 依賴它。本地 `--omit=dev` 稽核為 0，影響範圍是開發和建置依賴。建議分批更新受影響的直接依賴、傳遞依賴及版本覆寫，每批重跑稽核、測試與打包。[開發依賴](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/package.json#L10) · [CI 稽核](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/.github/workflows/ci.yml#L38) · [打包依賴](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/.github/workflows/ci.yml#L64)

## P2｜功能與可靠性

| 模組與問題 | 證據、影響與建議 |
| --- | --- |
| API × Popup｜留言可能重複送出 | 本機模擬確認寫入已成功、後續讀取失敗時，整筆會回報失敗。Popup 也忽略 `outcomeUnknown` 與 `requiresRefetch`，在 Chromium 模擬中仍保留草稿並允許再次送出。建議區分寫入成功、寫入結果不明及寫入後重新整理失敗。已確認送出的留言應清除草稿，結果不明時應先用伺服器資料確認再開放重送。[背景回傳](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/background.js#L1977) · [表單處理](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/scripts/popup.js#L1131) |
| 通知｜Worker 冷啟動時桌面通知操作失效 | 模擬確認第一下點擊在設定尚未載入時無法還原 Profile，設定載入後同一筆通知可開啟。桌面點擊與按鈕處理應先等待設定，測試應從未預載設定的 worker 起跑。[通知對應](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/background.js#L2451) · [現有重啟測試](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/scripts/background.test.js#L1395) |
| 通知｜通知更新後仍顯示已讀 | 模擬確認標記已讀後，記憶體已讀清單仍未更新。符合條件的合併更新發出桌面通知，收件匣與徽章仍維持已讀。應以當前 Profile 的持久化已讀狀態計算，並明確將符合條件的更新轉為未讀。[更新處理](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/background.js#L2222) · [標記已讀](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/background.js#L2553) |
| 通知｜同時標記兩筆已讀會遺失其中一筆 | 模擬確認兩個操作都成功，最後只保留一個已讀結果。同步、標記已讀、全標已讀及清除歷史應共用每個 Profile 的寫入序列，避免讀取後整份覆寫。[整份讀寫](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/background.js#L2561) |
| 通知｜最大顯示數量設定無效，徽章超過收件匣數量 | 模擬設定為 10 並同步 101 筆時，歷史保留 100 筆，徽章顯示 101。讓使用者設定控制顯示上限，以已保留的資料計算徽章，並保留同步的完整掃描。[設定欄位](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/options.html#L80) · [歷史保留](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/background.js#L1134) · [徽章計算](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/background.js#L2266) |
| 設定｜離線儲存通知偏好會清空專案規則 | 靜態確認專案請求失敗會清空選項，儲存只採用已呈現的 checkbox，空的納入清單會被正規化成全部專案。應保留暫時取不到的 ID，並驗證離線修改無關偏好時原規則仍在。[列表失敗](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/scripts/options.js#L539) · [儲存取值](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/scripts/options.js#L552) · [規則正規化](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/scripts/shared/config-manager.js#L121) |
| 設定｜表單載入期間按儲存會套用預設值 | 靜態確認頁面先綁定儲存事件，直到遠端專案列表請求完成才填入已儲存的設定。等待期間按下儲存，可能以 HTML 初值覆蓋檢查間隔和通知選項。建議先填入現有偏好、再啟用表單，專案列表獨立載入。[初始化](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/scripts/options.js#L11) · [通知設定儲存](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/scripts/options.js#L1261) |
| 設定｜舊通知和水位可能遷移到錯誤的 Profile | 靜態確認遷移僅驗證資料形狀，並把舊通知標成首個通過驗證的 Profile，即使通知 URL 屬於另一個伺服器。未驗證帳號前讀取通知也可能回退到全域歷史。無法證明來源的資料應保留隔離，新 Profile 以初始水位同步。遷移中斷時，清理舊資料也須能續跑。[遷移寫入與完成標記](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/scripts/shared/profile-state-manager.js#L177) · [全域歷史讀取](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/background.js#L1142) · [隔離規格](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/openspec/changes/archive/2026-07-11-isolate-redmine-profile-state/specs/redmine-profile-state-isolation/spec.md#L36) |
| Popup｜冷開失敗時轉圈，重試按鈕不可見 | Chromium 模擬確認沒有快取且 runtime 請求失敗時，載入指示持續顯示，錯誤與重試隱藏。所有終結狀態應關閉載入，保留離線快取並提供可用的重試入口。[載入流程](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/scripts/popup.js#L366) · [錯誤畫面](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/scripts/popup.js#L492) |
| Popup｜展開操作時鍵盤焦點遺失 | Chromium 模擬確認從已聚焦的「更多操作」開啟時，整份通知 DOM 被替換，焦點回到 `body`。建議只更新受影響的卡片或恢復原控制項焦點，保留輸入游標，並補鍵盤互動測試。[整份重建](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/scripts/popup.js#L533) · [展開流程](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/scripts/popup.js#L746) |
| API｜可用狀態為空時顯示全站狀態 | 本機模擬確認 Redmine 明確回傳 `allowed_statuses: []` 時仍回退至全站狀態，使用者可能選到無權執行的轉換。保留空清單的權限語意，另處理舊版 Redmine 缺少欄位的情況。[狀態與權限](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/background.js#L672) |
| 同步｜其他觸發來源可以提前繞過重試等待 | 靜態確認儲存了 `nextAttemptAt`，但同步只使用重試次數，而且在讀取紀錄前已查詢目前使用者。應在發送同 Profile 請求前檢查等待期限，並統一處理以秒數或 HTTP 日期表示的 `Retry-After`。[標頭解析](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/background.js#L161) · [重試排程](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/background.js#L2033) · [同步入口](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/background.js#L2066) |
| 同步｜閒置輪詢會反覆對帳未變更的議題 | 靜態確認只要追蹤議題未出現在增量結果，就會列入對帳。每輪最多 20 次單筆查詢，請求間至少間隔一秒。應以明確的對帳週期及可繼續的掃描進度處理成員異動，避免把增量缺席直接解讀成議題消失。[對帳篩選](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/background.js#L2125) · [單筆查詢預算](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/background.js#L504) · [請求節流](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/background.js#L112) |
| 發布｜商店素材檢查失敗且未納入現有 CI | 實跑確認 manifest 是 `1.5.2`，商店文案資料仍是 `1.5.0`。初次 checkout 的 22 個圖片路徑都是 Git LFS 指標，驗證器將它們當 PNG 讀取。取回實際圖檔後，所有尺寸通過，版本差異仍讓驗證失敗。建議在商店發布流程加入 LFS 取檔與素材驗證，先檢查 PNG 格式並明確說明缺少 LFS 檔案的情況。[商店資料](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/docs/webstore-screenshots/source/listing-data.js#L6) · [素材驗證](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/tools/validate-webstore-assets.js#L30) · [現有 CI](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/.github/workflows/ci.yml#L34) |
| 發布｜打包允許清單將目錄中的額外檔案視為正常 | 靜態確認 `_locales`、`icons` 與 `styles` 的現存檔案會被納入 ZIP，驗證使用同一份掃描結果。這些目錄若留有暫存檔，也可能被發佈。建議固定素材路徑，語系檔依可驗證的規則納入。[打包檔案範圍](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/tools/package-extension.js#L25) |

## P3｜影響範圍較小的缺陷

- **API｜大型專案指派選項和專案列表可能被截斷。** 成員只取前 100 筆。專案列表在伺服器回傳低於要求的頁面大小時也會提早結束，已用本機 mock 驗證。建議共用分頁邏輯，依伺服器回傳的頁面大小、進度與總數續抓。[成員查詢](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/background.js#L629) · [專案查詢](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/background.js#L647)
- **API｜連線測試接受缺少使用者 ID 的回應。** 本機 mock 回傳空的 `user` 物件，仍測得連線成功，後續啟用 Profile 才失敗。建議在取得身分時統一驗證使用者 ID。[取得使用者](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/background.js#L269) · [測試連線](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/background.js#L761)
- **API × 通知｜自己剛送出的議題更新可能在下一輪重複通知。** 操作成功後更新了歷史，但下輪同步仍比較舊的議題快照。結合同步的提交機制記錄已確認的操作，同時保留辨識其他人更新的能力。[操作更新](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/background.js#L1885) · [同步比對](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/background.js#L2194)
- **設定｜含查詢字串或片段的 Redmine URL 可存，但 API 路徑錯誤。** 已用本機 URL 解析驗證路徑會接到 fragment。儲存前應拒絕不合適的 URL 元素，並保留對合法 Redmine 子路徑的支援。[URL 驗證](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/scripts/shared/config-manager.js#L381) · [API URL 組合](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/background.js#L141)
- **通知｜Popup 還開著時，Worker 重啟可讓全標已讀或清除歷史失敗。** 靜態確認 `requireProfile` 在非同步還原前就取預設 Profile ID，驗證時仍收到空值。建議讓 Popup 傳入目前顯示的 Profile，並在寫入前完成驗證。[Profile 驗證](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/background.js#L1300) · [全標已讀](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/background.js#L2583) · [清除歷史](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/background.js#L2614)
- **Popup｜全標已讀後按鈕仍可見，搜尋的無障礙名稱固定為英文，收合卡片仍有面板間距。** Chromium 已確認這三項狀態。建議更新空清單的按鈕顯示，翻譯搜尋欄位時一併更新 `aria-label`，並讓進階操作面板只在展開時套用 grid。[空狀態與按鈕](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/scripts/popup.js#L514) · [搜尋欄位](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/popup.html#L31) · [面板樣式](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/styles/popup.css#L431)
- **發布｜打包雜湊依執行環境時區改變。** 相同工作樹在 UTC、Asia/Taipei 與 America/Los_Angeles 打包得到三個 SHA-256。ZIP 函式庫使用本地日期欄位編碼，打包程式傳入固定 UTC 時刻。建議固定 ZIP 的日期欄位並驗證跨時區雜湊相同。[ZIP 時間戳](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/tools/package-extension.js#L83) · [可重現打包規格](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/docs/RELEASE_SECURITY.md#L11)
- **發布｜Release tag 檢查晚於上傳與簽證。** `release` job 會拒絕錯誤標籤，但 `package` job 在驗證標籤前已上傳與簽證 ZIP。建議在建立產物之前驗證 tag。[打包流程](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/.github/workflows/ci.yml#L78) · [發布前檢查](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/.github/workflows/ci.yml#L110)
- **發布｜CI 政策驗證漏查部分步驟。** 正規表示式略過 `- uses:` 格式，必要命令也可能由註解或其他 job 滿足。現有 action 已固定 SHA。建議用 YAML 解析後的 job 和 step 驗證。[政策驗證](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/validate-workflow.js#L19) · [現有步驟](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/.github/workflows/ci.yml#L53)

## 最佳化機會

- **減少同步中的儲存讀取和重複搜尋。** 一輪同步先讀取一次 `seenIds` 並轉成 `Set`，議題事件也可建一次索引，供對帳去重及通知合併使用。先以大量議題的測試比較儲存呼叫次數和同步耗時。[對帳去重](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/background.js#L2145) · [逐則讀取](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/background.js#L2189) · [合併查找](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/background.js#L1680)
- **簡化背景模組的邊界。** 目前 `background.js` 同時管理 API、排程、狀態提交與桌面投遞。先把 Profile 版本與資料提交的介面固定，再分出 API client、同步流程、通知儲存及桌面事件處理。進行拆分前應比對舊 `getIssues` 與現行分頁實作的行為，保留仍有使用者依賴的語意。[API 類別](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/background.js#L25) · [舊列表方法](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/background.js#L290) · [通知管理](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/background.js#L893)
- **統一多語系管理。** 共用 `I18nManager` 已被 HTML 載入，但 Popup、Options、背景程式各自處理翻譯。可先共用語系載入、回退與替換值邏輯，保留頁面和 worker 各自的呈現方式。[共用實作](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/scripts/shared/i18n.js) · [Popup 引用](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/popup.html#L58) · [背景載入](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/background.js#L932)
- **簡化設定表單和 API 錯誤處理。** 移除沒有 UI 入口的全設定儲存流程，重用既有欄位驗證。以 HTTP 狀態碼、重試期限等結構化資料統一背景判斷，減少依賴錯誤字串的分支。[全設定儲存](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/scripts/options.js#L1324) · [API 錯誤轉換](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/background.js#L192) · [議題操作錯誤](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/background.js#L1931)
- **讓發布使用同一個通過 smoke 的 ZIP。** CI 現在分別在 `integration` 與 `package` 建立 ZIP。可重用已驗證的檔案，並將 smoke 從檢查靜態元素擴充為測試載入後互動及頁面錯誤。[Chromium smoke](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/tools/chromium-smoke.js#L26) · [CI 兩次打包](https://github.com/CosmosChiang/MewMewNotification/blob/eba9ff9e20677f97dde3c4a651ea0dc9a8f27d6c/.github/workflows/ci.yml#L59)

## 驗證結果

| 驗證 | 結果 |
| --- | --- |
| `npm run quality` 與 `npm run test:ci -- --silent` | 兩者通過。各 9 個 Jest suites、167 項測試。整體行覆蓋率 57.98%，分支覆蓋率 53.92%。 |
| `npm run test:integration` | 3 項通過，使用本機假 Redmine。測試仍輸出初始化 mock 的 `chrome` 與語系路徑錯誤。 |
| `npm run package`、`npm run package:validate`、`npm run test:smoke` | 通過。以新打包的 20 項內容啟動 Playwright Chromium，成功載入 Options 和 Popup。 |
| 版號、workflow、OpenSpec | `version:check`、`workflow:check` 和 `openspec:check` 均通過。 |
| `npm run webstore:check` | 失敗。使用取回的實際 LFS 圖檔重驗後，只剩商店資料版本差異。 |
| 稽核 | 含開發依賴的 `npm run audit:high` 失敗。`npm audit --omit=dev --audit-level=high` 為 0。 |

動態驗證涵蓋本機 Node VM、模擬 Chrome 儲存介面、假 Redmine 與 Chromium。正式 Redmine、實際桌面系統通知及 GitHub Actions 遠端執行未納入本次驗證。

## 建議修正順序

1. 先固定 Profile 與設定版本對應，加入同步中途切換、舊通知開啟及舊卡片操作的回歸測試。同時處理依賴稽核，恢復正常發布檢查。
2. 將同步提交與通知狀態更新納入同一個每 Profile 的一致性機制，接著修正分頁和水位。驗收涵蓋寫入中斷後重跑、翻頁途中議題更新，以及同時標記兩則通知已讀。
3. 修正留言提交結果、重試期限及離線介面。接著處理桌面冷啟動、鍵盤焦點與商店發布驗證。

## 修正及最終驗證（2026 年 12 月 5 日）

六個模組的修正已整合到 `main` 的 `3d95f0446dc05692efe938dada53918321d1dc4b`（v1.5.4）。上方的程式碼連結指向原始審查版本。上游已更新開發依賴並調整 Chrome Web Store 權限，本次保留上游 manifest 與鎖檔，以相同依賴重跑稽核和驗證。

| 模組 | 修正 |
| --- | --- |
| 同步與排程 | 以議題 ID 接續分頁，使用掃描起始伺服器時間作為水位，並將歷史、快照、水位及相關狀態一次批次寫入。退避期限適用於所有同步觸發，對帳只為完整掃描中未出現的既有議題新增查詢。 |
| 通知與歷史 | 以 Profile 為單位序列化通知狀態修改。桌面操作會先還原已驗證的 Profile。徽章與收件匣套用顯示上限，歷史保留 100 筆供搜尋。 |
| 設定與 Profile | 本機 API 金鑰綁定 Redmine 範圍，操作持有同一份設定快照。無法歸屬的舊資料留在隔離區，舊水位不隨遷移。已修正表單初始化、離線專案規則與 URL 驗證。 |
| Popup | 無快取且載入失敗時提供重試。保留鍵盤焦點與輸入游標，修正收合卡片、空狀態和搜尋無障礙名稱。共用語系載入、回退及替換邏輯。 |
| Redmine API | 分開呈現寫入確認與後續重新整理。結果不明時保留待確認標記，使用者須先核對 Redmine 再重送。修正可用狀態、成員與專案分頁、使用者 ID 驗證，以及已確認自身操作的同步快照。 |
| 測試與發布 | 使用明列的打包項目、固定 ZIP 時間戳及結構化 workflow 檢查。CI 於打包前核對 tag，並對發布用的同一個 ZIP 執行 smoke。Web Store 文案與素材驗證已對齊 v1.5.4。 |

- Node.js 22 與 24 各有 197 項 Jest 測試通過。本機假 Redmine 的 6 項整合測試通過，涵蓋分頁中資料變動、設定切換與儲存失敗後重跑。
- Chromium 通過打包後的 Options、Popup 與背景訊息 smoke。額外用模擬背景回覆驗證無快取失敗、重試、鍵盤焦點、繁中搜尋名稱及禁止直接重送結果不明的回覆。
- ESLint、語系、OpenSpec、workflow、版號、商店素材與打包驗證均通過。依賴稽核為 0 項漏洞。UTC、Asia/Taipei 與 America/Los_Angeles 產出的 ZIP 位元組一致，錯誤 tag 檢查如預期拒絕。

本次實機驗證使用本機假 Redmine 與 Chromium，未對正式 Redmine 或作業系統桌面通知執行測試。將 `background.js` 拆成獨立檔案的架構重構另有評估空間，本次先完成 Profile 介面與狀態寫入邊界。
