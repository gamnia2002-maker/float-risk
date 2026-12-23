# FLOAT RISK 專案開發筆記（PROJECT_NOTES.md）

## 專案目標
建立 **FLOAT RISK（水上型太陽能事故與損失模擬器 / Floating Solar Loss Simulator）**，以高擬真程序化 3D 場景搭配雙圖事件驅動模擬引擎，模擬水上型太陽能案場在火災、硬物撞擊與颱風吹飛等事故下的物理破壞與電氣連帶損失。

## 目前狀態
- 版本：v1.0 Phase 1 初始化（`main` 初始提交）
- 開發分支：`feature/v1.0-phase1-core`
- GitHub Repo：`https://github.com/gamnia2002-maker/float-risk`

## 重要規範
- 純靜態前端，零外部 CDN、零外部 GLB、零 AI 產圖，初始壓縮載入小於 3 MB。
- 所有介面與文件採臺灣繁體中文（無簡體字、無破折號），並支援中英文即時切換。
- 所有容量與金額參數均標註「示範假設參數」。
