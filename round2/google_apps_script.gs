/** 追加調査用のスプレッドシートに紐づく Apps Script で使用します。 */
const QUESTION_COUNT = 20;
const GROUP_COUNT = 9;
const TARGET_PER_IMAGE = 3;
const ACTIVE_HOURS = 48;
const IMAGE_COLUMNS = ["imageId", "category", "originalId", "color", "path"];
const COLORS = ["red", "blue", "yellow", "green", "black", "white"];

function setupSpreadsheet() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const schemas = {
    Images: IMAGE_COLUMNS.concat(["groupNo", "questionNo"]),
    Groups: ["groupNo", "completedCount", "remaining"],
    Assignments: ["sessionId", "respondentId", "createdAt", "status", "imageIdsJson", "groupNo"],
    Responses: ["timestamp", "respondentId", "sessionId", "imageId", "category", "color",
      "score1", "score2", "score3", "score4", "score5", "score6", "score7", "score8", "score9", "groupNo", "questionNo"],
    Summary: IMAGE_COLUMNS.concat(["responseCount", "remaining"])
  };
  Object.keys(schemas).forEach(name => {
    const sheet = ss.getSheetByName(name) || ss.insertSheet(name);
    const headers = schemas[name];
    const first = sheet.getRange(1, 1, 1, headers.length);
    const existing = first.getValues()[0];
    if (existing.some((value, i) => value && value !== headers[i])) {
      throw new Error(name + " の列名を確認してください。");
    }
    first.setValues([headers]);
  });
  const groups = Array.from({length: GROUP_COUNT}, (_, i) => [
    i + 1,
    '=COUNTIFS(Assignments!F:F,A' + (i + 2) + ',Assignments!D:D,"COMPLETED")',
    "=MAX(0," + TARGET_PER_IMAGE + "-B" + (i + 2) + ")"
  ]);
  ss.getSheetByName("Groups").getRange(2, 1, GROUP_COUNT, 3).setValues(groups);
  SpreadsheetApp.flush();
}

function rows_(sheet, column, width) {
  const n = sheet.getLastRow() - 1;
  return n > 0 ? sheet.getRange(2, column, n, width).getValues() : [];
}
function doGet() { return json_({ok: true, questionCount: QUESTION_COUNT, groupCount: GROUP_COUNT}); }
function json_(data) {
  return ContentService.createTextOutput(JSON.stringify(data)).setMimeType(ContentService.MimeType.JSON);
}
function doPost(e) {
  let lock;
  try {
    const body = JSON.parse(e.postData.contents);
    lock = LockService.getScriptLock();
    lock.waitLock(30000);
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const s = {};
    ["Images", "Assignments", "Responses", "Summary", "Groups"].forEach(name => {
      s[name] = ss.getSheetByName(name);
      if (!s[name]) throw new Error("管理者は追加調査用のシートで setupSpreadsheet を実行してください。");
    });
    let result;
    switch (body.action) {
      case "init": result = initialize_(s, body.images); break;
      case "assign": result = assign_(s, body); break;
      case "resume": result = progress_(s, lookup_(s.Assignments, body.sessionId)); break;
      case "submitOne": result = submit_(s, body); break;
      default: throw new Error("不明な操作です。");
    }
    SpreadsheetApp.flush();
    return json_(Object.assign({ok: true}, result));
  } catch (e) {
    return json_({ok: false, error: String(e.message || e), code: e.code || ""});
  } finally {
    if (lock && lock.hasLock()) lock.releaseLock();
  }
}

// 初回だけ実行する。元画像の色違いを連続して9組に配り、組内の順番を混ぜて保存する。
function makeGroups_(manifest) {
  const originals = new Map();
  for (const image of manifest) {
    const key = JSON.stringify([image.category, image.originalId]);
    if (!originals.has(key)) originals.set(key, new Map());
    const colors = originals.get(key);
    if (colors.has(image.color)) throw new Error("同じ元画像の同じ色が重複しています。");
    colors.set(image.color, image);
  }
  const groups = Array.from({length: GROUP_COUNT}, () => []);
  let next = 0;
  // 6色を順に配ると元画像3枚で配り始めの組が一巡する。そのたびに開始色をずらす。
  [...originals.keys()].sort().forEach((key, i) => {
    const colors = originals.get(key);
    const variants = COLORS.filter(color => colors.has(color)).map(color => colors.get(color));
    const offset = Math.floor(i / 3) % variants.length;
    for (let k = 0; k < variants.length; k++) {
      groups[next].push(variants[(k + offset) % variants.length]);
      next = (next + 1) % GROUP_COUNT;
    }
  });
  const slots = new Map();
  groups.forEach((group, g) => {
    for (let i = group.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [group[i], group[j]] = [group[j], group[i]];
    }
    group.forEach((image, i) => slots.set(image.imageId, [g + 1, i + 1]));
  });
  return slots;
}

