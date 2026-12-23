# FLOAT RISK 專案開發筆記（PROJECT_NOTES.md）

## 1. 專案定位與目標
- **專案名稱**：FLOAT RISK（水上型太陽能事故與損失模擬器 / Floating Solar Loss Simulator）
- **核心目標**：建立純靜態、零外部依賴的高擬真 3D 水上型太陽能案場模擬平台，透過「結構連接圖 + 電氣拓撲圖」雙圖事件驅動引擎，支援使用者於 3D 場景任一處點擊觸發火災、硬物撞擊與颱風吹飛等事故，直觀呈現物理擴散、水下錨固斷裂、電氣保護跳脫，以及區分實體財損（PD）與營業中斷發電損失（BI）的理賠估算。
- **目前版本與狀態**：`v1.0 Phase 1 + Phase 1.5`，已正式上線（GitHub Pages Actions 自動建置部署 `dist/`）。
- **正式上線網址**：`https://gamnia2002-maker.github.io/float-risk/`
- **GitHub Repo**：`https://github.com/gamnia2002-maker/float-risk`（PR #1：`https://github.com/gamnia2002-maker/float-risk/pull/1`）

## 2. 技術棧與硬性規範
- **前端框架**：Three.js + TypeScript + Vite（`base: './'`，可同時部署於 GitHub Pages 與 Cloudflare Pages）。
- **資源獨立性**：100% 同源純靜態輸出，零外部 CDN、零外部字型、零外部大型 GLB／HDR、零 AI 產圖。所有 PBR 材質與水面 GLSL Shader 皆於瀏覽器端程序化生成（Canvas 256 至 1024 px 上限）。
- **壓縮載入大小**：`dist/` 初始載入總計 **169.88 kB gzip（165.89 KiB）**（HTML 2.62 kB + CSS 3.55 kB + App JS 37.56 kB + Three.js 126.15 kB），遠低於 350 kB 目標與 500 kB 硬上限。
- **語言與文案**：預設臺灣繁體中文（零簡體字、零破折號），支援右上角 `中 / EN` 即時切換。

## 3. 案場工程配置與雙圖拓撲（Phase 1）
### 3.1 實體元件與唯一識別碼（`src/sim/config.ts`、`src/sim/registry.ts`）
- **浮台與模組陣列**：16 座獨立浮台單元（`U01` 至 `U16`，4×4 佈局）× 每單元 24 片低傾角太陽能模組（4 列 × 6 行）＝ **384 片模組**（`MOD-U01-01` 至 `MOD-U16-24`）。
- **電氣拓撲（`src/sim/electricalGraph.ts`）**：
  - 384 片模組 → 32 條 DC 組串（`STR-01` 至 `STR-32`，每串 12 片、每單元 2 串）
  - → 4 座直流匯流箱（`CB-01` 至 `CB-04`，各 8 串 57.6 kWp）
  - → 2 座浮台逆變器平台（`INV-01`、`INV-02`，各 115.2 kWp DC / 100 kW AC）
  - → 跨水浮動電纜橋（`CABLE-BRIDGE-01`）與 2 條 AC 主幹電纜（`AC-TRUNK-01`、`AC-TRUNK-02`）
  - → 岸上 PV Station（`PV-STATION`）：低壓配電盤 `LV-SWG-01`、升壓變壓器 `XFMR-01`、中壓開關盤 `MV-SWG-01`、併網點 `GRID-TIE-01`、SCADA 監控室 `SCADA-01`、避雷針與接地網 `LIGHTNING-01`。
- **結構與繫泊拓撲（`src/sim/structuralGraph.ts`）**：
  - 浮台間機械連接銷、16 座水底混凝土錨塊（`ANCHOR-01` 至 `ANCHOR-16`，水深 -6.5 m）、8 座岸錨（`SHORE-ANC-01` 至 `SHORE-ANC-08`）、24 條繫泊纜繩（`MOOR-01` 至 `MOOR-24`，支援即時張力比與斷裂狀態，可於水下 X 光模式透視）。
  - 週邊設施：氣象站 `WX-01`、16 顆邊界浮標與防撞攔污浮球線（`BUOY-01` 至 `BUOY-16`）、岸上登台走道與救生圈 `GANGWAY-01`。

