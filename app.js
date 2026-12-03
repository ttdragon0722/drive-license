"use strict";

const STORAGE_KEYS = { list: "dl.list", stats: "dl.stats" };
const PAGE_SIZE = 100;
const OPTION_LABELS = ["(1)", "(2)", "(3)", "(4)"];

// ---------- 狀態（每次更新都產生新物件） ----------
let questions = [];
let byId = new Map();
let state = {
  list: loadJSON(STORAGE_KEYS.list, []),      // 題號陣列
  stats: loadJSON(STORAGE_KEYS.stats, {}),    // { [id]: { wrong, total } }
  searchLimit: PAGE_SIZE,
  quiz: null,
};

function loadJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch (err) {
    console.error(`讀取 ${key} 失敗`, err);
    return fallback;
  }
}

function saveJSON(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (err) {
    console.error(`儲存 ${key} 失敗`, err);
    alert("瀏覽器儲存空間寫入失敗，紀錄可能不會保留。");
  }
}

function setState(patch) {
  state = { ...state, ...patch };
  if ("list" in patch) saveJSON(STORAGE_KEYS.list, state.list);
  if ("stats" in patch) saveJSON(STORAGE_KEYS.stats, state.stats);
  renderBadge();
}

// ---------- 工具 ----------
const $ = (sel) => document.querySelector(sel);