function validNumber_(value, max) {
  return Number.isInteger(value) && value >= 1 && value <= max;
}

function initialize_(s, manifest) {
  const total = QUESTION_COUNT * GROUP_COUNT;
  if (!Array.isArray(manifest) || manifest.length !== total) {
    throw new Error("9グループに20枚ずつ割り当てるため、画像を180枚登録してください。現在 " +
      (Array.isArray(manifest) ? manifest.length : 0) + " 枚です。");
  }
  const ids = new Set();
  const paths = new Set();
  const input = manifest.map(image => {
    if (!image || IMAGE_COLUMNS.some(k => typeof image[k] !== "string" || !image[k].trim()) ||
        !COLORS.includes(image.color) || ids.has(image.imageId) || paths.has(image.path)) {
      throw new Error("画像一覧の項目、色、画像IDやパスの重複を確認してください。");
    }
    ids.add(image.imageId);
    paths.add(image.path);
    return IMAGE_COLUMNS.map(k => image[k]);
  });
  const existing = rows_(s.Images, 1, 7);
  if (existing.length) {
    const byId = new Map(existing.map(row => [String(row[0]), row.slice(0, 5).map(String)]));
    if (existing.length !== total || input.some(row => JSON.stringify(byId.get(row[0])) !== JSON.stringify(row))) {
      throw new Error("このシートの画像一覧と manifest.json が異なります。追加調査用のシートとURLを確認してください。");
    }
  }
  if (existing.every(row => !row[5] && !row[6])) {
    if (rows_(s.Assignments, 6, 1).some(row => row[0])) {
      throw new Error("登録済みのグループが消えています。Images のF列とG列を復元してください。");
    }
    const slots = makeGroups_(manifest);
    if (existing.length) {
      s.Images.getRange(2, 6, total, 2).setValues(existing.map(row => slots.get(String(row[0]))));
    } else {
      const ordered = input.map(row => row.concat(slots.get(row[0])))
        .sort((a, b) => a[5] - b[5] || a[6] - b[6]);
      s.Images.getRange(2, 1, total, 5).setNumberFormat("@");
      s.Images.getRange(2, 1, total, 7).setValues(ordered);
    }
  } else {
    const keys = new Set(existing.map(row => row[5] + "-" + row[6]));
    if (keys.size !== total || existing.some(row => !validNumber_(row[5], GROUP_COUNT) || !validNumber_(row[6], QUESTION_COUNT))) {
      throw new Error("Images のグループ番号と出題順に欠落または重複があります。");
    }
  }
  if (s.Summary.getLastRow() < 2) {
    const summary = input.map((row, i) => row.concat([
      "=COUNTIF(Responses!D:D,A" + (i + 2) + ")", "=MAX(0," + TARGET_PER_IMAGE + "-F" + (i + 2) + ")"
    ]));
    s.Summary.getRange(2, 1, total, 5).setNumberFormat("@");
    s.Summary.getRange(2, 1, total, 7).setValues(summary);
  }
  return {imageCount: total, groupCount: GROUP_COUNT, questionCount: QUESTION_COUNT};
}
function images_(s) {
  return rows_(s.Images, 1, 7).map(row => ({
    imageId: String(row[0]), category: String(row[1]), originalId: String(row[2]),
    color: String(row[3]), path: String(row[4]), groupNo: row[5], questionNo: row[6]
  }));
}
function lookup_(sheet, id) {
  const rows = rows_(sheet, 1, 6);
  const i = rows.findIndex(r => r[0] === id);
  if (i < 0) return null;
  const r = rows[i];
  return {row: i + 2, sessionId: r[0], respondentId: r[1], createdAt: r[2], status: r[3], ids: JSON.parse(r[4]), groupNo: r[5] || null};
}
function isExpired_(createdAt) {
  return Date.now() - new Date(createdAt).getTime() > ACTIVE_HOURS * 3600000;
}
function requireSession_(s, session) {
  if (session && session.status === "COMPLETED") return;
  if (session && session.status === "ACTIVE" && !isExpired_(session.createdAt)) return;
  if (session && session.status === "ACTIVE") s.Assignments.getRange(session.row, 4).setValue("EXPIRED");
  const error = new Error("回答の有効期限が切れたか、セッションが見つかりません。「もう一度試す」から新しく開始してください。送信済みの回答は保存されています。");
  error.code = "SESSION_EXPIRED";
  throw error;
}
function progress_(s, session) {
  requireSession_(s, session);
  const byId = new Map(images_(s).map(image => [image.imageId, image]));
  const images = session.ids.map(id => byId.get(id));
  if (images.length !== QUESTION_COUNT || images.some(x => !x)) throw new Error("20枚分の割り当てを復元できません。管理者にお問い合わせください。");
  const count = rows_(s.Responses, 3, 2).filter(row => row[0] === session.sessionId).length;
  if (count === QUESTION_COUNT && session.status !== "COMPLETED") {
    s.Assignments.getRange(session.row, 4).setValue("COMPLETED");
  }
  return {respondentId: session.respondentId, images, groupNo: session.groupNo, submittedCount: count};
}

