// Supabase 設定：Project URL と Publishable key を設定してください。
// secret / service_role key は絶対にブラウザ側へ置かないでください。
const SUPABASE_URL = "https://oihxwboergzxqamqtyjs.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_YiMu8DlLowZid6eAr68f8g_lU8MSucV";

const DB = {
  services: "train_services",
  schedules: "train_schedules",
  scheduleForeignKey: "service_id"
};
const supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
let trainRecords = [];
let currentAdmin = false;
let selectedRecord = null;
let selectedSchedule = null;
let createScheduleVariant = false;

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[c]));
}
function setMessage(id, message, error = false) {
  const el = document.getElementById(id);
  if (el) { el.textContent = message; el.className = error ? "message error" : "message"; }
}
function isScheduleForDate(schedule, date) {
  if (schedule.valid_from && date < schedule.valid_from) return false;
  if (schedule.valid_to && date > schedule.valid_to) return false;
  const dates = Array.isArray(schedule.operation_dates) ? schedule.operation_dates : [];
  return !dates.length || dates.includes(date);
}
function schedulesFor(record, date) { return (record.schedules || []).filter(s => isScheduleForDate(s, date)); }

async function loadTrainRecords() {
  const { data: services, error: e1 } = await supabaseClient.from(DB.services).select("*").order("train_no");
  if (e1) throw e1;
  const { data: schedules, error: e2 } = await supabaseClient.rpc("get_visible_train_schedules");
  if (e2) throw e2;
  trainRecords = (services || []).map(service => ({
    ...service,
    schedules: (schedules || []).map(row => typeof row === "string" ? JSON.parse(row) : row)
      .filter(s => s[DB.scheduleForeignKey] === service.id)
  }));
  refreshSuggestions();
}
function refreshSuggestions() {
  const list = document.getElementById("trainSuggestions");
  const nums = [...new Set(trainRecords.map(r => r.train_no).filter(Boolean))];
  list.innerHTML = nums.map(n => `<option value="${esc(n)}"></option>`).join("");
}
function renderTrain(record, schedule) {
  window.lastRenderedTrain = { record, schedule };
  const result = document.getElementById("result");
  const images = Array.isArray(record.images) ? record.images : [];
  const timetable = Array.isArray(schedule.timetable) ? schedule.timetable : [];
  const imageHtml = images.map(file => `<img src="${esc(file)}" class="trainImage" alt="${esc(record.train_no)}" onerror="this.style.display='none'">`).join("");
  let html = `<h2>${esc(record.train_no)}</h2>${currentMember ? `<button class="favoriteButton" onclick="toggleFavorite('${esc(record.id)}')">☆ お気に入りに追加／解除</button>` : ""}<div class="detail"><div class="imageArea">${imageHtml}</div><div class="info"><h3>形式</h3><p>${esc(record.type || "未登録")}</p></div></div>`;
  html += `<p class="scheduleMeta">適用期間：${esc(schedule.valid_from || "指定なし")} ～ ${esc(schedule.valid_to || "終了日未設定")}</p><table><tbody>`;
  timetable.forEach(stop => { html += `<tr><td>${esc(stop.station)}</td><td>${esc(stop.time)}</td></tr>`; });
  html += `</tbody></table>`;
  if (schedule.notes) html += `<p>${esc(schedule.notes)}</p>`;
  result.innerHTML = html;
}
function searchTrain() {
  const input = document.getElementById("trainNo");
  const no = input.value.trim().toUpperCase();
  const date = document.getElementById("searchDate").value;
  const result = document.getElementById("result");
  if (!no) { result.innerHTML = "<p>列車番号を入力してください。</p>"; return; }
  const matches = trainRecords.filter(r => String(r.train_no).toUpperCase() === no)
    .map(record => ({ record, schedules: schedulesFor(record, date) })).filter(x => x.schedules.length);
  if (!matches.length) {
    result.innerHTML = `<p>選択した日付（${esc(date)}）に該当する列車が見つかりません。</p>`;
  } else if (matches.length === 1 && matches[0].schedules.length === 1) {
    renderTrain(matches[0].record, matches[0].schedules[0]);
  } else {
    window.searchMatches = matches;
    let html = `<h2>${esc(no)} の検索結果</h2><p>該当する運用を選択してください。</p>`;
    matches.forEach((item, i) => item.schedules.forEach((schedule, j) => {
      const label = schedule.notes || `${schedule.valid_from || "開始日未設定"} ～ ${schedule.valid_to || "終了日未設定"}`;
      html += `<button class="choiceButton" onclick="showTrainChoice(${i},${j})">${esc(label)}</button>`;
    }));
    result.innerHTML = html;
  }
  input.value = "";
}
function showTrainChoice(i, j) { const x = window.searchMatches?.[i]; if (x) renderTrain(x.record, x.schedules[j]); }

