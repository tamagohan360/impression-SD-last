(() => {
  "use strict";
  const QUESTIONS = [
    ["地味", "華やか"], ["つまらない", "面白い"], ["目立たない", "目立つ"],
    ["品がない", "上品"], ["子供っぽい", "大人っぽい"],
    ["洗練されていない", "洗練された"], ["暗い", "明るい"],
    ["硬い", "柔らかい"], ["すっきりしている", "かさばっている"]
  ];
  const COUNT = 20;
  const GROUP_COUNT = 9;
  const $ = id => document.getElementById(id);
  const groups = $("sdQuestions");
  const endpoint = (window.SURVEY_CONFIG?.GAS_WEB_APP_URL || "").trim();
  const storageKey = "fashion-sd-round2:" + location.pathname.replace(/index\.html$/, "") + ":" + endpoint;
  let state;
  let busy = false;
  let showMissing = false;
  let imageReady = false;
  let attemptImage = 0;

  function panel(id) {
    for (const name of ["loadingPanel", "errorPanel", "introPanel", "surveyPanel", "completePanel"]) {
      $(name).classList.toggle("hidden", name !== id);
    }
  }
  function message(text) {
    $("validationMessage").textContent = text;
    $("validationMessage").classList.toggle("hidden", !text);
  }
  function load() {
    try { return JSON.parse(localStorage.getItem(storageKey)); }
    catch { return null; }
  }
  function persist() {
    try {
      if (state) localStorage.setItem(storageKey, JSON.stringify(state));
      else localStorage.removeItem(storageKey);
    } catch { /* タブ内では回答を続けられる */ }
  }
  async function api(action, data) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 45000);
    try {
      const res = await fetch(endpoint, {
        method: "POST", headers: {"Content-Type": "text/plain;charset=utf-8"},
        body: JSON.stringify({action, ...data}), signal: controller.signal
      });
      if (!res.ok) throw new Error("サーバーと通信できませんでした（HTTP " + res.status + "）。");
      const result = await res.json();
      if (!result.ok) {
        const error = new Error(result.error || "保存できませんでした。");
        error.code = result.code;
        throw error;
      }
      return result;
    } catch (e) {
      if (e.name === "AbortError" || e instanceof TypeError) throw new Error("通信が途切れました。");
      throw e;
    } finally { clearTimeout(timer); }
  }
  function acceptProgress(count) {
    if (!Number.isInteger(count) || count < 0 || count > COUNT) throw new Error("サーバーの保存件数を確認できません。");
    state.index = count;
    if (state.images[count]?.imageId !== state.pendingImageId) delete state.pendingImageId;
    if (count === COUNT) {
      $("completionId").textContent = groupLabel() + "　回答ID：" + state.respondentId;
      state = null;
      persist();
      panel("completePanel");
    } else {
      persist();
    }
  }
  function acceptAssignment(result) {
    if (!Array.isArray(result.images) || result.images.length !== COUNT || !result.respondentId) {
      throw new Error("20枚分の割り当てを取得できません。追加調査用の設定を確認してください。");
    }
    if (state.groupNo && result.groupNo !== state.groupNo) {
      throw new Error("選択したグループと出題内容が一致しません。管理者にお問い合わせください。");
    }
    state.groupNo = result.groupNo;
    state.images = result.images;
    state.respondentId = result.respondentId;
    acceptProgress(result.submittedCount ?? 0);
  }
  function errorPanel(e) {
    $("errorText").textContent = e.message;
    panel("errorPanel");
  }
  function groupLabel() {
    return state?.groupNo ? "グループ " + state.groupNo : "前回の回答";
  }
  function selectedGroup() {
    return Number($("groupOptions").querySelector("input:checked")?.value);
  }
  function showIntro() {
    const resuming = Boolean(state?.sessionId);
    $("groupPicker").classList.toggle("hidden", resuming);
    $("resumeLabel").classList.toggle("hidden", !resuming);
    if (resuming) {
      $("resumeLabel").textContent = groupLabel() + "（送信済み " + (state.index || 0) + " / " + COUNT + " 枚）";
    }
    $("startButton").disabled = !resuming && !selectedGroup();
    $("startButton").textContent = resuming ? "続きから回答する" : "アンケートを開始する";
    panel("introPanel");
  }
  async function init() {
    panel("loadingPanel");
    try {
      if (!/^https:\/\/script\.google\.com\/macros\/s\/[^/]+\/exec$/.test(endpoint)) {
        throw new Error("追加調査用のウェブアプリURLを config.js に設定してください。");
      }
      const res = await fetch("manifest.json", {cache: "no-store"});
      if (!res.ok) throw new Error("追加画像の manifest.json を配置してください。");
      const images = await res.json();
      const setup = await api("init", {images});
      if (setup.groupCount !== GROUP_COUNT || setup.questionCount !== COUNT) {
        throw new Error("グループ選択版の Apps Script をデプロイし、config.js のURLを確認してください。");
      }
      state = state || load();
      if (state?.respondentId) {
        try {
          acceptAssignment(await api("resume", {sessionId: state.sessionId}));
          if (!state) return;
        } catch (e) {
          if (e.code !== "SESSION_EXPIRED") throw e;
          state = null;
          persist();
        }
      }
      showIntro();
    } catch (e) { errorPanel(e); }
  }
  async function start() {
    if (busy) return;
    busy = true;
    try {
      if (!state?.images) {
        panel("loadingPanel");
        $("loadingText").textContent = "評価する20枚の画像を準備しています…";
        const groupNo = state?.groupNo || selectedGroup();
        if (!Number.isInteger(groupNo) || groupNo < 1 || groupNo > GROUP_COUNT) {
          throw new Error("グループを選択してください。");
        }
        state = state || {sessionId: crypto.randomUUID(), groupNo, drafts: {}};
        persist();
        acceptAssignment(await api("assign", {sessionId: state.sessionId, questionCount: COUNT, groupNo}));
      }
      if (state) render();
    } catch (e) {
      if (e.code === "SESSION_EXPIRED") { state = null; persist(); }
      errorPanel(e);
    }
    finally { busy = false; }
  }

  function loadImage(item, retry = false) {
    const attempt = ++attemptImage;
    const img = $("surveyImage");
    imageReady = false;
    $("retryImage").classList.add("hidden");
    img.alt = item.category + "の服の画像";
    img.onload = () => {
      if (attempt !== attemptImage) return;
      imageReady = true;
      if (!showMissing && !busy && state?.pendingImageId !== item.imageId) message("");
    };
    img.onerror = () => {
      if (attempt !== attemptImage) return;
      message("画像を読み込めませんでした。「画像をもう一度読み込む」を押してください。");
      $("retryImage").classList.remove("hidden");
    };
    const url = new URL(item.path.split("/").map(encodeURIComponent).join("/"), document.baseURI);
    if (retry) url.searchParams.set("retry", Date.now());
    img.src = url.href;
  }
  function render() {
    const item = state.images[state.index];
    const current = state.drafts[item.imageId] || [];
    panel("surveyPanel");
    $("questionCounter").textContent = (state.index + 1) + " / " + COUNT + " 枚目";
    $("answeredCounter").textContent = "送信済み " + state.index + " / " + COUNT;
    $("progressBar").style.width = (state.index / COUNT * 100) + "%";
    $("activeGroup").textContent = groupLabel();
    $("imageHeading").textContent = "画像 " + (state.index + 1);
    $("categoryLabel").textContent = item.category;
    message("");
    showMissing = false;
    groups.innerHTML = QUESTIONS.map(([left, right], i) => `
      <div class="sd-row">
        <div class="sd-title"><span class="left">${i + 1}. ${left}<span class="missing-note" hidden>未回答</span></span><span class="right">${right}</span></div>
        <div class="scale" role="radiogroup" aria-label="${i + 1}. ${left} ― ${right}">
          ${[1, 2, 3, 4, 5, 6].map(n => `<div class="scale-option">
            <input type="radio" id="q${i}_${n}" name="q${i}" value="${n}" ${current[i] === n ? "checked" : ""}>
            <label for="q${i}_${n}">${n}</label></div>`).join("")}
        </div>
        <div class="scale-hints"><span>左に近い</span><span>右に近い</span></div>
      </div>`).join("");
    readSelections();
    submitLabel();
    if (state.pendingImageId === item.imageId) {
      groups.querySelectorAll("input").forEach(input => { input.disabled = true; });
      $("submitButton").textContent = "もう一度送信する";
      message("保存を確認できていません。「もう一度送信する」を押してください。");
    }
    loadImage(item);
    window.scrollTo(0, 0);
  }
  function readSelections() {
    const missing = [];
    const scores = [...groups.querySelectorAll(".sd-row")].map((row, i) => {
      const selected = row.querySelector("input:checked");
      if (!selected) missing.push(i);
      row.classList.toggle("missing", showMissing && !selected);
      row.querySelector(".missing-note").hidden = !(showMissing && !selected);
      return selected ? Number(selected.value) : null;
    });
    $("selectionCount").textContent = "選択済み " + (QUESTIONS.length - missing.length) + " / " + QUESTIONS.length + " 項目";
    if (showMissing) {
      const names = missing.map(i => (i + 1) + "「" + QUESTIONS[i].join(" ― ") + "」");
      message(names.length ? "未回答の項目：" + names.join("、") : "");
      showMissing = missing.length > 0;
    }
    state.drafts[state.images[state.index].imageId] = scores;
    return {scores, missing};
  }
  function submitLabel() {
    $("submitButton").disabled = false;
    $("submitButton").textContent = state.index === COUNT - 1 ? "回答を送信して終了" : "回答を送信して次へ";
  }
  async function submit() {
    if (busy || !state) return;
    showMissing = true;
    const {scores, missing} = readSelections();
    persist();
    if (missing.length) {
      groups.querySelector(".missing input").focus();
      return;
    }
    if (!imageReady) {
      message("画像の読み込みが完了してから送信してください。");
      return;
    }
    busy = true;
    $("submitButton").disabled = true;
    $("submitButton").textContent = "送信しています…";
    groups.querySelectorAll("input").forEach(input => { input.disabled = true; });
    const {sessionId, respondentId, index} = state;
    const imageId = state.images[index].imageId;
    state.pendingImageId = imageId;
    persist();
    try {
      const result = await api("submitOne", {sessionId, respondentId, response: {imageId, scores}});
      if (result.submittedCount <= index) throw new Error("保存結果を確認できませんでした。");
      acceptProgress(result.submittedCount);
      if (state) render();
      else window.scrollTo(0, 0);
    } catch (e) {
      if (e.code === "SESSION_EXPIRED") {
        state = null;
        persist();
        errorPanel(e);
      } else {
        message(e.message + " 選択内容を保持しています。「もう一度送信する」を押してください。");
        $("submitButton").disabled = false;
        $("submitButton").textContent = "もう一度送信する";
      }
    } finally { busy = false; }
  }
  $("groupOptions").innerHTML = Array.from({length: GROUP_COUNT}, (_, i) =>
    `<label><input type="radio" name="groupNo" value="${i + 1}" autocomplete="off">
      <span>グループ <strong>${i + 1}</strong></span></label>`).join("");
  $("groupOptions").addEventListener("change", () => {
    $("startButton").disabled = !selectedGroup();
    $("startButton").textContent = "グループ " + selectedGroup() + " で開始する";
  });
  groups.addEventListener("change", () => { readSelections(); persist(); });
  $("startButton").addEventListener("click", start);
  $("submitButton").addEventListener("click", submit);
  $("retryButton").addEventListener("click", init);
  $("retryImage").addEventListener("click", () => loadImage(state.images[state.index], true));
  init();
})();