function assign_(s, body) {
  if (!body.sessionId || body.questionCount !== QUESTION_COUNT) throw new Error("追加調査は1人20枚です。");
  if (!validNumber_(body.groupNo, GROUP_COUNT)) throw new Error("グループ1～9から1つ選択してください。");
  const prior = lookup_(s.Assignments, body.sessionId);
  if (prior) {
    if (prior.groupNo !== body.groupNo) throw new Error("開始時に選択したグループを確認してください。");
    return progress_(s, prior);
  }
  const images = images_(s).filter(im => im.groupNo === body.groupNo)
    .sort((a, b) => a.questionNo - b.questionNo);
  if (images.length !== QUESTION_COUNT || images.some((im, i) => im.questionNo !== i + 1) ||
      new Set(images.map(im => im.imageId)).size !== QUESTION_COUNT) {
    throw new Error("このグループに20枚の画像が正しく登録されているか確認してください。");
  }
  const respondentId = "P" + Utilities.getUuid().replace(/-/g, "").substring(0, 10).toUpperCase();
  s.Assignments.appendRow([body.sessionId, respondentId, new Date(), "ACTIVE",
    JSON.stringify(images.map(im => im.imageId)), body.groupNo]);
  return {respondentId, images, groupNo: body.groupNo, submittedCount: 0};
}

function submit_(s, body) {
  const a = lookup_(s.Assignments, body.sessionId);
  if (!a) requireSession_(s, a);
  if (a.respondentId !== body.respondentId) throw new Error("回答者IDが一致しません。");
  const r = body.response;
  if (!r || !a.ids.includes(r.imageId) || !Array.isArray(r.scores) || r.scores.length !== 9 ||
      r.scores.some(v => !Number.isInteger(v) || v < 1 || v > 6)) throw new Error("回答データを確認できません。");
  const saved = rows_(s.Responses, 3, 2).filter(row => row[0] === a.sessionId);
  if (saved.some(row => row[1] === r.imageId)) {
    if (saved.length === a.ids.length && a.status !== "COMPLETED") s.Assignments.getRange(a.row, 4).setValue("COMPLETED");
    return {submittedCount: saved.length};
  }
  requireSession_(s, a);
  if (a.status !== "ACTIVE" || a.ids[saved.length] !== r.imageId) throw new Error("回答する画像の順序を確認できません。");
  const im = images_(s).find(x => x.imageId === r.imageId);
  if (!im) throw new Error("画像一覧に対象の画像がありません。");
  const n = saved.length + 1;
  s.Responses.appendRow([new Date(), a.respondentId, a.sessionId, im.imageId, im.category, im.color]
    .concat(r.scores, [a.groupNo || "", n]));
  if (n === a.ids.length) s.Assignments.getRange(a.row, 4).setValue("COMPLETED");
  return {submittedCount: n};
}