### 3.2 Phase 1.5 工業級 3D 視覺與材質架構（`src/render/assets/`）
- **`TextureFactory.ts`**：程序化 Canvas PBR 貼圖工廠（256 至 1024 px，色彩貼圖採 `SRGBColorSpace`，粗糙度與法線貼圖採線性空間並快取共用），涵蓋半切單晶矽電池片與匯流線、陽極拉絲鋁材、HDPE 成型浮筒與止滑走道顆粒、防滑花紋鋼板、工業配電盤櫃門縫／百葉／通用高壓警示標誌（無任何真實廠牌名稱）、風化混凝土與塊石護岸，以及升級版水庫日光 PMREM 環境光貼圖。
- **`MaterialLibrary.ts`**：集中管理共用 PBR 材質，太陽能玻璃面採用單一共用 `MeshPhysicalMaterial` clearcoat 反光（嚴禁對 384 片個別開啟高成本折射），完整保留 `aHeat`／`aFracture` 動態受損著色器、裝甲電纜橘色警示條紋、狀態指示燈與浮台水面接觸陰影著色器。
- **`GeometryLibrary.ts`**：以共享 `BufferGeometry` 與 `InstancedMesh` 實作六大物件細節：
  1. 太陽能模組導角鋁框、背面接線盒、鋁合金支架軌道與固定夾具／螺栓。
  2. 圓潤導角 HDPE 主浮筒與補強肋槽、止滑檢修走道、連接銷與螺栓、繫泊卸扣與張力緩衝件。
  3. 逆變器浮台與直流匯流箱門縫／百葉散熱片／防水電纜接頭／防滑花紋鋼板／防撞柱與狀態指示燈。
  4. DC（紅黑分色）與 AC（深色裝甲＋橘色條紋）電纜配線、跨水電纜橋桁架與伸縮餘裕、岸邊引上保護管。
  5. 岸上 PV Station 升壓變壓器散熱鰭片／儲油桶／三相多傘瓷質套管礙子、配電盤與混凝土基座、格柵電纜溝、金屬圍籬與大門、避雷針接地與氣象站三杯風速計。
  6. 護岸塊石與混凝土伸縮縫、不規則多叢樹冠程序化樹木（全面取代單調圓錐樹）、水庫菲涅耳反射與浮台接觸陰影。
- **動態受損相容**：所有 `InstancedMesh` 元件在火災、硬物撞擊與颱風事故下仍可逐一獨立傾斜、下沉、掀翻、飛散並呈現焦黑熱斑與破裂狀態。

### 3.3 模擬引擎與理賠防呆（`src/sim/engine.ts`、`src/sim/incidents/*`）
- **固定時間步與可重播性**：採用 `dt = 1/30 s` 固定步長與 Mulberry32 固定隨機種子，確保相同種子與觸發座標可完全重播；3D 渲染器與 UI 摘要面板讀取同一份 `getSnapshot()` 狀態。
- **防呆與零重複計損原則**：嚴格區分實體受損（`physicalState`）與電氣跳脫（`electricalState`），拆開實體受損板片數、不可用 DC 容量、不可用 AC 容量、PD 財損與 BI 營業中斷估算，不得重複計損。
- **示範假設參數**：單片模組 600 Wp（全案場 230.4 kWp DC / 200.0 kW AC），重置單價與 BI 費率定義於 `src/sim/config.ts`（以新台幣 TWD 呈現示範估算，僅供風險教育與理賠防阻討論）。

## 4. 建置、測試與效能驗證結果
### 4.1 指令
```bash
npm run build                              # TypeScript 檢查 + Vite 純靜態建置
npx vitest run                             # 17 項單元與防重複計損測試
npx playwright test --workers=1            # 21 項跨裝置 E2E 測試（Desktop 1440 / iPhone 390 / Small 375）
node scripts/capture-phase15-compare.mjs after # 固定 6 鏡位截圖與效能採樣
```

