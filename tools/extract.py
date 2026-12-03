"""從「汽車筆試題庫.pdf」抽出題目、答案、分類與圖示，輸出 data/questions.json 與 data/img/*.png。

用法：python tools/extract.py
題目與選項文字保持原文，只合併 PDF 換行。
"""
import json
import re
import sys
from pathlib import Path

import fitz  # PyMuPDF

ROOT = Path(__file__).resolve().parent.parent
PDF_PATH = ROOT / "汽車筆試題庫.pdf"
OUT_DIR = ROOT / "data"
IMG_DIR = OUT_DIR / "img"

ID_COLUMN_MAX_X = 100  # 題號欄位右界
IMG_ZOOM = 3
HEADER_PATTERNS = [
    re.compile(p)
    for p in (r"^▎?題號", r"^答$", r"^案$", r"^圖\s*示$", r"^題\s*目$", r"^架構.*合計", r"^新版汽車筆試題庫")
]
ID_RE = re.compile(r"^(\d{1,4})(?:\s*\((\d)\))?\s*(.*)$")
PAGE_MARK_RE = re.compile(r"第 ?\d+ ?頁")
ANSWER_RE = re.compile(r"^\((\d)\)\s*(.*)$")
OPTION_MARK = r"[（(]\s*[{d}]\s*[)）]"
DIGIT_FORMS = {1: "1１", 2: "2２", 3: "3３", 4: "4４"}


def iter_lines(page):
    for block in page.get_text("dict")["blocks"]:
        if block["type"] != 0:
            continue
        for line in block["lines"]:
            text = "".join(s["text"] for s in line["spans"]).strip()
            size = max(s["size"] for s in line["spans"])
            if text:
                yield text, size, line["bbox"]


def is_header(text, size):
    return size < 9 or any(p.search(text) for p in HEADER_PATTERNS)


def join_text(parts):
    """合併換行：中文之間直接相接，英數之間保留空白。"""
    out = ""
    for part in parts:
        if out and re.search(r"[A-Za-z0-9]$", out) and re.match(r"^[A-Za-z]", part):
            out += " "
        out += part
    return re.sub(r"\s+", " ", out).strip()


def split_options(text):
    """依序找 (1)(2)(3)(4) 標記切出題幹與選項；找不到則回傳 None。"""
    positions = []
    start = 0
    for n in range(1, 5):
        m = re.compile(OPTION_MARK.format(d=DIGIT_FORMS[n])).search(text, start)
        if not m:
            break
        positions.append(m)
        start = m.end()
    if len(positions) < 2:
        return None
    stem = text[: positions[0].start()].strip()
    options = []
    for i, m in enumerate(positions):
        end = positions[i + 1].start() if i + 1 < len(positions) else len(text)
        options.append(text[m.end():end].strip())
    return stem, options


def parse(doc):
    questions = []
    current = None
    section = category = ""
    expected = 1
    for pno, page in enumerate(doc):
        for text, size, bbox in iter_lines(page):
            if is_header(text, size):
                continue
            if size >= 17:
                section, category = text, ""
                continue
            if size >= 12.5:
                category = re.sub(r"^分類\s*", "", text)
                continue
            m = ID_RE.match(text)
            if m and bbox[0] < ID_COLUMN_MAX_X and int(m.group(1)) == expected:
                current = {
                    "id": expected, "answer": int(m.group(2)) if m.group(2) else None,
                    "section": section, "category": category, "parts": [],
                    "anchor": (pno, (bbox[1] + bbox[3]) / 2),
                }
                if m.group(3):
                    current["parts"].append(m.group(3))
                questions.append(current)
                expected += 1
                continue
            if current is None:
                continue
            if current["answer"] is None:
                a = ANSWER_RE.match(text)
                if a:
                    current["answer"] = int(a.group(1))
                    if a.group(2):
                        current["parts"].append(a.group(2))
                    continue
            current["parts"].append(text)
    return questions


def owner_of(anchors, y_center):
    """圖示與題號都垂直置中於表格列，取題號中心最近者。"""
    return min(anchors, key=lambda item: abs(item[1] - y_center))[0]


def attach_images(doc, questions):
    IMG_DIR.mkdir(parents=True, exist_ok=True)
    for old in IMG_DIR.glob("*.png"):
        old.unlink()
    by_page = {}
    for q in questions:
        pno, y = q["anchor"]
        by_page.setdefault(pno, []).append((q, y))
    rects = {}
    for pno, page in enumerate(doc):
        if pno not in by_page:
            continue
        for info in page.get_image_info():
            r = fitz.Rect(info["bbox"])
            if r.width < 8 or r.height < 8:
                continue
            q = owner_of(by_page[pno], (r.y0 + r.y1) / 2)
            rects.setdefault((q["id"], pno), []).append(r)
    for (qid, pno), rs in sorted(rects.items()):
        union = fitz.Rect(rs[0])
        for r in rs[1:]:
            union |= r
        pix = doc[pno].get_pixmap(matrix=fitz.Matrix(IMG_ZOOM, IMG_ZOOM), clip=union)
        q = next(x for x in questions if x["id"] == qid)
        name = f"q{qid}_{len(q.setdefault('images', []))}.png"
        pix.save(IMG_DIR / name)
        q["images"].append(f"data/img/{name}")


def finalize(q):
    text = PAGE_MARK_RE.sub("", join_text(q["parts"]))
    split = split_options(text)
    stem, options = split if split else (text, [])
    return {
        "id": q["id"], "answer": q["answer"], "section": q["section"], "category": q["category"],
        "text": text, "stem": stem, "options": options, "images": q.get("images", []),
    }


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    doc = fitz.open(PDF_PATH)
    raw = parse(doc)
    attach_images(doc, raw)
    result = [finalize(q) for q in raw]
    OUT_DIR.mkdir(exist_ok=True)
    (OUT_DIR / "questions.json").write_text(json.dumps(result, ensure_ascii=False, indent=1), encoding="utf-8")
    problems = [q["id"] for q in result if not q["answer"] or len(q["options"]) < 2 or q["answer"] > len(q["options"])]
    print(f"題數：{len(result)}，有圖：{sum(1 for q in result if q['images'])}，需檢查：{problems}")


if __name__ == "__main__":
    main()
