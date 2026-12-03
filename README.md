# 汽車筆試題庫練習

以「新版汽車筆試題庫（115.5.29）」製作的簡易練習網頁，題目與選項維持原文。

## 功能
- 關鍵字搜尋（可多關鍵字、分類、只看圖示題），結果只剩一題時按 Enter 直接加入清單
- 自選題目清單，打亂順序隨機出題
- 記錄每題錯誤次數，可依錯誤門檻只練常錯的題目
- 紀錄存在瀏覽器 localStorage

## 本機執行
雙擊 `start.bat`，或執行 `python -m http.server 8000` 後開啟 http://localhost:8000

## 重新產生題庫
```
pip install pymupdf
python tools/extract.py
```
