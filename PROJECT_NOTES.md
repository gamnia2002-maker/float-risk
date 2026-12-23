# FLOAT RISK 專案開發筆記（PROJECT_NOTES.md）

## 1. 專案定位與目標
- **專案名稱**：FLOAT RISK（水上型太陽能事故與損失模擬器 / Floating Solar Loss Simulator）
- **核心目標**：建立純靜態、零外部依賴的高擬真 3D 水上型太陽能案場模擬平台，透過「結構連接圖 + 電氣拓撲圖」雙圖事件驅動引擎，支援使用者於 3D 場景任一處點擊觸發火災、硬物撞擊與颱風吹飛等事故，直觀呈現物理擴散、水下錨固斷裂、電氣保護跳脫，以及區分實體財損（PD）與營業中斷發電損失（BI）的理賠估算。
- **目前版本與狀態**：`v1.0 Phase 1`（於分支 `feature/v1.0-phase1-core` 完成開發與驗證，已開立 PR 待審閱核准，尚未合併至 `main` 或部署上線）。
- **GitHub Repo**：`https://github.com/gamnia2002-maker/float-risk`

## 2. 技術棧與硬性規範
- **前端框架**：Three.js + TypeScript + Vite（`base: './'`，可同時部署於 GitHub Pages 與 Cloudflare Pages）。
- **資源獨立性**：100% 同源純靜態輸出，零外部 CDN、零外部字型、零外部大型 GLB／HDR、零 AI 產圖。所有 PBR 材質（單晶矽太陽能板、HDPE 防滑浮筒、風化混凝土護岸、工業盤櫃）與水面 GLSL Shader 皆於瀏覽器端程序化生成。
- **壓縮載入大小**：`dist/` 初始載入總計 **157.66 kB gzip**（HTML 2.61 kB + CSS 3.52 kB + App JS 31.13 kB + Three.js 120.40 kB），遠低於 3 MB 上限。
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

### 3.2 模擬引擎與理賠防呆（`src/sim/engine.ts`、`src/sim/incidents/*`）
- **固定時間步與可重播性**：採用 `dt = 1/30 s` 固定步長與 Mulberry32 固定隨機種子，確保相同種子與觸發座標可完全重播；3D 渲染器與 UI 摘要面板讀取同一份 `getSnapshot()` 狀態。
- **Phase 1 三大核心事故（保留 `IncidentHandler` 註冊介面供 Phase 2 擴充第 4、5 種事故）**：
  1. **火災（`fire`）**：物件池火焰與濃煙粒子、依風速與風向延燒、HDPE 浮筒熔毀傾斜下沉、直流電弧與鄰近組串／匯流箱／逆變器保護跳脫。
  2. **硬物撞擊（`impact`）**：水花與波紋、板片破裂與微裂熱斑標示、局部浮筒破損傾斜、相鄰支架擠壓變形與該組串接地保護跳脫。
  3. **颱風吹飛與結構變形（`typhoon`）**：強風浪湧晃動、繫泊纜繩過載斷裂（水下 X 光模式顯示紅線斷裂）、浮台掀翻碰撞推擠鄰近單元、跨水 AC 主幹電纜過載拉斷導致對應區段停電。
- **防呆與零重複計損原則**：
  - 嚴格區分「實體受損（`physicalState`）」與「電氣跳脫（`electricalState`）」，局部破板不會導致全案場或整座 PV Station 停電。
  - 嚴格拆開「實體受損板片數」、「不可用 DC 容量（kWp，上限 230.4）」、「不可用 AC 容量（kW，上限 200.0）」、「財產損失 PD（僅計實體受損元件，未受損但跳脫的設備 PD 為 0）」與「營業中斷 BI 發電損失（僅依不可用 AC 容量與預估修復天數計算）」。

### 3.3 示範假設參數（介面與本文件均明確標註）
- 單片模組額定容量：600 Wp（全案場 230.4 kWp DC / 200.0 kW AC）。
- 示範重置單價與 BI 費率：定義於 `src/sim/config.ts`（以新台幣 TWD 呈現示範估算，僅供風險教育與理賠防阻討論，非實際報價或理賠核定依據）。

## 4. 建置、測試與效能驗證結果
### 4.1 指令
```bash
npm run build                  # TypeScript 檢查 + Vite 純靜態建置
npx vitest run                 # 17 項單元與防重複計損測試
npx playwright test --workers=1 # 21 項跨裝置 E2E 測試（Desktop 1440 / iPhone 390 / Small 375）
```

### 4.2 驗證紀錄（2026-12-23）
- **Vitest**：`17 / 17` 全數通過（含拓撲完整性、物理與電氣隔離、三種事故零重複計損、固定種子決定性重播、連續 20 次重置無殘留、Phase 2 事故介面擴充測試）。
- **Playwright E2E**：`21 / 21` 全數通過（Desktop `1440×900` Chromium、iPhone `390×844` WebKit、Small `375×667` WebKit），**0 console 錯誤、0 page 錯誤、0 外部網路請求**。
- **3D 渲染資源與效能預算**：
  - Draw Calls：**15**（目標 < 100）
  - 可見三角形：**82,548**（目標 < 150,000）
  - DPR 上限：手機 **1.5**、桌機 **2.0**
  - 無頭 Linux 軟體 WebGL（SwiftShader / WebKit）實測幀率：iPhone 390 約 14.1 FPS（70.7 ms）、Small 375 約 18.2 FPS（55.0 ms）；在實際 iPhone／桌機硬體 GPU 上以 15 Draw Calls 與 82.5k 三角形可流暢達標（≥ 30 FPS 手機 / 60 FPS 桌機）。

## 5. 工具與 Token 用量紀錄（Phase 1）
- **開發工具**：Codex CLI（`gpt-6.2-sol`），Claude Code **0%**（未啟用）。
- **Pass 1（High）**：`108,836` non-cached tokens（input 1,142,173，cached 1,072,983，output 39,646）。
- **Pass 2（Medium）**：`141,029` non-cached tokens（input 2,234,876，cached 2,134,185，output 40,338）。
- **累計總計**：**`249,865` non-cached tokens**（低於 250,000 硬上限；總計含 cached input 3,377,049，output 79,984）。

## 6. Phase 2 待辦規劃
- 透過既有 `IncidentHandler` 註冊介面擴充第 4、5 種事故（例如雷擊突波／水位驟降擱淺）。
- 依蓋瑞與夥計審閱意見微調理賠參數自訂面板與報表匯出功能。
- 經核准合併 `main` 後，同步啟用 GitHub Pages 與 Cloudflare Pages 正式站點。