// GPS駅ちか時刻表：駅座標・時刻表は元の script(7).js のデータを維持
function findNearbyStation() {
  const out = document.getElementById("gpsResult");
  if (!currentMember) { out.innerHTML = "<p>GPS駅ちか時刻表は会員限定です。ログインしてください。</p>"; return; }
  if (!navigator.geolocation) { out.innerHTML = "<p>このブラウザはGPSに対応していません。</p>"; return; }
  out.innerHTML = "<p>現在地を取得しています...</p>";
  navigator.geolocation.getCurrentPosition(position => {
    const { latitude, longitude } = position.coords;
    let nearest = null, nearestDistance = Infinity;
    for (const name in stations) {
      const st = stations[name];
      const d = calculateDistance(latitude, longitude, st.latitude, st.longitude);
      if (d < nearestDistance) { nearestDistance = d; nearest = name; }
    }
    if (!nearest) { out.innerHTML = "<p>駅が見つかりませんでした。</p>"; return; }
    const now = new Date(), minutes = now.getHours() * 60 + now.getMinutes();
    const next = stations[nearest].timetable.filter(t => {
      const p = String(t.time).split(":"); return Number(p[0]) * 60 + Number(p[1]) >= minutes;
    }).slice(0, 2);
    let html = `<h3>最寄り駅</h3><p><strong>${esc(nearest)}</strong>（約${Math.round(nearestDistance)}m）</p>`;
    if (!next.length) html += "<p>本日の営業は終了しております。</p>";
    else { html += "<h3>次の列車</h3>"; next.forEach((t, i) => {
      html += `<div class="nextTrain"><strong>${i + 1}本目</strong><br>列番：${esc(t.trainNo)}<br>発車時刻：${esc(t.time)}<br>行先：${esc(t.destination)}<br>備考：${esc(t.note)}</div>`;
    }); }
    out.innerHTML = html;
  }, () => { out.innerHTML = "<p>現在地を取得できませんでした。位置情報の利用を許可してください。</p>"; }, { enableHighAccuracy: true, timeout: 15000 });
}
function calculateDistance(lat1, lon1, lat2, lon2) {
  const R = 6371000, rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad, dLon = (lon2 - lon1) * rad;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// 運行情報：元ファイルの表示内容を維持（現段階では固定表示）
const operationInfo = { status: "normal", text: "宇土ー八代間は１０月１０日に復旧しました", update: "最終更新：10月11日 13:11" };
function showOperationInfo() {
  const box = document.getElementById("operationInfo");
  box.classList.remove("normal", "delay", "stop");
  const titles = { normal: "平常運転", delay: "遅延", stop: "運転見合わせ" };
  box.classList.add(operationInfo.status);
  document.getElementById("operationTitle").textContent = titles[operationInfo.status] || "運行情報";
  document.getElementById("operationText").textContent = operationInfo.text;
  document.getElementById("operationUpdate").textContent = operationInfo.update;
}

// 管理者専用機能
function openAdminLogin() { document.getElementById("adminLoginPanel").hidden = false; document.getElementById("adminEmail").focus(); }
function closeAdminLogin() { document.getElementById("adminLoginPanel").hidden = true; }
async function adminLogin() {
  const email = document.getElementById("adminEmail").value.trim();
  const password = document.getElementById("adminPassword").value;
  setMessage("adminLoginMessage", "ログインしています...");
  const { error } = await supabaseClient.auth.signInWithPassword({ email, password });
  if (error) { setMessage("adminLoginMessage", "ログインできませんでした。入力内容を確認してください。", true); return; }
  const { data: { user } } = await supabaseClient.auth.getUser();
  const { data: row, error: adminError } = await supabaseClient.from("admin_users").select("user_id").eq("user_id", user.id).maybeSingle();
  if (adminError || !row) {
    await supabaseClient.auth.signOut();
    setMessage("adminLoginMessage", "このアカウントには管理者権限がありません。", true); return;
  }
  currentAdmin = true; closeAdminLogin();
  await refreshMemberUI();
  await loadTrainRecords();
  document.getElementById("adminPanel").hidden = false;
  document.getElementById("adminOpenButton").hidden = true;
  await refreshAdminList(); setMessage("adminMessage", "管理者としてログインしました。");
}
async function adminLogout() {
  await supabaseClient.auth.signOut(); currentAdmin = false; selectedRecord = null;
  document.getElementById("adminPanel").hidden = true;
  document.getElementById("adminOpenButton").hidden = false;
  await refreshMemberUI();
  try { await loadTrainRecords(); } catch (e) { console.error(e); }
}
async function refreshAdminList() {
  const select = document.getElementById("adminTrainSelect");
  select.innerHTML = `<option value="">新規登録</option>` + trainRecords.map(r => `<option value="${esc(r.id)}">${esc(r.train_no)} / ${esc(r.type || "形式未設定")}</option>`).join("");
}
function clearAdminForm() {
  selectedRecord = null; selectedSchedule = null; createScheduleVariant = false; document.getElementById("adminTrainSelect").value = "";
  document.getElementById("adminScheduleSelect").innerHTML = "";
  ["adminTrainNo", "adminType", "adminImages", "validFrom", "validTo", "operationDates", "adminNotes", "scheduleAllowedUsers", "scheduleAllowedGroups"].forEach(id => document.getElementById(id).value = "");
  document.getElementById("scheduleVisibility").value = "public";
  document.getElementById("adminTimetable").value = '[\n  {"station":"熊本","time":"10:10"}\n]';
  setMessage("adminMessage", "新規登録モードです。");
}
function fillScheduleForm(schedule) {
  document.getElementById("validFrom").value = schedule.valid_from || "";
  document.getElementById("validTo").value = schedule.valid_to || "";
  document.getElementById("operationDates").value = (schedule.operation_dates || []).join("\n");
  document.getElementById("adminTimetable").value = JSON.stringify(schedule.timetable || [], null, 2);
  document.getElementById("adminNotes").value = schedule.notes || "";
  document.getElementById("scheduleVisibility").value = schedule.visibility || "public";
  document.getElementById("scheduleAllowedUsers").value = (schedule.allowed_user_ids || []).join("\n");
  document.getElementById("scheduleAllowedGroups").value = (schedule.allowed_group_ids || []).join("\n");
}
function chooseSchedule() {
  if (!selectedRecord) return;
  const id = document.getElementById("adminScheduleSelect").value;
  selectedSchedule = selectedRecord.schedules.find(s => s.id === id) || null;
  createScheduleVariant = false;
  fillScheduleForm(selectedSchedule || {});
}
function addScheduleVariant() {
  if (!selectedRecord) { setMessage("adminMessage", "先に登録済みの列車を選択してください。", true); return; }
  selectedSchedule = null; createScheduleVariant = true;
  document.getElementById("adminScheduleSelect").value = "";
  fillScheduleForm({});
  document.getElementById("adminTimetable").value = '[\n  {"station":"熊本","time":"10:10"}\n]';
  setMessage("adminMessage", "新しい施工日パターンを作成します。列車基本情報はそのままです。");
}
function loadAdminForm() {
  const id = document.getElementById("adminTrainSelect").value;
  if (!id) { clearAdminForm(); return; }
  selectedRecord = trainRecords.find(r => r.id === id); if (!selectedRecord) return;
  const scheduleSelect = document.getElementById("adminScheduleSelect");
  scheduleSelect.innerHTML = (selectedRecord.schedules || []).map((s, i) => `<option value="${esc(s.id)}">パターン${i + 1}：${esc(s.valid_from || "開始日未設定")}</option>`).join("");
  selectedSchedule = selectedRecord.schedules?.[0] || null;
  scheduleSelect.value = selectedSchedule?.id || "";
  createScheduleVariant = false;
  document.getElementById("adminTrainNo").value = selectedRecord.train_no || "";
  document.getElementById("adminType").value = selectedRecord.type || "";
  document.getElementById("adminImages").value = (selectedRecord.images || []).join("\n");
  fillScheduleForm(selectedSchedule || {});
  setMessage("adminMessage", "登録内容を読み込みました。複数の施工日パターンを作る場合は、別の施工日パターンを追加してください。");
}
async function saveTrain() {
  if (!currentAdmin) { setMessage("adminMessage", "管理者ログインが必要です。", true); return; }
  let timetable;
  try { timetable = JSON.parse(document.getElementById("adminTimetable").value); }
  catch { setMessage("adminMessage", "時刻表JSONの形式が正しくありません。", true); return; }
  if (!Array.isArray(timetable) || !timetable.every(x => x && typeof x.station === "string" && typeof x.time === "string")) {
    setMessage("adminMessage", '時刻表は [{"station":"駅名","time":"時刻"}] の配列にしてください。', true); return;
  }
  const trainNo = document.getElementById("adminTrainNo").value.trim();
  if (!trainNo) { setMessage("adminMessage", "列車番号を入力してください。", true); return; }
  const servicePayload = {
    train_no: trainNo,
    type: document.getElementById("adminType").value.trim(),
    images: document.getElementById("adminImages").value.split(/\r?\n/).map(x => x.trim()).filter(Boolean)
  };
  let serviceId = selectedRecord?.id;
  if (serviceId) {
    const { error } = await supabaseClient.from(DB.services).update(servicePayload).eq("id", serviceId);
    if (error) { setMessage("adminMessage", error.message, true); return; }
  } else {
    const { data, error } = await supabaseClient.from(DB.services).insert(servicePayload).select("id").single();
    if (error) { setMessage("adminMessage", error.message, true); return; }
    serviceId = data.id;
  }
  const operationDates = document.getElementById("operationDates").value.split(/\r?\n/).map(x => x.trim()).filter(Boolean);
  const schedulePayload = {
    [DB.scheduleForeignKey]: serviceId,
    valid_from: document.getElementById("validFrom").value || "1900-01-01",
    valid_to: document.getElementById("validTo").value || null,
    operation_dates: operationDates,
    timetable,
    notes: document.getElementById("adminNotes").value.trim(),
    visibility: document.getElementById("scheduleVisibility").value,
    allowed_user_ids: document.getElementById("scheduleAllowedUsers").value.split(/\r?\n/).map(x => x.trim()).filter(Boolean),
    allowed_group_ids: document.getElementById("scheduleAllowedGroups").value.split(/\r?\n/).map(x => x.trim()).filter(Boolean)
  };
  if (selectedSchedule?.id && !createScheduleVariant) {
    const { error } = await supabaseClient.from(DB.schedules).update(schedulePayload).eq("id", selectedSchedule.id);
    if (error) { setMessage("adminMessage", error.message, true); return; }
  } else {
    const { error } = await supabaseClient.from(DB.schedules).insert(schedulePayload);
    if (error) { setMessage("adminMessage", error.message, true); return; }
  }
  await loadTrainRecords(); await refreshAdminList();
  document.getElementById("adminTrainSelect").value = serviceId;
  loadAdminForm(); setMessage("adminMessage", "保存しました！");
}
async function deleteTrain() {
  if (!currentAdmin || !selectedRecord) { setMessage("adminMessage", "削除する列車を選択してください。", true); return; }
  if (!confirm(`${selectedRecord.train_no} を削除しますか？関連する時刻表も削除されます。`)) return;
  const { error: se } = await supabaseClient.from(DB.schedules).delete().eq(DB.scheduleForeignKey, selectedRecord.id);
  if (se) { setMessage("adminMessage", se.message, true); return; }
  const { error } = await supabaseClient.from(DB.services).delete().eq("id", selectedRecord.id);
  if (error) { setMessage("adminMessage", error.message, true); return; }
  await loadTrainRecords(); await refreshAdminList(); clearAdminForm(); setMessage("adminMessage", "削除しました。");
}
async function importLegacyJson(file) {
  if (!currentAdmin || !file) return;
  let parsed;
  try { parsed = JSON.parse(await file.text()); }
  catch { setMessage("adminMessage", "JSONファイルを読み込めませんでした。", true); return; }
  const entries = Object.entries(parsed);
  if (!entries.length) { setMessage("adminMessage", "列車データが見つかりません。", true); return; }
  if (!confirm(`${entries.length}件の列車データをSupabaseへ取り込みます。続行しますか？`)) return;
  let count = 0;
  for (const [trainNo, train] of entries) {
    const { data: service, error: se } = await supabaseClient.from(DB.services)
      .insert({ train_no: trainNo, type: train.type || "", images: train.images || [] }).select("id").single();
    if (se) { setMessage("adminMessage", `${trainNo} の登録で停止：${se.message}`, true); return; }
    const { error: te } = await supabaseClient.from(DB.schedules).insert({
      [DB.scheduleForeignKey]: service.id, valid_from: "1900-01-01", valid_to: null,
      operation_dates: [], timetable: train.timetable || [], notes: "旧データから移行"
    });
    if (te) { setMessage("adminMessage", `${trainNo} の時刻表登録で停止：${te.message}`, true); return; }
    count++;
  }
  await loadTrainRecords(); await refreshAdminList();
  setMessage("adminMessage", `${count}件を取り込みました。重複登録には注意してください。`);
}


// ===== 会員機能 =====
let currentMember = null;
let favoriteIds = new Set();
async function refreshMemberUI() {
  const { data: { user } } = await supabaseClient.auth.getUser();
  currentMember = user || null;
  document.getElementById("memberGuest").hidden = !!user;
  document.getElementById("memberLoggedIn").hidden = !user;
  document.getElementById("memberStatus").textContent = user ? "ログイン中" : "未ログイン";
  document.getElementById("gpsLocked").hidden = !!user;
  document.getElementById("gpsMemberContent").hidden = !user;
  if (user) {
    document.getElementById("memberWelcome").textContent = `${user.email} でログイン中`;
    await loadFavorites();
  } else { favoriteIds = new Set(); }
}
async function memberSignUp() {
  const email = document.getElementById("memberEmail").value.trim();
  const password = document.getElementById("memberPassword").value;
  if (!email || password.length < 6) { setMessage("memberMessage", "メールアドレスと6文字以上のパスワードを入力してください。", true); return; }
  const { data, error } = await supabaseClient.auth.signUp({ email, password });
  if (error) { setMessage("memberMessage", error.message, true); return; }
  if (data.session) { await refreshMemberUI(); setMessage("memberMessage", "会員登録が完了しました！"); }
  else setMessage("memberMessage", "確認メールを送信しました。メール内のリンクから登録を完了してください。");
}
async function memberLogin() {
  const email = document.getElementById("memberEmail").value.trim();
  const password = document.getElementById("memberPassword").value;
  const { error } = await supabaseClient.auth.signInWithPassword({ email, password });
  if (error) { setMessage("memberMessage", "ログインできませんでした：" + error.message, true); return; }
  await refreshMemberUI(); await loadTrainRecords(); setMessage("memberMessage", "ログインしました。");
}
async function memberLogout() {
  await supabaseClient.auth.signOut(); currentAdmin = false;
  document.getElementById("adminPanel").hidden = true;
  document.getElementById("adminOpenButton").hidden = false;
  await refreshMemberUI(); await loadTrainRecords();
}
async function loadFavorites() {
  if (!currentMember) return;
  const { data, error } = await supabaseClient.from("member_favorites").select("service_id").eq("user_id", currentMember.id);
  if (error) { console.warn(error); return; }
  favoriteIds = new Set((data || []).map(x => x.service_id));
}
async function toggleFavorite(serviceId) {
  if (!currentMember) { alert("お気に入り機能はログインが必要です。"); return; }
  if (favoriteIds.has(serviceId)) {
    const { error } = await supabaseClient.from("member_favorites").delete().eq("user_id", currentMember.id).eq("service_id", serviceId);
    if (error) { alert(error.message); return; }
    favoriteIds.delete(serviceId);
  } else {
    const { error } = await supabaseClient.from("member_favorites").insert({ user_id: currentMember.id, service_id: serviceId });
    if (error) { alert(error.message); return; }
    favoriteIds.add(serviceId);
  }
  alert(favoriteIds.has(serviceId) ? "お気に入りに追加しました。" : "お気に入りから削除しました。");
  if (window.lastRenderedTrain) renderTrain(window.lastRenderedTrain.record, window.lastRenderedTrain.schedule);
}
async function showFavorites() {
  if (!currentMember) return;
  await loadFavorites();
  const box = document.getElementById("favoritesList");
  const records = trainRecords.filter(r => favoriteIds.has(r.id));
  box.innerHTML = `<h3>お気に入り列車</h3>` + (records.length ? records.map(r => `<div class="favoriteItem"><strong>${esc(r.train_no)} / ${esc(r.type || "形式未設定")}</strong><button onclick="document.getElementById('trainNo').value='${esc(r.train_no)}';searchTrain()">検索</button></div>`).join("") : "<p>お気に入りはまだありません。</p>");
}
async function loadMemberAdmin() {
  if (!currentAdmin) return;
  const [users, groups] = await Promise.all([
    supabaseClient.from("member_profiles").select("user_id,email,created_at").order("created_at", { ascending:false }),
    supabaseClient.from("member_groups").select("id,name,description").order("name")
  ]);
  const ubox = document.getElementById("memberAdminList"), gbox = document.getElementById("groupAdminList");
  if (users.error) ubox.textContent = users.error.message;
  else ubox.innerHTML = (users.data || []).map(u => `<div class="adminListItem"><strong>${esc(u.email || "メール未登録")}</strong><br><small>${esc(u.user_id)}</small><br><select id="groupFor_${esc(u.user_id)}">${(groups.data || []).map(g => `<option value="${esc(g.id)}">${esc(g.name)}</option>`).join("")}</select><button onclick="addUserToGroup('${esc(u.user_id)}')">グループに追加</button></div>`).join("") || "会員はいません。";
  if (groups.error) gbox.textContent = groups.error.message;
  else gbox.innerHTML = (groups.data || []).map(g => `<div class="adminListItem"><strong>${esc(g.name)}</strong> <small>${esc(g.id)}</small><button class="dangerButton" onclick="deleteMemberGroup('${esc(g.id)}')">削除</button></div>`).join("") || "グループはありません。";
}
async function createMemberGroup() {
  const name = document.getElementById("newGroupName").value.trim(); if (!name) return;
  const { error } = await supabaseClient.from("member_groups").insert({ name });
  if (error) { setMessage("adminMessage", error.message, true); return; }
  document.getElementById("newGroupName").value = ""; await loadMemberAdmin(); setMessage("adminMessage", "グループを作成しました。");
}
async function addUserToGroup(userId) {
  const groupId = document.getElementById("groupFor_" + userId).value; if (!groupId) return;
  const { error } = await supabaseClient.from("member_group_members").upsert({ user_id:userId, group_id:groupId });
  if (error) setMessage("adminMessage", error.message, true); else setMessage("adminMessage", "グループに追加しました。");
}
async function deleteMemberGroup(groupId) {
  if (!confirm("このグループを削除しますか？")) return;
  const { error } = await supabaseClient.from("member_groups").delete().eq("id", groupId);
  if (error) setMessage("adminMessage", error.message, true); else await loadMemberAdmin();
}

function localDateString(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}
async function startApp() {
  document.getElementById("searchDate").value = localDateString();
  showOperationInfo();
  document.getElementById("trainNo").addEventListener("keydown", e => { if (e.key === "Enter") searchTrain(); });
  document.getElementById("adminPassword").addEventListener("keydown", e => { if (e.key === "Enter") adminLogin(); });
  try {
    await refreshMemberUI();
    supabaseClient.auth.onAuthStateChange(() => { setTimeout(async () => { await refreshMemberUI(); try { await loadTrainRecords(); } catch(e) { console.error(e); } }, 0); });
    await loadTrainRecords(); setMessage("dataStatus", "データを読み込みました。");
  } catch (error) { setMessage("dataStatus", `データを読み込めません：${error.message}`, true); }
}
document.addEventListener("DOMContentLoaded", startApp);
