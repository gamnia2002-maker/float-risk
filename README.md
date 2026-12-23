# FLOAT RISK（水上型太陽能事故與損失模擬器 / Floating Solar Loss Simulator）

互動式 3D 水上型太陽能案場事故與連帶損失模擬平台，協助保險理賠、風險工程與案場維運團隊直觀理解水上光電系統之物理擴散與電氣保護跳脫連鎖機制。

## 技術架構
- Three.js + TypeScript + Vite（純靜態輸出，支援 GitHub Pages 與 Cloudflare Pages）
- 零外部 CDN、零外部字型、零外部大型 GLB、零 AI 產圖
- 雙圖模擬引擎（`StructuralGraph` 結構連接圖 + `ElectricalGraph` 電氣拓撲圖）

## 開發指令
```bash
npm install
npm run dev
npm run build
npx vitest run
npx playwright test --workers=1
```