### 4.2 Phase 1 vs Phase 1.5 效能對比（2026-12-23 實測）
| 指標 | Phase 1（升級前） | Phase 1.5（升級後） | 目標 / 硬上限 |
| --- | --- | --- | --- |
| Draw Calls（待機 / 事故峰值） | 15 / 15 | **34 / 34**（桌機峰值 32） | <= 35 / < 45 |
| 可見三角形（待機 / 事故峰值） | 82,548 / 82,548 | **141,670 / 141,670** | <= 145,000 / < 180,000（E2E < 150,000） |
| 初始載入 gzip 大小 | 154.01 KiB（157.66 kB） | **165.89 KiB（169.88 kB）** | < 350 kB / < 500 kB |
| 手機 390 WebKit DPR 上限 | 1.5 | **1.5** | <= 1.5 |
| 手機 390 軟體 WebGL FPS（待機 / 事故峰值） | 16.3 / 7.2 FPS | **14.1 / 14.0 FPS** | 實機 >= 30 FPS |

### 4.3 自動化測試紀錄（Phase 1.5）
- **Vitest**：`17 / 17` 全數通過。
- **Playwright E2E**：`21 / 21` 全數通過（Desktop `1440×900` Chromium、iPhone `390×844` WebKit、Small `375×667` WebKit），**0 console 錯誤、0 page 錯誤、0 外部網路請求**。
- **文案與字元檢查**：掃描 `src/`、`index.html`、`PROJECT_NOTES.md` 共 26 檔，**0 簡體字、0 破折號**。
- **前後對照截圖**：`/workspace/float-risk-shots/before/01..06` 與 `/workspace/float-risk-shots/after/01..06`（6 組固定鏡位全部人工檢視通過）。

## 5. 工具與 Token 用量紀錄
### 5.1 Phase 1
- **Codex CLI（`gpt-6.2-sol`）**：Pass 1（High）`108,836` + Pass 2（Medium）`141,029` ＝ **`249,865` non-cached tokens**；Claude Code **0%**。

### 5.2 Phase 1.5
- **Codex CLI（`gpt-6.2-astra`，`high`）**：1 輪完整升級實作（session `rollout-2026-12-23T10-29-14-01a2a0bb-37f9-7b31-a315-f330399cefeb.jsonl`）：
  - `input_tokens`：`3,762,716`
  - `cached_input_tokens`：`3,641,262`
  - `non_cached_input`：`121,454`
  - `output_tokens`：`36,717`（含 `reasoning_output_tokens` 9,476）
  - **Phase 1.5 `non_cached_total`**：**`158,171` non-cached tokens**（低於 200,000 硬上限；執行至最後收尾檢視步驟時達 ChatGPT Plus 5 小時窗口上限，未再追加 Codex 呼叫，後續由本機實測修正水波條紋並完成全數驗證）。
- **Claude Code**：**0%**（未啟用）。

## 6. Phase 2 待辦規劃
- 透過既有 `IncidentHandler` 註冊介面擴充第 4、5 種事故（例如雷擊突波／水位驟降擱淺）。
- 依蓋瑞與夥計審閱意見微調理賠參數自訂面板與報表匯出功能。
- `main` 已合併並啟用 GitHub Pages 正式站點；Cloudflare Pages 視後續需求另行評估。

## 7. 合併與部署紀錄
- **2026-12-23**：經蓋瑞與夥計正式核准，PR #1（`feature/v1.0-phase1-core` @ `4d8bd894cc27ee298f602a8d617a470f35c05671`）以 merge commit 方式合併至 `main`，合併 commit 為 `2768a1aa47a8f825cb73400a31f2543a71304e91`。
- **部署方式**：新增 `.github/workflows/deploy-pages.yml`（push 至 `main` 或手動 `workflow_dispatch` 時，以 Node 20 執行 `npm ci` 與 `npm run build`，再以 GitHub Actions 部署 `dist/`）。
- **正式網址**：`https://gamnia2002-maker.github.io/float-risk/`
- **目前狀態**：已正式上線（GitHub Pages Actions 自動建置部署 `dist/`）。
- **本次合併與部署用量**：Codex 0 tokens，Claude Code 0%。

## 8. Phase 2 Pass 2（分支 `feature/phase-2-loss-intelligence`）
- 新增電氣診斷覆蓋層（`src/render/diagnosticOverlay.ts`）、五事故選擇器、四維損失分類、RISO 遙測、進階理賠試算與匯出（`src/ui/lossPanel.ts`）。
- E2E 擴充為 14 項 × 3 裝置＝42 項。
- **尚未驗證**：撰寫時 `npm run build` 與 `npx vitest run` 未取得執行核准，Playwright、效能預算、手機版面與 gzip 大小均未實測。