function escapeHTML(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function highlight(text, keywords) {
  const safe = escapeHTML(text);
  if (!keywords.length) return safe;
  const re = new RegExp(`(${keywords.map((k) => escapeRegExp(escapeHTML(k))).join("|")})`, "g");
  return safe.replace(re, "<mark>$1</mark>");
}

function shuffle(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function getKeywords() {
  return $("#search-input").value.trim().split(/\s+/).filter(Boolean);
}

function wrongOf(id) {
  return state.stats[id]?.wrong ?? 0;
}

// ---------- 題目卡片 ----------
function questionItemHTML(q, { keywords = [], actions = "" } = {}) {
  const inList = state.list.includes(q.id);
  const imgs = q.images.map((src) => `<img src="${escapeHTML(src)}" alt="題目圖示" loading="lazy">`).join("");
  const stat = state.stats[q.id];
  const statText = stat ? `｜作答 ${stat.total} 次，<span class="wrong-tag">錯 ${stat.wrong} 次</span>` : "";
  return `
    <li class="qitem ${inList ? "in-list" : ""}" data-id="${q.id}">
      <div class="qid">#${q.id}</div>
      <div class="qtext">
        ${imgs}${highlight(q.text, keywords)}
        <div class="qmeta">答案 <span class="qans">(${q.answer})</span>｜${escapeHTML(q.category)}${statText}</div>
      </div>
      <div class="qactions">${actions}</div>
    </li>`;
}

function toggleButtonHTML(id) {
  return state.list.includes(id)
    ? `<button data-action="remove" data-id="${id}">移出清單</button>`
    : `<button data-action="add" data-id="${id}" class="primary">加入清單</button>`;
}

// ---------- 搜尋 ----------
function searchResults() {
  const keywords = getKeywords();
  const category = $("#category-select").value;
  const imageOnly = $("#image-only").checked;
  return questions.filter((q) => {
    if (category && q.category !== category) return false;
    if (imageOnly && !q.images.length) return false;
    const haystack = `${q.id} ${q.text}`;
    return keywords.every((k) => haystack.includes(k));
  });
}

let searchMessage = "";
let searchMessageTimer = null;

function flashSearchMessage(msg) {
  searchMessage = msg;
  clearTimeout(searchMessageTimer);
  searchMessageTimer = setTimeout(() => { searchMessage = ""; if (currentView === "search") renderSearch(); }, 2500);
  renderSearch();
}

function renderSearch() {
  const keywords = getKeywords();
  const results = searchResults();
  const shown = results.slice(0, state.searchLimit);
  const enterHint = results.length === 1 && keywords.length ? "　→ 按 Enter 直接加入清單" : "";
  const prefix = searchMessage ? `✔ ${searchMessage}　` : "";
  $("#search-summary").textContent = `${prefix}共 ${results.length} 題符合，清單已有 ${results.filter((q) => state.list.includes(q.id)).length} 題${enterHint}`;
  $("#add-all-btn").disabled = results.length === 0;
  const more = results.length > shown.length
    ? `<li class="more"><button data-action="more">顯示更多（還有 ${results.length - shown.length} 題）</button></li>`
    : "";
  $("#search-results").innerHTML = shown.length
    ? shown.map((q) => questionItemHTML(q, { keywords, actions: toggleButtonHTML(q.id) })).join("") + more
    : `<li class="empty">沒有符合的題目</li>`;
}

// ---------- 清單 ----------
function addToList(ids) {
  const set = new Set(state.list);
  const added = ids.filter((id) => !set.has(id));
  setState({ list: [...state.list, ...added] });
  return added.length;
}

function removeFromList(id) {
  setState({ list: state.list.filter((x) => x !== id) });
}

function renderList() {
  const items = state.list.map((id) => byId.get(id)).filter(Boolean);
  $("#list-summary").textContent = `清單共 ${items.length} 題`;
  $("#start-quiz-btn").disabled = items.length === 0;
  $("#clear-list-btn").disabled = items.length === 0;
  $("#list-items").innerHTML = items.length
    ? items.map((q) => questionItemHTML(q, { actions: `<button data-action="remove" data-id="${q.id}">移出</button>` })).join("")
    : `<li class="empty">清單是空的，先到「搜尋題目」加入題目吧</li>`;
}

// ---------- 匯出 / 匯入 ----------
const EXPORT_VERSION = 1;

function exportData() {
  const payload = { app: "drive-license", version: EXPORT_VERSION, exportedAt: new Date().toISOString(), list: state.list, stats: state.stats };
  const blob = new Blob([JSON.stringify(payload, null, 1)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `drive-license-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/** 只保留題庫中存在的題號 */
function validIds(values) {
  return [...new Set(values.map(Number).filter((id) => Number.isInteger(id) && byId.has(id)))];
}

function validStats(raw) {
  if (!raw || typeof raw !== "object") return {};
  return Object.fromEntries(
    Object.entries(raw)
      .filter(([id, s]) => byId.has(Number(id)) && s && Number.isInteger(s.wrong) && Number.isInteger(s.total) && s.wrong >= 0 && s.total >= s.wrong)
      .map(([id, s]) => [id, { wrong: s.wrong, total: s.total }]),
  );
}

/** 錯題紀錄合併：同一題取作答次數較多的那份 */
function mergeStats(current, incoming) {
  const merged = { ...current };
  for (const [id, s] of Object.entries(incoming)) {
    if (!merged[id] || s.total > merged[id].total) merged[id] = s;
  }
  return merged;
}

async function importFile(file) {
  try {
    const data = JSON.parse(await file.text());
    const ids = validIds(Array.isArray(data) ? data : data.list ?? []);
    const stats = validStats(data.stats);
    const added = addToList(ids);
    const statCount = Object.keys(stats).length;
    if (statCount) setState({ stats: mergeStats(state.stats, stats) });
    alert(`匯入完成：清單新增 ${added} 題（檔案內共 ${ids.length} 題），合併 ${statCount} 題作答紀錄`);
  } catch (err) {
    console.error("匯入失敗", err);
    alert("匯入失敗：檔案不是有效的匯出檔（JSON）。");
  }
  RENDERERS[currentView]();
}

function importPastedIds() {
  const text = prompt("貼上題號（以空白、逗號或換行分隔），例如：1, 22, 546");
  if (!text) return;
  const ids = validIds(text.match(/\d+/g) ?? []);
  if (!ids.length) { alert("沒有找到有效的題號（1～" + questions.length + "）"); return; }
  const added = addToList(ids);
  alert(`清單新增 ${added} 題（有效題號 ${ids.length} 個，重複的不會重複加入）`);
  renderList();
}

function renderBadge() {
  $("#list-count").textContent = state.list.length;
}

// ---------- 錯題紀錄 ----------
function wrongMin() {
  return Number($("#wrong-min").value) || 1;
}

function wrongItems() {
  const min = wrongMin();
  return Object.entries(state.stats)
    .filter(([, s]) => s.wrong >= min)
    .map(([id, s]) => ({ q: byId.get(Number(id)), s }))
    .filter((x) => x.q)
    .sort((a, b) => b.s.wrong - a.s.wrong || a.q.id - b.q.id);
}

function renderWrong() {
  const items = wrongItems();
  $("#wrong-summary").textContent = `共 ${items.length} 題錯 ${wrongMin()} 次以上（依錯誤次數排序）`;
  $("#add-wrong-btn").disabled = items.length === 0;
  $("#practice-wrong-btn").disabled = items.length === 0;
  $("#wrong-items").innerHTML = items.length
    ? items.map(({ q }) => questionItemHTML(q, { actions: toggleButtonHTML(q.id) })).join("")
    : `<li class="empty">目前沒有錯題紀錄</li>`;
}

// ---------- 練習 ----------
/** 以指定題號打亂出題；source 用於結束時「再練一次」沿用同一批題目。 */
function startQuiz(ids = state.list, source = "list") {
  if (!ids.length) return;
  setState({ quiz: { order: shuffle(ids), source, ids: [...ids], index: 0, chosen: null, correct: 0, wrong: 0 } });
  switchView("quiz");
}

function restartQuiz() {
  const quiz = state.quiz;
  if (quiz && quiz.source === "wrong") startQuiz(quiz.ids, "wrong");
  else startQuiz();
}

function answerQuiz(choice) {
  const quiz = state.quiz;
  if (!quiz || quiz.chosen !== null) return;
  const q = byId.get(quiz.order[quiz.index]);
  if (choice < 1 || choice > Math.max(q.options.length, 3)) return;
  const isCorrect = choice === q.answer;
  const prev = state.stats[q.id] ?? { wrong: 0, total: 0 };
  const stats = { ...state.stats, [q.id]: { wrong: prev.wrong + (isCorrect ? 0 : 1), total: prev.total + 1 } };
  setState({
    stats,
    quiz: { ...quiz, chosen: choice, correct: quiz.correct + (isCorrect ? 1 : 0), wrong: quiz.wrong + (isCorrect ? 0 : 1) },
  });
  renderQuiz();
}

function nextQuiz() {
  const quiz = state.quiz;
  if (!quiz || quiz.chosen === null) return;
  setState({ quiz: { ...quiz, index: quiz.index + 1, chosen: null } });
  renderQuiz();
}

function quizOptionsHTML(q, chosen) {
  const opts = q.options.length ? q.options : OPTION_LABELS.slice(0, 3).map(() => "");
  return opts.map((text, i) => {
    const n = i + 1;
    let cls = "";
    if (chosen !== null && n === q.answer) cls = "correct";
    else if (chosen === n) cls = "wrong";
    return `<button class="option ${cls}" data-action="choose" data-choice="${n}" ${chosen !== null ? "disabled" : ""}>
      <span class="num">${OPTION_LABELS[i]}</span><span>${escapeHTML(text)}</span></button>`;
  }).join("");
}

function renderQuiz() {
  const area = $("#quiz-area");
  const quiz = state.quiz;
  if (!quiz) {
    area.innerHTML = `<div class="card empty">
      <p>清單目前有 ${state.list.length} 題。</p>
      <button class="primary" data-action="start" ${state.list.length ? "" : "disabled"}>打亂順序開始練習</button></div>`;
    return;
  }
  const total = quiz.order.length;
  if (quiz.index >= total) {
    const rate = Math.round((quiz.correct / total) * 100);
    area.innerHTML = `<div class="card empty">
      <div>${quiz.source === "wrong" ? "錯題練習" : "練習"}完成</div><div class="summary-num">${quiz.correct} / ${total}</div>
      <p>正確率 ${rate}%，答錯 ${quiz.wrong} 題</p>
      <button class="primary" data-action="start">${quiz.source === "wrong" ? "這批錯題再練一次" : "再練一次（重新打亂）"}</button>
      <button data-action="goto-wrong">查看錯題紀錄</button></div>`;
    return;
  }
  const q = byId.get(quiz.order[quiz.index]);
  const imgs = q.images.map((src) => `<img class="quiz-img" src="${escapeHTML(src)}" alt="題目圖示">`).join("");
  const stem = q.options.length ? q.stem : q.text;
  const answered = quiz.chosen !== null;
  const ok = quiz.chosen === q.answer;
  const feedback = answered
    ? `<div class="feedback ${ok ? "ok" : "bad"}">${ok ? "答對了！" : `答錯了，正確答案是 (${q.answer})`}
       <span class="muted">（此題累計錯 ${wrongOf(q.id)} 次）</span></div>`
    : "";
  area.innerHTML = `<div class="card">
    <div class="progress"><span>${quiz.source === "wrong" ? "【錯題練習】" : ""}第 ${quiz.index + 1} / ${total} 題　#${q.id}</span><span>對 ${quiz.correct}　錯 ${quiz.wrong}</span></div>
    <div class="bar"><div style="width:${(quiz.index / total) * 100}%"></div></div>
    ${imgs}
    ${stem ? `<p class="stem">${escapeHTML(stem)}</p>` : ""}
    <div class="options">${quizOptionsHTML(q, quiz.chosen)}</div>
    ${feedback}
    <div class="quiz-nav">
      <button data-action="quit">結束練習</button>
      <button class="primary" data-action="next" ${answered ? "" : "disabled"}>${quiz.index + 1 === total ? "看結果" : "下一題"}</button>
    </div>
    <div class="hint">快捷鍵：1 / 2 / 3 作答，Enter 下一題</div>
  </div>`;
}

// ---------- 切換頁面 ----------
const RENDERERS = { search: renderSearch, list: renderList, quiz: renderQuiz, wrong: renderWrong };
let currentView = "search";

function switchView(view) {
  currentView = view;
  document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t.dataset.view === view));
  document.querySelectorAll(".view").forEach((v) => v.classList.toggle("hidden", v.id !== `view-${view}`));
  RENDERERS[view]();
}

// ---------- 事件 ----------
function onAction(e) {
  const btn = e.target.closest("button[data-action]");
  if (!btn) return;
  const id = Number(btn.dataset.id);
  switch (btn.dataset.action) {
    case "add": addToList([id]); break;
    case "remove": removeFromList(id); break;
    case "more": setState({ searchLimit: state.searchLimit + PAGE_SIZE }); break;
    case "choose": answerQuiz(Number(btn.dataset.choice)); return;
    case "next": nextQuiz(); return;
    case "start": restartQuiz(); return;
    case "quit": setState({ quiz: null }); break;
    case "goto-wrong": switchView("wrong"); return;
    default: return;
  }
  RENDERERS[currentView]();
}

function bindEvents() {
  document.querySelectorAll(".tab").forEach((t) => t.addEventListener("click", () => switchView(t.dataset.view)));
  document.body.addEventListener("click", onAction);

  const resetSearch = () => { state = { ...state, searchLimit: PAGE_SIZE }; renderSearch(); };
  $("#search-input").addEventListener("input", resetSearch);
  $("#category-select").addEventListener("change", resetSearch);
  $("#image-only").addEventListener("change", resetSearch);
  $("#search-input").addEventListener("keydown", (e) => {
    if (e.key !== "Enter" || e.isComposing) return; // 注音選字中的 Enter 不算
    e.preventDefault();
    const results = searchResults();
    if (results.length !== 1) return;
    const added = addToList([results[0].id]);
    $("#search-input").value = "";
    resetSearch();
    flashSearchMessage(added ? `已加入 #${results[0].id}` : `#${results[0].id} 已在清單中`);
  });

  $("#add-all-btn").addEventListener("click", () => {
    const added = addToList(searchResults().map((q) => q.id));
    renderSearch();
    alert(`已加入 ${added} 題（重複的題目不會重複加入）`);
  });
  $("#start-quiz-btn").addEventListener("click", () => startQuiz());
  $("#export-btn").addEventListener("click", exportData);
  $("#import-btn").addEventListener("click", () => $("#import-file").click());
  $("#import-file").addEventListener("change", (e) => {
    const file = e.target.files[0];
    e.target.value = "";
    if (file) importFile(file);
  });
  $("#paste-ids-btn").addEventListener("click", importPastedIds);
  $("#clear-list-btn").addEventListener("click", () => {
    if (confirm("確定要清空清單嗎？（錯題紀錄不受影響）")) { setState({ list: [] }); renderList(); }
  });
  $("#add-wrong-btn").addEventListener("click", () => {
    const added = addToList(wrongItems().map(({ q }) => q.id));
    renderWrong();
    alert(`已加入 ${added} 題錯題到清單`);
  });
  $("#practice-wrong-btn").addEventListener("click", () => startQuiz(wrongItems().map(({ q }) => q.id), "wrong"));
  $("#wrong-min").addEventListener("change", renderWrong);
  $("#reset-wrong-btn").addEventListener("click", () => {
    if (confirm("確定要清除所有錯題與作答紀錄嗎？")) { setState({ stats: {} }); renderWrong(); }
  });

  document.addEventListener("keydown", (e) => {
    if (currentView !== "quiz" || !state.quiz) return;
    if (["1", "2", "3", "4"].includes(e.key)) answerQuiz(Number(e.key));
    else if (e.key === "Enter") nextQuiz();
  });
}

// ---------- 啟動 ----------
async function init() {
  try {
    const res = await fetch("data/questions.json");
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (!Array.isArray(data)) throw new Error("題庫格式錯誤");
    questions = data;
    byId = new Map(data.map((q) => [q.id, q]));
  } catch (err) {
    console.error(err);
    document.querySelector("main").innerHTML =
      `<p class="empty">題庫載入失敗（${escapeHTML(err.message)}）。請用 start.bat 或 python -m http.server 啟動，不要直接開啟檔案。</p>`;
    return;
  }
  const categories = [...new Set(questions.map((q) => q.category))];
  $("#category-select").innerHTML += categories.map((c) => `<option>${escapeHTML(c)}</option>`).join("");
  // 移除已不存在的題號
  setState({ list: state.list.filter((id) => byId.has(id)) });
  bindEvents();
  switchView("search");
}

init();
