/* 筋トレログ — メニューを選んで回数を記録するだけのシンプルな記録アプリ
 *
 * 構成（上から順に）
 *   1. データ（保存・読み込み・初期メニュー）
 *   2. 計算（日付、ボリューム、自己ベストなど）
 *   3. 画面部品（DOM を作る小道具、トースト、ダイアログ、休憩タイマー）
 *   4. 各タブの画面（記録 / 履歴 / 分析 / メニュー）
 *
 * データはすべて端末内（localStorage）に保存され、外部には送信しません。
 */
'use strict';

/* ───────────── 1. データ ───────────── */

const STORE_KEY = 'kintore-log.v1';
// 公開のたびに自動で書き換わる目印（.github/workflows/pages.yml）。手元で動かしているときはそのまま
const APP_BUILD = '__BUILD__';

// 部位。color は styles.css の --p-◯◯ と対応
const PARTS = [
  { id: 'chest', name: '胸' },
  { id: 'back', name: '背中' },
  { id: 'legs', name: '脚' },
  { id: 'shoulders', name: '肩' },
  { id: 'arms', name: '腕' },
  { id: 'abs', name: '腹' },
  { id: 'hiit', name: 'HIIT' },
  { id: 'cardio', name: '有酸素' },
  { id: 'other', name: 'その他' },
];
const partName = (id) => (PARTS.find((p) => p.id === id) || PARTS[PARTS.length - 1]).name;

// 記録タイプ: weight=重量×回数 / body=回数のみ（自重） / time=秒数
//   hiit=HIIT（本数・高強度の秒数・インターバルの秒数を決めてタイマーで実施）
//   cardio=距離×時間（ランニングなど）
const KINDS = {
  weight: '重量 × 回数', body: '回数のみ（自重）', time: '時間（秒）',
  hiit: 'HIIT（タイマー）', cardio: '距離 × 時間（ランニングなど）',
};
const DATA_VERSION = 7; // 7 で HIIT の 1本ごとの回数（rounds）と目標回数（target）を追加
//   これまでの版: 2 で HIIT・有酸素、3 で HIIT の開始前の準備時間、4 で体重・身長、5 で筋肉量・ウエスト・目標体重
//   6 でカテゴリの複数選択と、メニューごとの休憩時間

const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

// 初期メニューの「関わる部位」と「セット間の休憩（秒）」。高重量の種目ほど休憩を長めにしている
const SEED_EXTRA = {
  'bench-press': { restSec: 240 }, 'dumbbell-press': { restSec: 120 }, 'push-up': { parts: ['chest', 'arms'], restSec: 60 },
  deadlift: { parts: ['back', 'legs'], restSec: 240 }, 'lat-pulldown': { restSec: 120 }, 'pull-up': { parts: ['back', 'arms'], restSec: 120 },
  squat: { restSec: 240 }, 'leg-press': { restSec: 180 }, 'bulgarian-squat': { restSec: 90 },
  'shoulder-press': { parts: ['shoulders', 'arms'], restSec: 120 }, 'side-raise': { restSec: 60 },
  'arm-curl': { restSec: 60 }, 'triceps-pressdown': { restSec: 60 }, crunch: { restSec: 60 }, plank: { restSec: 60 },
};

// 最初から入っているメニュー。id を固定しているので、どの端末でも「同じメニュー」として同期できる
function seedExercises() {
  const E = (key, name, part, kind, weight, reps, step = 2.5) =>
    ({ id: 'seed-' + key, name, part, parts: [part], kind, step, defWeight: weight, defReps: reps, archived: false, rest: 10, prep: 10, restSec: 0, u: 0, ...SEED_EXTRA[key] });
  return [
    E('bench-press', 'ベンチプレス', 'chest', 'weight', 40, 10),
    E('dumbbell-press', 'ダンベルプレス', 'chest', 'weight', 14, 10, 2),
    E('push-up', '腕立て伏せ', 'chest', 'body', 0, 15),
    E('deadlift', 'デッドリフト', 'back', 'weight', 60, 5),
    E('lat-pulldown', 'ラットプルダウン', 'back', 'weight', 35, 10),
    E('pull-up', '懸垂', 'back', 'body', 0, 8),
    E('squat', 'スクワット', 'legs', 'weight', 50, 8),
    E('leg-press', 'レッグプレス', 'legs', 'weight', 80, 10, 5),
    E('bulgarian-squat', 'ブルガリアンスクワット', 'legs', 'body', 0, 10),
    E('shoulder-press', 'ショルダープレス', 'shoulders', 'weight', 20, 10),
    E('side-raise', 'サイドレイズ', 'shoulders', 'weight', 5, 15, 1),
    E('arm-curl', 'アームカール', 'arms', 'weight', 10, 12, 1),
    E('triceps-pressdown', 'トライセプスプレスダウン', 'arms', 'weight', 20, 12),
    E('crunch', 'クランチ', 'abs', 'body', 0, 20),
    E('plank', 'プランク', 'abs', 'time', 0, 60),
    // HIIT: 本数, 高強度の秒数, インターバルの秒数
    { ...E('hiit-tabata', 'タバタ式（20秒×8本）', 'hiit', 'hiit', 20, 8), rest: 10 },
    { ...E('hiit-30-30', 'HIIT 30-30', 'hiit', 'hiit', 30, 10), rest: 30 },
    // 有酸素: 距離(km), 時間(秒), 距離の刻み
    E('running', 'ランニング', 'cardio', 'cardio', 5, 1800, 0.5),
    E('walking', 'ウォーキング', 'cardio', 'cardio', 3, 1800, 0.5),
  ];
}

/* データの形
 *   exercises: メニュー。u は最終更新時刻（ミリ秒）
 *              part=メインのカテゴリ（色や並びに使う）、parts=関わるカテゴリすべて（part を含む）
 *              restSec=セット間の休憩（秒）。0 なら設定の標準の休憩時間を使う
 *   sets:      記録。{ id, exId, date:'YYYY-MM-DD', ts, weight, reps, u }
 *              weight / reps の意味は記録タイプで変わる:
 *                weight … 重量(kg) / 回数      body … (未使用) / 回数     time … (未使用) / 秒数
 *                hiit   … 高強度の秒数 / やった本数      cardio … 距離(km) / 時間(秒)
 *              HIIT で目標回数を決めてタイマーを使ったときだけ、次の 2 つも入る
 *                rounds … 1本ごとにやった回数の配列（例: [12, 12, 11, 10]）   target … 1本あたりの目標回数
 *   deleted:   削除した記録・メニューの id と削除時刻。同期のとき「他の端末でも消す」ために残す
 *   epoch:     「全削除」「バックアップから復元」をした時刻。新しいほうが丸ごと優先される
 */
function defaultState() {
  return {
    version: DATA_VERSION,
    epoch: 0,
    exercises: seedExercises(),
    sets: [],
    // からだの記録（1日1件）。{ id:'b-日付', date, weight(体重kg), fat(体脂肪率%), muscle(筋肉量kg), waist(ウエストcm), u }
    // 体重以外は任意で、未入力は 0
    body: [],
    deleted: { sets: {}, exercises: {}, body: {} },
    settings: { restSec: 90, restAuto: true, sound: true, loud: true, height: 0, goalWeight: 0, u: 0 }, // height=身長(cm)、goalWeight=目標体重(kg)。未入力は0
  };
}

// 外部から来たデータ（読み込み・インポート）を安全な形に整える
function normalize(raw) {
  if (!raw || !Array.isArray(raw.exercises) || !Array.isArray(raw.sets)) return null;
  const num = (v, d = 0) => (Number.isFinite(+v) ? +v : d);
  const del = raw.deleted || {};
  const validPart = (p) => PARTS.some((x) => x.id === p);
  const exercises = raw.exercises.filter((e) => e && e.id && e.name).map((e) => {
    // 古い版のデータの初期メニューには、新しく決めた部位と休憩時間を入れる
    const extra = num(raw.version, 1) < 6 && String(e.id).startsWith('seed-') ? SEED_EXTRA[String(e.id).slice(5)] || {} : {};
    const main = validPart(e.part) ? e.part : 'other';
    const parts = [...new Set([main, ...(Array.isArray(e.parts) ? e.parts : extra.parts || []).filter(validPart)])];
    return {
    id: String(e.id),
    name: String(e.name).slice(0, 40),
    part: main,
    parts,
    restSec: Math.min(900, Math.max(0, num(e.restSec != null ? e.restSec : extra.restSec))),
    kind: KINDS[e.kind] ? e.kind : 'weight',
    step: num(e.step, 2.5) > 0 ? num(e.step, 2.5) : 2.5,
    defWeight: Math.max(0, num(e.defWeight)),
    defReps: Math.max(1, num(e.defReps, 10)),
    archived: !!e.archived,
    rest: Math.max(0, num(e.rest, 10)), // HIIT のインターバル秒数
    prep: Math.min(600, Math.max(0, num(e.prep, 10))), // HIIT の開始前の準備秒数
    u: num(e.u),
    };
  });
  // 古い版のデータには、あとから追加した初期メニュー（HIIT・有酸素）を足す。自分で消したものは足さない
  if (num(raw.version, 1) < 2) {
    for (const e of seedExercises().filter((x) => x.kind === 'hiit' || x.kind === 'cardio')) {
      if (!exercises.some((x) => x.id === e.id) && !(del.exercises || {})[e.id]) exercises.push({ rest: 10, ...e });
    }
  }
  const ids = new Set(exercises.map((e) => e.id));
  const sets = raw.sets
    .filter((s) => s && ids.has(String(s.exId)) && /^\d{4}-\d{2}-\d{2}$/.test(s.date))
    .map((s) => ({
      id: String(s.id || uid()), exId: String(s.exId), date: s.date, ts: num(s.ts, Date.now()),
      weight: Math.max(0, num(s.weight)), reps: Math.max(0, num(s.reps)), u: num(s.u, num(s.ts)),
      // HIIT の 1本ごとの回数（ある記録だけ）
      ...(Array.isArray(s.rounds) && s.rounds.length
        ? { rounds: s.rounds.slice(0, 200).map((r) => Math.max(0, Math.round(num(r)))), target: Math.max(0, Math.round(num(s.target))) } : {}),
    }))
    .sort((a, b) => a.ts - b.ts || (a.id < b.id ? -1 : 1));
  const tomb = (m) => Object.fromEntries(Object.entries(m && typeof m === 'object' ? m : {})
    .map(([k, v]) => [k, num(v)]).sort((a, b) => (a[0] < b[0] ? -1 : 1)));
  const body = (Array.isArray(raw.body) ? raw.body : [])
    .filter((b) => b && /^\d{4}-\d{2}-\d{2}$/.test(b.date) && num(b.weight) > 0)
    .map((b) => ({ id: 'b-' + b.date, date: b.date, weight: num(b.weight), fat: Math.min(80, Math.max(0, num(b.fat))),
      muscle: Math.min(200, Math.max(0, num(b.muscle))), waist: Math.min(300, Math.max(0, num(b.waist))), u: num(b.u) }))
    .sort((a, b) => (a.date < b.date ? -1 : 1))
    .filter((b, i, arr) => i === arr.length - 1 || arr[i + 1].date !== b.date); // 同じ日が重なっていたら1件に
  const st = raw.settings || {};
  return {
    version: DATA_VERSION, epoch: num(raw.epoch), exercises, sets,
    body,
    deleted: { sets: tomb(del.sets), exercises: tomb(del.exercises), body: tomb(del.body) },
    settings: {
      restSec: Math.min(600, Math.max(10, num(st.restSec, 90))),
      restAuto: st.restAuto !== false,
      sound: st.sound !== false,
      loud: st.loud !== false, // HIIT タイマー中は消音モードでも鳴らす
      height: Math.min(260, Math.max(0, num(st.height))),
      goalWeight: Math.min(300, Math.max(0, num(st.goalWeight))),
      u: num(st.u),
    },
  };
}

function load() {
  try {
    const s = normalize(JSON.parse(localStorage.getItem(STORE_KEY)));
    if (s) return s;
  } catch (_) { /* 壊れていたら初期状態から */ }
  return defaultState();
}

let state = load();
function save(fromSync) {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); }
  catch (_) { toast('保存に失敗しました（端末の空き容量を確認してください）'); }
  if (!fromSync) scheduleSync(); // 変更があったら少し待ってから他の端末へ送る
}

// 削除は「消した」という印（deleted）を残す。そうしないと同期で他の端末から復活してしまう
function removeSet(id) {
  state.sets = state.sets.filter((x) => x.id !== id);
  state.deleted.sets[id] = Date.now();
}
function removeBody(id) {
  state.body = state.body.filter((b) => b.id !== id);
  state.deleted.body[id] = Date.now();
}
function removeExercise(id) {
  for (const s of state.sets) if (s.exId === id) state.deleted.sets[s.id] = Date.now();
  state.sets = state.sets.filter((s) => s.exId !== id);
  state.exercises = state.exercises.filter((e) => e.id !== id);
  state.deleted.exercises[id] = Date.now();
}

/* ───────────── 2. 計算 ───────────── */

const pad2 = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const parseYmd = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const today = () => ymd(new Date());
const addDays = (s, n) => { const d = parseYmd(s); d.setDate(d.getDate() + n); return ymd(d); };
const WD = ['日', '月', '火', '水', '木', '金', '土'];
const md = (s) => { const d = parseYmd(s); return `${d.getMonth() + 1}/${d.getDate()}`; };
const mdw = (s) => { const d = parseYmd(s); return `${d.getMonth() + 1}月${d.getDate()}日（${WD[d.getDay()]}）`; };
// その日を含む週の月曜日
const weekStart = (s) => { const d = parseYmd(s); return addDays(s, -((d.getDay() + 6) % 7)); };

const fmtNum = (n) => (Math.round(n * 10) / 10).toLocaleString('ja-JP');
const exById = (id) => state.exercises.find((e) => e.id === id);
const setsOf = (exId) => state.sets.filter((s) => s.exId === exId).sort((a, b) => a.ts - b.ts);
const setsOn = (date) => state.sets.filter((s) => s.date === date).sort((a, b) => a.ts - b.ts);

// 推定1RM（Epley式）: 1回だけ挙げられる重さの目安
const est1RM = (w, r) => (r <= 1 ? w : w * (1 + r / 30));
// その種目での「強さ」の指標（グラフや自己ベスト判定に使う）
// 距離を使わない有酸素メニュー（最初の距離が 0）は、時間で比べる
const timeOnly = (ex) => ex.kind === 'cardio' && !(ex.defWeight > 0);
// その種目での「強さ」の指標（グラフや自己ベスト判定に使う）
function score(ex, s) {
  if (ex.kind === 'weight') return est1RM(s.weight, s.reps);
  if (ex.kind === 'hiit') return s.reps * s.weight;            // 高強度の合計秒数
  if (ex.kind === 'cardio') return timeOnly(ex) ? s.reps / 60 : s.weight; // 分 または km
  return s.reps;
}
const scoreLabel = (ex) => ({ weight: '推定1RM', time: '最長時間', hiit: '高強度の合計', cardio: timeOnly(ex) ? '最長時間' : '最長距離' }[ex.kind] || '最高回数');
const scoreUnit = (ex) => ({ weight: 'kg', time: '秒', hiit: '秒', cardio: timeOnly(ex) ? '分' : 'km' }[ex.kind] || '回');
const volume = (ex, s) => (ex && ex.kind === 'weight' ? s.weight * s.reps : 0);
const fmtMin = (sec) => `${fmtNum(sec / 60)}分`;
// 1km あたりのペース（例: 5'36"/km）
function pace(km, sec) {
  if (!(km > 0) || !(sec > 0)) return '';
  const p = Math.round(sec / km);
  return `${Math.floor(p / 60)}'${pad2(p % 60)}"/km`;
}

function fmtSet(ex, s) {
  if (ex.kind === 'weight') return `${fmtNum(s.weight)}kg × ${s.reps}`;
  if (ex.kind === 'time') return `${s.reps}秒`;
  if (ex.kind === 'hiit') return `${s.reps}本 × ${fmtNum(s.weight)}秒` + (s.rounds ? `・計${sumReps(s.rounds)}回` : '');
  if (ex.kind === 'cardio') return s.weight > 0 ? `${fmtNum(s.weight)}km・${fmtMin(s.reps)}` : fmtMin(s.reps);
  return `${s.reps}回`;
}

const sumReps = (arr) => arr.reduce((a, r) => a + r, 0);
// HIIT: 1本ごとの回数を記録した、いちばん新しい回（beforeTs より前）。比較と「今日の目安」に使う
function lastRounds(exId, beforeTs = Infinity) {
  const list = setsOf(exId).filter((s) => s.rounds && s.rounds.length && s.ts < beforeTs);
  return list.length ? list[list.length - 1] : null;
}

// 指定日より前で、いちばん最近その種目をやった日のセット一覧
function lastSession(exId, beforeDate) {
  const prev = setsOf(exId).filter((s) => s.date < beforeDate);
  if (!prev.length) return null;
  const date = prev[prev.length - 1].date;
  return { date, sets: prev.filter((s) => s.date === date) };
}

function workoutDates() { return [...new Set(state.sets.map((s) => s.date))].sort(); }

// 「週に1回以上トレーニングした週」が何週続いているか
function weekStreak() {
  const weeks = new Set(state.sets.map((s) => weekStart(s.date)));
  let w = weekStart(today());
  if (!weeks.has(w)) w = addDays(w, -7); // 今週まだでも、先週までの継続は途切れていない扱い
  let n = 0;
  while (weeks.has(w)) { n++; w = addDays(w, -7); }
  return n;
}

/* ───────────── 3. 画面部品 ───────────── */

// DOM 要素を作る小道具。h('div', {class:'x', onclick:fn}, 子要素...)
// 文字列は必ずテキストとして入るので、メニュー名に記号が入っても安全。
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'style') el.style.cssText = v;
    else if (k === 'html') el.innerHTML = v; // アプリ内に書いた固定のアイコン用。ユーザー入力には使わない
    else if (k in el && k !== 'list') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid == null || kid === false) continue;
    el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

const ICON = {
  log: '<svg viewBox="0 0 24 24"><path d="M6.5 6.5v11M17.5 6.5v11M3 9.5v5M21 9.5v5M6.5 12h11"/></svg>',
  history: '<svg viewBox="0 0 24 24"><rect x="3.5" y="5" width="17" height="15.5" rx="3"/><path d="M3.5 10h17M8 3v4M16 3v4"/></svg>',
  stats: '<svg viewBox="0 0 24 24"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/></svg>',
  body: '<svg viewBox="0 0 24 24"><circle cx="12" cy="7" r="3.2"/><path d="M5 20.5c0-4.2 3-6.8 7-6.8s7 2.6 7 6.8"/></svg>',
  menu: '<svg viewBox="0 0 24 24"><path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r="1"/><circle cx="4.5" cy="12" r="1"/><circle cx="4.5" cy="18" r="1"/></svg>',
  close: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  edit: '<svg viewBox="0 0 24 24"><path d="M4 20h4L19 9a2.8 2.8 0 00-4-4L4 16v4zM13.5 6.5l4 4"/></svg>',
  chevL: '<svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg>',
  chevR: '<svg viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></svg>',
  plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
  trophy: '<svg viewBox="0 0 24 24"><path d="M8 4h8v5a4 4 0 01-8 0V4zM8 6H4.5a3.5 3.5 0 003.7 3.5M16 6h3.5a3.5 3.5 0 01-3.7 3.5M12 13v4M8.5 20h7M10 17h4"/></svg>',
};
// 配列や false を含んでいてもそのまま中身を差し替えられるようにする
const setKids = (el, ...kids) => el.replaceChildren(...h('div', {}, ...kids).childNodes);
const icon = (name) => h('span', { class: 'ic', html: ICON[name], 'aria-hidden': 'true' });
const partDot = (part) => h('i', { class: 'dot', style: `background:var(--p-${part})` });
const exParts = (ex) => (ex.parts && ex.parts.length ? ex.parts : [ex.part]);
// 「● 背中・● 脚」のような、メニューのカテゴリ表示
const partsLabel = (ex) => [h('span', { class: 'dots' }, exParts(ex).map(partDot)), exParts(ex).map(partName).join('・')];
// そのメニューのセット間の休憩（秒）。メニューで決めていなければ、設定の標準の時間
const restFor = (ex) => (ex.restSec > 0 ? ex.restSec : state.settings.restSec);
const fmtRest = (sec) => (sec < 60 ? `${sec}秒` : sec % 60 ? `${Math.floor(sec / 60)}分${sec % 60}秒` : `${sec / 60}分`);

let toastTimer;
// action: { label, run } を渡すと、「元に戻す」のようなボタンが付く
function toast(msg, kind, action) {
  const el = document.getElementById('toast');
  el.replaceChildren(kind === 'pr' ? icon('trophy') : '', h('span', {}, msg),
    action && h('button', { type: 'button', class: 'toast-act', onclick: () => { el.className = ''; action.run(); } }, action.label));
  el.className = 'show' + (kind ? ' ' + kind : '') + (action ? ' has-act' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.className = ''; }, action ? 4500 : kind === 'pr' ? 3600 : 2200);
}

// ダイアログ。actions: [{label, kind:'primary'|'danger'|'', run:()=>false で閉じない}]
function openDialog(title, body, actions) {
  const dlg = document.getElementById('dlg');
  const close = () => dlg.close();
  dlg.replaceChildren(
    h('form', { method: 'dialog', class: 'dlg', onsubmit: (e) => e.preventDefault() },
      h('h2', {}, title),
      h('div', { class: 'dlg-body' }, body),
      h('div', { class: 'dlg-actions' },
        actions.map((a) => h('button', {
          type: 'button', class: 'btn ' + (a.kind || ''),
          onclick: () => { if (a.run && a.run() === false) return; close(); },
        }, a.label)))));
  dlg.onclick = (e) => { if (e.target === dlg) close(); }; // 外側タップで閉じる
  if (!dlg.open) dlg.showModal();
}
const confirmDialog = (title, text, okLabel, run) => openDialog(title, h('p', {}, text), [
  { label: 'キャンセル' }, { label: okLabel, kind: 'danger', run },
]);

/* 休憩タイマー（セット間インターバル）。終了時刻を持つので、画面を離れて戻ってもずれない */
const rest = { end: 0, total: 0, tick: null };
let audioCtx = null;

// 消音モードでも合図音を鳴らすかどうかを iOS に伝える（対応している iOS のみ）。
// 'playback' にすると消音モードでも鳴るが、ほかのアプリの音楽は止まる。'auto' は通常どおり
function setLoudAudio(on) {
  try { if (navigator.audioSession) navigator.audioSession.type = on ? 'playback' : 'auto'; } catch (_) { /* 非対応 */ }
}
function unlockAudio() { // iOS は「タップ中」に一度音の準備をしないと鳴らせない
  if (!state.settings.sound) return;
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
  } catch (_) { audioCtx = null; }
}
// 音を鳴らす。notes = [[開始(秒後), 高さ(Hz), 長さ(秒), 音量(0〜1)], ...]
function tones(notes) {
  if (!state.settings.sound || !audioCtx) return;
  for (const [t, freq, dur = 0.18, vol = 0.3] of notes) {
    const o = audioCtx.createOscillator(), g = audioCtx.createGain();
    o.frequency.value = freq;
    g.gain.setValueAtTime(0.0001, audioCtx.currentTime + t);
    g.gain.exponentialRampToValueAtTime(vol, audioCtx.currentTime + t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + t + dur);
    o.connect(g).connect(audioCtx.destination);
    o.start(audioCtx.currentTime + t); o.stop(audioCtx.currentTime + t + dur + 0.02);
  }
}
const beep = () => tones([[0, 880], [0.22, 880], [0.44, 1320]]);
function startRest(sec) {
  rest.total = sec; rest.end = Date.now() + sec * 1000;
  clearInterval(rest.tick);
  rest.tick = setInterval(drawRest, 250);
  drawRest();
}
function stopRest() { clearInterval(rest.tick); rest.end = 0; document.getElementById('rest').hidden = true; }
function drawRest() {
  const el = document.getElementById('rest');
  const left = Math.ceil((rest.end - Date.now()) / 1000);
  if (left <= 0) {
    if (rest.end && Date.now() - rest.end < 3000) { beep(); toast('休憩おわり。次のセットへ！'); }
    return stopRest();
  }
  el.hidden = false;
  el.style.setProperty('--pct', `${Math.max(0, Math.min(100, (left / rest.total) * 100))}%`);
  const time = `${Math.floor(left / 60)}:${pad2(left % 60)}`;
  if (!el.firstChild) {
    el.append(
      h('span', { class: 'rest-label' }, '休憩'),
      h('strong', { class: 'rest-time' }, time),
      h('button', { class: 'chip', type: 'button', onclick: () => { rest.end += 30000; rest.total += 30; drawRest(); } }, '+30秒'),
      h('button', { class: 'chip', type: 'button', onclick: stopRest }, 'スキップ'));
  } else el.querySelector('.rest-time').textContent = time;
}

/* ───────────── HIIT タイマー ─────────────
 * 準備(5秒) →［高強度 → インターバル］× 本数 → 完了。
 * 「この時刻に終わる」という終了時刻で管理するので、画面を離れて戻ってもずれない。
 */
const hiit = { on: false };
let wakeLock = null;
const fmtDur = (sec) => { sec = Math.max(0, Math.round(sec)); return `${Math.floor(sec / 60)}:${pad2(sec % 60)}`; };
const hiitTotal = (rounds, work, restSec) => rounds * work + Math.max(0, rounds - 1) * restSec;

async function keepAwake() { // タイマー中は画面が消えないようにする（対応端末のみ）
  try { if ('wakeLock' in navigator) wakeLock = await navigator.wakeLock.request('screen'); } catch (_) { /* 非対応なら何もしない */ }
}

function startHiit() {
  const ex = exById(ui.exId);
  if (!ex) return;
  const rounds = Math.round(ui.reps), work = Math.round(ui.weight), restSec = Math.round(ui.interval || 0), prep = Math.max(0, Math.round(ui.prep || 0));
  if (!(rounds > 0 && work > 0)) return toast('本数と高強度の秒数を入力してください');
  const target = Math.max(0, Math.round(ui.target || 0)); // 1本あたりの目標回数。0 なら回数は記録しない
  const prev = target > 0 ? lastRounds(ex.id) : null;
  setLoudAudio(state.settings.sound && state.settings.loud); // 音の準備より先に伝える
  unlockAudio(); stopRest();
  Object.assign(hiit, {
    on: true, exId: ex.id, name: ex.name, date: ui.date, rounds, work, rest: restSec,
    phase: 'ready', dur: prep, end: Date.now() + prep * 1000, done: 0, paused: false, left: 0, lastSec: -1, startedAt: Date.now(),
    // 1本ごとの回数。何も押さなければ「目標どおりできた」として記録する
    target, reps: Array(rounds).fill(target), prev: prev ? prev.rounds : null, custom: false, pick: -1,
  });
  keepAwake();
  buildHiit();
  clearInterval(hiit.tick);
  hiit.tick = setInterval(tickHiit, 100);
  tickHiit(); // 準備 0 秒ならすぐ 1 本目に入る
}

function setPhase(phase, dur, from) { hiit.phase = phase; hiit.dur = dur; hiit.end = from + dur * 1000; hiit.lastSec = -1; hiit.custom = false; }
// 次の段階へ。from は「前の段階が終わった時刻」
function advanceHiit(from) {
  if (hiit.phase === 'ready' || hiit.phase === 'rest') return setPhase('work', hiit.work, from);
  hiit.done++; // 高強度を1本やり終えた
  if (hiit.done >= hiit.rounds) return finishHiit();
  if (hiit.rest > 0) return setPhase('rest', hiit.rest, from);
  return setPhase('work', hiit.work, from);
}
function cueHiit() {
  if (hiit.phase === 'work') tones([[0, 1320, 0.55, 0.6]]);
  else if (hiit.phase === 'rest') tones([[0, 520, 0.55, 0.6]]);
  else if (hiit.phase === 'done') tones([[0, 880], [0.2, 1100], [0.4, 1320, 0.5]]);
}
function finishHiit() {
  hiit.phase = 'done'; hiit.elapsed = Math.round((Date.now() - hiit.startedAt) / 1000);
  clearInterval(hiit.tick);
}
// いまの段階のあとに残っている時間（秒）
function hiitRemaining(leftSec) {
  const toGo = hiit.rounds - hiit.done; // まだ終わっていない高強度の本数（実行中を含む）
  if (hiit.phase === 'ready') return leftSec + hiitTotal(hiit.rounds, hiit.work, hiit.rest);
  if (hiit.phase === 'work') return leftSec + (toGo - 1) * (hiit.work + hiit.rest);
  return leftSec + toGo * hiit.work + (toGo - 1) * hiit.rest;
}

function tickHiit() {
  if (!hiit.on || hiit.paused || hiit.phase === 'done') return;
  const before = hiit.phase + hiit.done;
  let guard = 0;
  while (hiit.phase !== 'done' && Date.now() >= hiit.end && guard++ < 1000) advanceHiit(hiit.end);
  if (hiit.phase + hiit.done !== before) { cueHiit(); buildHiit(); }
  if (hiit.phase === 'done') return;
  const leftMs = hiit.end - Date.now(), sec = Math.ceil(leftMs / 1000);
  if (sec !== hiit.lastSec) {
    hiit.lastSec = sec;
    const num = document.getElementById('hiit-num');
    num.textContent = sec >= 60 ? fmtDur(sec) : sec;
    const counting = sec <= 3 && sec >= 1;
    document.getElementById('hiit').classList.toggle('count', counting);
    if (counting) { // 残り 3・2・1 は、音＋数字が弾む＋輪が広がる
      tones([[0, 880, 0.16, 0.5]]);
      replay(num, 'pop'); replay(document.getElementById('hiit-ring'), 'go');
    }
    document.getElementById('hiit-left').textContent = `残り ${fmtDur(hiitRemaining(sec))}`;
  }
  document.getElementById('hiit-bar').style.width = `${Math.min(100, (1 - leftMs / (hiit.dur * 1000)) * 100)}%`;
}

// CSS アニメーションを最初からもう一度再生する
function replay(el, cls) { el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls); }

function buildHiit() {
  const el = document.getElementById('hiit');
  el.hidden = false;
  el.className = `ph-${hiit.phase}` + (hiit.paused ? ' paused' : '') + (hiit.target > 0 ? ' has-reps' : '');
  if (hiit.phase === 'done' && hiit.target > 0) return buildHiitResult(el);
  if (hiit.phase === 'done') {
    const full = hiit.done >= hiit.rounds;
    return setKids(el,
      h('div', { class: 'hiit-main' },
        h('div', { class: 'hiit-trophy' }, icon('trophy')),
        h('div', { class: 'hiit-title' }, full ? 'おつかれさま！' : '途中で終了'),
        h('div', { class: 'hiit-sum' }, `${hiit.done}本 × ${hiit.work}秒`),
        h('div', { class: 'hiit-sub' }, `高強度 合計 ${fmtDur(hiit.done * hiit.work)}・所要 ${fmtDur(hiit.elapsed)}`)),
      h('div', { class: 'hiit-ctrl col' },
        h('button', { type: 'button', class: 'btn primary big', onclick: () => closeHiit(true) }, '記録して閉じる'),
        h('button', { type: 'button', class: 'btn ghost wide', onclick: () => closeHiit(false) }, '記録しない')));
  }
  const label = { ready: ['READY', '準備'], work: ['HIGH', '全力！'], rest: ['REST', '休憩'] }[hiit.phase];
  const round = Math.min(hiit.rounds, hiit.done + 1);
  const next = hiit.phase === 'work'
    ? (hiit.done + 1 >= hiit.rounds ? '次: 完了' : hiit.rest > 0 ? `次: 休憩 ${hiit.rest}秒` : `次: 高強度 ${hiit.work}秒`)
    : `次: 高強度 ${hiit.work}秒`;
  setKids(el,
    h('div', { class: 'hiit-top' },
      h('span', { class: 'hiit-name' }, hiit.name),
      h('button', { type: 'button', class: 'btn ghost', onclick: stopHiit }, '終了')),
    h('div', { class: 'hiit-main' },
      h('div', { class: 'hiit-label' }, label[0], h('small', {}, label[1])),
      h('div', { class: 'hiit-numwrap' }, h('i', { id: 'hiit-ring', class: 'hiit-ring' }), h('div', { id: 'hiit-num', class: 'hiit-num' }, '')),
      h('div', { class: 'hiit-round' }, hiit.phase === 'ready' ? `全 ${hiit.rounds} 本` : `${round} / ${hiit.rounds} 本目`,
        hiit.target > 0 && hiit.phase !== 'rest' && h('small', {}, `目標 ${hiit.target}回`)),
      h('div', { class: 'hiit-track' }, h('i', { id: 'hiit-bar' })),
      h('div', { class: 'hiit-next' }, h('span', {}, next), h('span', { id: 'hiit-left' }, '')),
      // 休憩中に、いま終わった 1 本の回数を記録する（目標どおりなら何も押さなくてよい）
      hiit.phase === 'rest' && hiit.target > 0 && roundEntry(hiit.done - 1)),
    h('div', { class: 'hiit-ctrl' },
      h('button', { type: 'button', class: 'btn', onclick: pauseHiit }, hiit.paused ? '再開' : '一時停止'),
      h('button', { type: 'button', class: 'btn', onclick: () => { if (hiit.paused) pauseHiit(); hiit.end = Date.now(); tickHiit(); } }, 'スキップ')));
  hiit.lastSec = -1;
  if (hiit.paused) { // 止めている間も数字を出しておく
    const sec = Math.ceil(hiit.left / 1000);
    document.getElementById('hiit-num').textContent = sec >= 60 ? fmtDur(sec) : sec;
    document.getElementById('hiit-left').textContent = `残り ${fmtDur(hiitRemaining(sec))}`;
    document.getElementById('hiit-bar').style.width = `${(1 - hiit.left / (hiit.dur * 1000)) * 100}%`;
  }
}

/* ── HIIT: 1本ごとの回数 ── */

// i 本目の回数を変える。画面全体は作り直さず、入力欄だけ差し替える（タイマーの表示を乱さないため）
function setRound(i, v) {
  hiit.reps[i] = Math.max(0, Math.min(999, Math.round(v)));
  if (hiit.phase === 'done') return buildHiit(); // 結果画面は合計やグラフも変わるので作り直す
  const old = document.getElementById('hiit-entry');
  if (old) old.replaceWith(roundEntry(i));
}

// 回数の入力欄。「目標どおり」が最初から選ばれていて、足りなかったときだけ −1〜−3 を 1 回押す
function roundEntry(i) {
  const t = hiit.target, v = hiit.reps[i], prev = hiit.prev && hiit.prev[i];
  const chip = (label, val) => h('button', {
    type: 'button', class: 'chip' + (!hiit.custom && v === val ? ' on' : ''),
    onclick: () => { hiit.custom = false; setRound(i, val); },
  }, label);
  return h('div', { id: 'hiit-entry', class: 'hiit-entry' },
    h('div', { class: 'hiit-entry-head' },
      h('span', {}, `${i + 1}本目の回数`),
      prev != null && h('span', { class: 'hiit-entry-prev' }, `前回 ${prev}回`)),
    h('div', { class: 'hiit-entry-val' },
      hiit.custom && h('button', { type: 'button', class: 'round', 'aria-label': '1回減らす', onclick: () => setRound(i, v - 1) }, '−'),
      h('b', {}, v), h('small', {}, '回'),
      hiit.custom && h('button', { type: 'button', class: 'round', 'aria-label': '1回増やす', onclick: () => setRound(i, v + 1) }, '+')),
    h('div', { class: 'hiit-entry-note' }, v >= t ? (v > t ? `目標 ${t}回 を超えました` : '目標達成（このままで OK）') : `目標 ${t}回 まで あと${t - v}回`),
    h('div', { class: 'chips center hiit-entry-chips' },
      chip('目標どおり', t), chip('−1', Math.max(0, t - 1)), chip('−2', Math.max(0, t - 2)), chip('−3', Math.max(0, t - 3)),
      h('button', {
        type: 'button', class: 'chip' + (hiit.custom ? ' on' : ''),
        onclick: () => { hiit.custom = !hiit.custom; setRound(i, v); },
      }, '数を直す')));
}

// 終わったあとの結果画面: 合計回数と前回との差、1本ごとの棒グラフ（今回と前回）
function buildHiitResult(el) {
  const full = hiit.done >= hiit.rounds;
  const now = hiit.reps.slice(0, hiit.done), prev = hiit.prev;
  const total = sumReps(now);
  const diff = prev ? total - sumReps(prev) : null;
  const n = Math.max(now.length, prev ? prev.length : 0);
  const max = Math.max(1, hiit.target, ...now, ...(prev || []));
  if (hiit.pick < 0 || hiit.pick >= now.length) hiit.pick = now.length - 1; // 最初は最後の 1 本（休憩がないので、ここで直す）
  const pct = (v) => `${(v / max) * 100}%`;
  setKids(el,
    h('div', { class: 'hiit-main result' },
      h('div', { class: 'hiit-result' },
        h('div', { class: 'hiit-title' }, full ? 'おつかれさま！' : '途中で終了'),
        h('div', { class: 'hiit-sum' }, `合計 ${total}`, h('small', {}, '回')),
        h('div', { class: 'hiit-diff' + (diff > 0 ? ' up' : diff < 0 ? ' down' : '') },
          diff == null ? 'はじめての回数の記録です' : diff === 0 ? '前回と同じ' : `前回より ${diff > 0 ? '+' : '−'}${Math.abs(diff)}回`),
        h('div', { class: 'hiit-sub' }, `${hiit.done}本 × ${hiit.work}秒・目標 ${hiit.target}回・所要 ${fmtDur(hiit.elapsed)}`),
        h('div', { class: 'hiit-bars' },
          h('div', { class: 'hiit-bars-plot' },
            h('i', { class: 'hiit-bars-target', style: `bottom:${pct(hiit.target)}` }, h('span', {}, `目標 ${hiit.target}`)),
            Array.from({ length: n }, (_, i) => h('button', {
              type: 'button', class: 'hiit-bar-col' + (i === hiit.pick ? ' on' : ''), disabled: i >= now.length,
              'aria-label': `${i + 1}本目 今回${now[i] != null ? now[i] + '回' : 'なし'}${prev && prev[i] != null ? `・前回${prev[i]}回` : ''}`,
              onclick: () => { hiit.pick = i; hiit.custom = false; buildHiit(); },
            },
              h('span', { class: 'hiit-bar-v' }, now[i] != null ? now[i] : ''),
              h('span', { class: 'hiit-bar-pair' },
                prev && h('i', { class: 'prev', style: `height:${pct(prev[i] || 0)}` }),
                h('i', { class: 'now' + (now[i] < hiit.target ? ' short' : ''), style: `height:${pct(now[i] || 0)}` }))))),
          h('div', { class: 'hiit-bars-x' }, Array.from({ length: n }, (_, i) => h('span', {}, i + 1))),
          h('div', { class: 'hiit-bars-legend' },
            h('span', {}, h('i', { class: 'now' }), '今回'), prev && h('span', {}, h('i', { class: 'prev' }), '前回'),
            h('span', { class: 'muted' }, '棒をタップすると直せます'))),
        now.length > 0 && roundEntry(hiit.pick))),
    h('div', { class: 'hiit-ctrl col' },
      h('button', { type: 'button', class: 'btn primary big', onclick: () => closeHiit(true) }, '記録して閉じる'),
      h('button', { type: 'button', class: 'btn ghost wide', onclick: () => closeHiit(false) }, '記録しない')));
}

function pauseHiit() {
  if (hiit.paused) { hiit.paused = false; hiit.end = Date.now() + hiit.left; } else { hiit.paused = true; hiit.left = Math.max(0, hiit.end - Date.now()); }
  buildHiit();
}
function stopHiit() {
  if (hiit.done > 0) { finishHiit(); buildHiit(); } else closeHiit(false); // 1本もやっていなければそのまま閉じる
}
function closeHiit(record) {
  clearInterval(hiit.tick);
  hiit.on = false;
  setLoudAudio(false);
  if (wakeLock) { wakeLock.release().catch(() => {}); wakeLock = null; }
  document.getElementById('hiit').hidden = true;
  if (record && hiit.done > 0 && exById(hiit.exId)) {
    const now = Date.now();
    const s = { id: uid(), exId: hiit.exId, date: hiit.date, ts: now, weight: hiit.work, reps: hiit.done, u: now };
    if (hiit.target > 0) { s.rounds = hiit.reps.slice(0, hiit.done); s.target = hiit.target; }
    state.sets.push(s);
    save();
    toast(`${fmtSet(exById(hiit.exId), s)} を記録しました`);
  }
  render();
}

/* ───────────── 端末間の同期（GitHub Gist） ─────────────
 * しくみ
 *   ・自分の GitHub アカウントの「非公開 Gist」（小さなファイル置き場）に、記録データを1ファイルで置く
 *   ・各端末は「Gist を読む → 手元のデータと混ぜる（マージ）→ 違いがあれば書き戻す」を行う
 *   ・混ぜ方は記録1件ごと。両方の端末で別々に記録しても、どちらも残る
 * トークン（合言葉）はこの端末の中にだけ保存し、バックアップや Gist には含めない。
 */
const SYNC_KEY = 'kintore-log.sync';
const SYNC_FILE = 'kintore-log.json';
const GH_API = 'https://api.github.com';

function loadSyncCfg() {
  try { const c = JSON.parse(localStorage.getItem(SYNC_KEY)); if (c && c.token) return c; } catch (_) { /* 未設定 */ }
  return null;
}
let syncCfg = loadSyncCfg(); // { token, gistId, last }
function saveSyncCfg() {
  if (syncCfg) localStorage.setItem(SYNC_KEY, JSON.stringify(syncCfg));
  else localStorage.removeItem(SYNC_KEY);
}
const sync = { busy: false, again: false, timer: null, error: '', status: 0 };

// 2つのデータを混ぜる。a=この端末、b=保管場所。どちらの端末で実行しても同じ結果になるように作る
function mergeData(a, b) {
  // 「全削除」や「復元」をした側（epoch が新しい側）は、混ぜずに丸ごと優先
  if (a.epoch !== b.epoch) return normalize(a.epoch > b.epoch ? a : b);
  const newer = (m1, m2) => {
    const out = { ...m1 };
    for (const [k, v] of Object.entries(m2)) out[k] = Math.max(out[k] || 0, v);
    return out;
  };
  const deleted = {
    sets: newer(a.deleted.sets, b.deleted.sets), exercises: newer(a.deleted.exercises, b.deleted.exercises),
    body: newer(a.deleted.body, b.deleted.body),
  };
  // id ごとに、更新時刻（u）が新しいほうを採用。並び順は保管場所の順を先に
  const pick = (listB, listA, tomb) => {
    const map = new Map();
    for (const item of [...listB, ...listA]) {
      const cur = map.get(item.id);
      if (!cur || item.u > cur.u) map.set(item.id, item);
    }
    for (const id of Object.keys(tomb)) map.delete(id);
    return map;
  };
  const exMap = pick(b.exercises, a.exercises, deleted.exercises);
  // 別々の端末で同じ名前のメニューを作っていたら、1つにまとめる
  const remap = {}, byName = new Map();
  for (const e of [...exMap.values()]) {
    const key = `${e.name}|${e.part}|${e.kind}`;
    if (byName.has(key)) { remap[e.id] = byName.get(key); exMap.delete(e.id); } else byName.set(key, e.id);
  }
  const sets = [...pick(b.sets, a.sets, deleted.sets).values()].map((s) => (remap[s.exId] ? { ...s, exId: remap[s.exId] } : s));
  return normalize({
    version: DATA_VERSION, epoch: a.epoch, exercises: [...exMap.values()], sets, deleted,
    // からだの記録は id が日付で決まるので、「消したあとに同じ日を入れ直した」場合は新しいほうを残す
    body: [...pick(b.body, a.body, {}).values()].filter((x) => !(deleted.body[x.id] >= x.u)),
    settings: a.settings.u >= b.settings.u ? a.settings : b.settings,
  });
}

async function gh(method, path, body) {
  const res = await fetch(GH_API + path, {
    method, cache: 'no-store',
    headers: {
      Authorization: `Bearer ${syncCfg.token}`, Accept: 'application/vnd.github+json',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) { const e = new Error(`HTTP ${res.status}`); e.status = res.status; throw e; }
  return res.json();
}

// 保管場所のデータを読む。まだ無ければ null
async function readRemote() {
  if (!syncCfg.gistId) {
    const list = await gh('GET', '/gists?per_page=100');
    const hit = list.find((g) => g.files && g.files[SYNC_FILE]);
    if (!hit) return null;
    syncCfg.gistId = hit.id; saveSyncCfg();
  }
  let gist;
  try { gist = await gh('GET', `/gists/${syncCfg.gistId}`); } catch (e) {
    if (e.status !== 404) throw e;
    syncCfg.gistId = null; saveSyncCfg(); // 保管場所が消されていた → 探し直す
    return readRemote();
  }
  const f = gist.files[SYNC_FILE];
  if (!f) return null;
  const text = f.truncated ? await (await fetch(f.raw_url, { cache: 'no-store' })).text() : f.content;
  let raw;
  try { raw = JSON.parse(text); } catch (_) { return null; }
  if (raw && raw.version > DATA_VERSION) { // 他の端末のほうがアプリが新しい。古いアプリで上書きして壊さないよう止める
    const e = new Error('app too old'); e.old = true; throw e;
  }
  return normalize(raw);
}

async function writeRemote(content) {
  const files = { [SYNC_FILE]: { content } };
  if (syncCfg.gistId) return gh('PATCH', `/gists/${syncCfg.gistId}`, { files });
  const gist = await gh('POST', '/gists', { description: '筋トレログ 同期データ（アプリが自動で更新します）', public: false, files });
  syncCfg.gistId = gist.id; saveSyncCfg();
  return gist;
}

function syncStatusText() {
  if (sync.busy) return '同期中…';
  if (sync.error) return sync.error;
  if (!syncCfg.last) return 'まだ同期していません';
  const d = new Date(syncCfg.last);
  const day = ymd(d) === today() ? '今日' : `${d.getMonth() + 1}/${d.getDate()}`;
  return `最終同期: ${day} ${d.getHours()}:${pad2(d.getMinutes())}`;
}
function drawSyncStatus() {
  const el = document.getElementById('sync-status');
  if (el && syncCfg) { el.textContent = syncStatusText(); el.classList.toggle('err', !!sync.error && !sync.busy); }
}

async function syncNow(manual) {
  if (!syncCfg) return;
  if (sync.busy) { sync.again = true; return; }
  clearTimeout(sync.timer);
  sync.busy = true; drawSyncStatus();
  try {
    const before = JSON.stringify(state);
    const remote = await readRemote();
    const merged = remote ? mergeData(normalize(state), remote) : normalize(state);
    const text = JSON.stringify(merged);
    if (!remote || text !== JSON.stringify(remote)) await writeRemote(text);
    if (JSON.stringify(state) !== before || document.getElementById('dlg').open) {
      sync.again = true; // 通信中に記録された／編集画面が開いている → 画面は触らず、あとでもう一度
    } else if (text !== JSON.stringify(normalize(state))) {
      state = merged; save(true); render(); // 他の端末の変更を取り込む
    }
    syncCfg.last = Date.now(); saveSyncCfg();
    sync.error = ''; sync.status = 200;
    if (manual) toast('同期しました');
  } catch (e) {
    sync.status = e.status || 0;
    sync.error = e.old ? 'アプリが古いため同期を止めています。アプリを閉じて開き直してください'
      : e.status === 401 ? 'GitHub がこのトークンを受け付けませんでした。文字列を最後までコピーできているか確認するか、作り直してください'
      : e.status === 403 || e.status === 404 ? 'トークンに Gist の権限がありません'
        : e.status ? `同期に失敗しました（${e.status}）` : 'オフライン（つながったら自動で同期します）';
    if (manual) toast(sync.error);
  } finally {
    sync.busy = false; drawSyncStatus();
    if (sync.again) { sync.again = false; sync.timer = setTimeout(() => syncNow(), 4000); }
  }
}
function scheduleSync() {
  if (!syncCfg) return;
  clearTimeout(sync.timer);
  sync.timer = setTimeout(() => syncNow(), 2500);
}

async function connectSync(token) {
  token = token.replace(/\s+/g, ''); // コピーのときに混ざった空白や改行を取り除く
  if (!token) return toast('トークンを貼り付けてください');
  if (!/^(ghp_|github_pat_)/.test(token)) return toast('GitHub のトークンではないようです。ghp_ で始まる文字列を貼り付けてください');
  syncCfg = { token, gistId: null, last: 0 };
  render();
  await syncNow(true);
  if (sync.error && sync.status) { syncCfg = null; sync.error = ''; } // 認証エラーなら設定を取り消す（オフラインなら残す）
  saveSyncCfg(); render();
}

/* ───────────── 4. 画面 ───────────── */

const ui = {
  tab: 'log',
  date: today(),      // 記録対象の日（通常は今日）
  interval: 10,       // HIIT のインターバル秒数（入力中）
  prep: 10,           // HIIT の開始前の準備秒数（入力中）
  target: 0,          // HIIT の 1本あたりの目標回数（入力中）。0 なら回数は記録しない
  part: 'all',        // 記録タブの部位フィルタ
  exId: null,         // 入力中の種目
  weight: 0, reps: 0, // 入力中の値
  month: today().slice(0, 7), day: today(), // 履歴タブ
  statMode: 'volume', statEx: null, pick: null, // 分析タブ
  bodyMetric: 'weight', bodyRange: 90,          // からだタブ（グラフの項目と期間）
};

const TABS = [['log', '記録'], ['history', '履歴'], ['stats', '分析'], ['body', 'からだ'], ['menu', 'メニュー']];

function render() {
  const y = window.scrollY;
  if (ui.exId && !exById(ui.exId)) ui.exId = null; // 同期で消えたメニューを開いたままにしない
  setKids(document.getElementById('nav'),
    h('div', { class: 'brand' }, h('img', { src: 'icons/icon-192.png', alt: '' })),
    TABS.map(([id, label]) => h('button', {
      type: 'button', class: 'tab' + (ui.tab === id ? ' on' : ''),
      'aria-current': ui.tab === id ? 'page' : null,
      onclick: () => { ui.tab = id; ui.exId = null; ui.pick = null; render(); window.scrollTo(0, 0); },
    }, icon(id), h('span', {}, label))));
  const view = { log: viewLog, history: viewHistory, stats: viewStats, body: viewBody, menu: viewMenu }[ui.tab]();
  document.getElementById('view').replaceChildren(view);
  const open = ui.tab === 'log' && !!ui.exId;
  // せり上がるアニメーションは「開いた瞬間」だけ。＋−を押すたびに動くとちらつくため
  document.body.classList.toggle('sheet-anim', open && !document.body.classList.contains('sheet-open'));
  document.body.classList.toggle('sheet-open', open);
  window.scrollTo(0, y);
}

/* ── 記録タブ ── */

function selectExercise(ex) {
  ui.exId = ex.id;
  ui.restEdit = false;
  const todays = setsOf(ex.id).filter((s) => s.date === ui.date);
  const last = lastSession(ex.id, ui.date);
  // 初期値: 今日すでにやっていれば直前のセット、なければ前回の1セット目、それもなければメニューの既定値
  const base = todays[todays.length - 1] || (last && last.sets[0]);
  ui.weight = base ? base.weight : ex.defWeight;
  ui.reps = base ? base.reps : ex.defReps;
  if (ex.kind === 'hiit') { // HIIT は毎回メニューで決めた内容から始める
    ui.weight = ex.defWeight; ui.reps = ex.defReps; ui.interval = ex.rest; ui.prep = ex.prep;
    const prev = lastRounds(ex.id);
    ui.target = prev ? prev.target : 0; // 目標回数は前回と同じから始める（上げるかどうかは「今日の目安」で提案）
  }
}

/* 今日の目安（重量アップの提案）
 * 前回の一番重いセットの重量で、すべてのセットが「目標の回数」以上できていたら、刻み 1 つぶん重くする。
 * 届かないセットがあれば同じ重量のまま。自重・秒数のメニューは、前回の最高から 1 回（5 秒）増やす。 */
function suggestion(ex) {
  if (ex.kind === 'hiit') return hiitSuggestion(ex);
  if (!['weight', 'body', 'time'].includes(ex.kind)) return null;
  const last = lastSession(ex.id, ui.date);
  if (!last) return null;
  const target = ex.defReps;
  if (ex.kind === 'weight') {
    const top = Math.max(...last.sets.map((s) => s.weight));
    if (!(top > 0)) return null;
    const hit = last.sets.filter((s) => s.weight === top).every((s) => s.reps >= target);
    return hit
      ? { weight: Math.round((top + ex.step) * 100) / 100, reps: target, up: true, why: `前回 ${fmtNum(top)}kg で全セット ${target}回以上できたので` }
      : { weight: top, reps: target, up: false, why: `前回 ${fmtNum(top)}kg で ${target}回に届かないセットがあったので、同じ重量で` };
  }
  const best = Math.max(...last.sets.map((s) => s.reps));
  const inc = ex.kind === 'time' ? 5 : 1;
  return { weight: 0, reps: best + inc, up: true, why: `前回の最高 ${fmtSet(ex, { reps: best })} から 1 段階アップ` };
}

/* HIIT の今日の目安: 前回すべての本で目標回数に届いていたら、目標を 1 回増やす。届かない本があれば同じ回数のまま */
function hiitSuggestion(ex) {
  const prev = lastRounds(ex.id);
  if (!prev || !(prev.target > 0)) return null;
  const t = prev.target, n = prev.rounds.length;
  return prev.rounds.every((r) => r >= t)
    ? { target: t + 1, up: true, why: `前回 全${n}本で ${t}回できたので` }
    : { target: t, up: false, why: `前回 ${t}回に届かない本があったので、同じ回数で` };
}

// values を渡すとその内容で記録する（「前回と同じ」ボタン用）。渡さなければ入力中の値
function recordSet(values) {
  const ex = exById(ui.exId);
  if (!ex) return;
  unlockAudio();
  if (values) { ui.weight = values.weight; ui.reps = values.reps; }
  const reps = Math.round(ui.reps), weight = ['weight', 'hiit', 'cardio'].includes(ex.kind) ? ui.weight : 0;
  if (!(reps > 0)) return toast({ time: '秒数', cardio: '時間', hiit: '本数' }[ex.kind] ? `${{ time: '秒数', cardio: '時間', hiit: '本数' }[ex.kind]}を入力してください` : '回数を入力してください');
  if (ex.kind === 'hiit' && !(weight > 0)) return toast('高強度の秒数を入力してください');
  const now = Date.now();
  const s = { id: uid(), exId: ex.id, date: ui.date, ts: now, weight, reps, u: now };
  const prior = setsOf(ex.id);
  const best = prior.length ? Math.max(...prior.map((p) => score(ex, p))) : null;
  state.sets.push(s);
  save();
  // 押し間違えたときのために「元に戻す」を付ける
  const undo = { label: '元に戻す', run: () => { removeSet(s.id); stopRest(); save(); toast('取り消しました'); render(); } };
  if (best != null && score(ex, s) > best + 1e-9) {
    toast(`自己ベスト更新！ ${scoreLabel(ex)} ${fmtNum(score(ex, s))}${scoreUnit(ex)}`, 'pr', undo);
  } else toast(`${fmtSet(ex, s)} を記録しました`, null, undo);
  // セット間の休憩タイマーは筋トレ系だけ（HIIT・有酸素では出さない）
  if (state.settings.restAuto && ui.date === today() && !['hiit', 'cardio'].includes(ex.kind)) startRest(restFor(ex));
  render();
}

function stepper(label, unit, get, step, min, set, quick) {
  const clamp = (v) => Math.max(min, Math.round(v * 100) / 100);
  const input = h('input', {
    type: 'number', inputMode: step % 1 ? 'decimal' : 'numeric', value: String(get()), min: String(min),
    step: 'any', 'aria-label': label,
    onfocus: (e) => e.target.select(),
    // 入力中は画面を作り直さない（直後の「記録」ボタンのタップを取りこぼさないため）
    oninput: (e) => set(clamp(parseFloat(e.target.value) || 0)),
  });
  const bump = (d) => () => { set(clamp(get() + d)); render(); };
  return h('div', { class: 'stepper' },
    h('div', { class: 'stepper-label' }, label),
    h('div', { class: 'stepper-row' },
      h('button', { type: 'button', class: 'round', onclick: bump(-step), 'aria-label': `${label}を減らす` }, '−'),
      h('label', { class: 'stepper-value' }, input, h('span', {}, unit)),
      h('button', { type: 'button', class: 'round', onclick: bump(step), 'aria-label': `${label}を増やす` }, '+')),
    quick && h('div', { class: 'chips center' }, quick.map((q) => h('button', {
      type: 'button', class: 'chip' + (q === get() ? ' on' : ''), onclick: () => { set(q); render(); },
    }, q))));
}

function inputPanel() {
  const ex = exById(ui.exId);
  if (!ex) {
    return h('section', { class: 'panel empty' },
      h('div', { class: 'empty-art' }, icon('log')),
      h('p', {}, '左のメニューから種目を選ぶと、', h('br'), 'ここで回数を記録できます'));
  }
  const todays = setsOf(ex.id).filter((s) => s.date === ui.date);
  const last = lastSession(ex.id, ui.date);
  const all = setsOf(ex.id);
  const best = all.length ? Math.max(...all.map((s) => score(ex, s))) : null;
  const sug = suggestion(ex);
  const applied = sug && (ex.kind === 'hiit' ? ui.target === sug.target : ui.reps === sug.reps && (ex.kind !== 'weight' || ui.weight === sug.weight));
  // 「前回と同じ」: 前回の同じ番目のセット。前回より多くやっているときは、今日の直前のセット
  const same = ['weight', 'body', 'time'].includes(ex.kind)
    && ((last && last.sets[todays.length] && { s: last.sets[todays.length], label: `前回の${todays.length + 1}セット目と同じ` })
      || (todays.length > 0 && { s: todays[todays.length - 1], label: '直前のセットと同じ' }));

  return h('section', { class: `panel k-${ex.kind}` },
    h('header', { class: 'panel-head' },
      h('div', {},
        h('div', { class: 'eyebrow' }, partsLabel(ex)),
        h('h2', {}, ex.name)),
      h('div', { class: 'panel-actions' },
        h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'このメニューを編集', onclick: () => exerciseDialog(ex) }, icon('edit')),
        h('button', { type: 'button', class: 'icon-btn sheet-close', 'aria-label': '閉じる', onclick: () => { ui.exId = null; render(); } }, icon('close')))),

    h('div', { class: 'refs' },
      h('div', { class: 'ref' },
        h('span', { class: 'ref-k' }, last ? `前回 ${md(last.date)}` : '前回'),
        h('span', { class: 'ref-v' }, last ? last.sets.map((s) => fmtSet(ex, s)).join(' / ') : 'はじめての記録です')),
      // 休憩の行はタップするとその場で変えられる。変えた時間はメニューに保存され、次回からも使われる
      state.settings.restAuto && !['hiit', 'cardio'].includes(ex.kind) && [
        h('button', { type: 'button', class: 'ref ref-btn', 'aria-expanded': String(!!ui.restEdit), onclick: () => { ui.restEdit = !ui.restEdit; render(); } },
          h('span', { class: 'ref-k' }, '休憩'),
          h('span', { class: 'ref-v' }, `${fmtRest(restFor(ex))}${ex.restSec > 0 ? '' : '（標準）'}`),
          h('span', { class: 'ref-more' }, ui.restEdit ? '閉じる' : '変更')),
        ui.restEdit && h('div', { class: 'chips rest-chips' }, [0, 60, 90, 120, 180, 240, 300].map((sec) => h('button', {
          type: 'button', class: 'chip' + ((ex.restSec || 0) === sec ? ' on' : ''),
          onclick: () => {
            ex.restSec = sec; ex.u = Date.now(); ui.restEdit = false; save();
            toast(`${ex.name}の休憩を${fmtRest(restFor(ex))}にしました`); render();
          },
        }, sec ? fmtRest(sec) : '標準'))),
      ],
      best != null && h('div', { class: 'ref' },
        h('span', { class: 'ref-k' }, '自己ベスト'),
        h('span', { class: 'ref-v' }, `${scoreLabel(ex)} ${fmtNum(best)}${scoreUnit(ex)}`))),

    // 今日の目安（1 セット目のときだけ出す）
    sug && todays.length === 0 && h('div', { class: 'suggest' + (sug.up ? ' up' : '') },
      h('div', { class: 'suggest-main' },
        h('span', { class: 'suggest-k' }, sug.up ? '今日の目安 ↑' : '今日の目安'),
        h('b', {}, ex.kind === 'hiit' ? `1本 ${sug.target}回` : fmtSet(ex, sug)),
        h('small', {}, sug.why)),
      applied ? h('span', { class: 'suggest-done' }, '入力済み')
        : h('button', {
          type: 'button', class: 'btn ghost',
          onclick: () => { if (ex.kind === 'hiit') ui.target = sug.target; else { ui.weight = sug.weight || ui.weight; ui.reps = sug.reps; } render(); },
        }, 'この内容にする')),

    ex.kind === 'weight' && stepper('重量', 'kg', () => ui.weight, ex.step, 0, (v) => { ui.weight = v; }),
    ex.kind === 'hiit' && [
      // 4つの設定をひと目で見られるよう 2×2 に並べる
      h('div', { class: 'hiit-grid' },
        stepper('本数', '本', () => ui.reps, 1, 1, (v) => { ui.reps = v; }),
        stepper('高強度', '秒', () => ui.weight, 5, 5, (v) => { ui.weight = v; }),
        stepper('インターバル', '秒', () => ui.interval, 5, 0, (v) => { ui.interval = v; }),
        stepper('開始前の準備', '秒', () => ui.prep, 5, 0, (v) => { ui.prep = v; })),
      h('p', { class: 'calc' }, `合計 ${fmtDur(ui.prep + hiitTotal(ui.reps, ui.weight, ui.interval))}（準備 ${ui.prep}秒＋高強度 ${fmtDur(ui.reps * ui.weight)}＋休憩 ${fmtDur(Math.max(0, ui.reps - 1) * ui.interval)}）`),
      // 1本あたりの目標回数。タイマー中は「目標どおり」が最初から入るので、＋−を何度も押さなくてよい
      h('div', { class: 'hiit-target' },
        stepper('1本の目標回数', '回', () => ui.target, 1, 0, (v) => { ui.target = v; }, [8, 10, 12, 15, 20]),
        h('p', { class: 'calc' }, ui.target > 0
          ? `休憩中に ${ui.target}回 として記録。足りなかった本だけ −1〜−3 をタップ`
          : '0 のときは回数を記録しません（本数と秒数だけ）')),
    ],
    ex.kind === 'cardio' && [
      stepper('距離', 'km', () => ui.weight, ex.step, 0, (v) => { ui.weight = v; }),
      stepper('時間', '分', () => Math.round(ui.reps / 6) / 10, 1, 0, (v) => { ui.reps = v * 60; }, [15, 20, 30, 45, 60]),
      pace(ui.weight, ui.reps) && h('p', { class: 'calc' }, `ペース ${pace(ui.weight, ui.reps)}`),
    ],
    ex.kind === 'time' && stepper('時間', '秒', () => ui.reps, 5, 0, (v) => { ui.reps = v; }, [30, 45, 60, 90, 120]),
    (ex.kind === 'weight' || ex.kind === 'body') && stepper('回数', '回', () => ui.reps, 1, 0, (v) => { ui.reps = v; }, [5, 8, 10, 12, 15, 20]),

    ex.kind === 'hiit'
      ? [h('button', { type: 'button', class: 'btn primary big', onclick: startHiit }, 'タイマーをスタート'),
        h('button', { type: 'button', class: 'btn ghost wide', onclick: () => recordSet() }, 'タイマーを使わずに記録だけする')]
      : h('button', { type: 'button', class: 'btn primary big', onclick: () => recordSet() },
        ex.kind === 'cardio' ? '記録する' : `${todays.length + 1}セット目を記録`),
    same && h('button', { type: 'button', class: 'btn same', onclick: () => recordSet({ weight: same.s.weight, reps: same.s.reps }) },
      h('span', {}, same.label), h('b', {}, fmtSet(ex, same.s)), h('small', {}, 'で記録')),

    todays.length > 0 && h('div', { class: 'today-sets' },
      h('div', { class: 'eyebrow' }, ui.date === today() ? '今日の記録' : `${md(ui.date)} の記録`),
      h('ol', { class: 'setlist' }, todays.map((s, i) => h('li', {},
        h('span', { class: 'set-no' }, i + 1),
        h('span', { class: 'set-v' }, fmtSet(ex, s)),
        h('button', {
          type: 'button', class: 'icon-btn small', 'aria-label': `${i + 1}件目を削除`,
          onclick: () => { removeSet(s.id); save(); toast('削除しました'); render(); },
        }, icon('close')))))));
}

function viewLog() {
  const isToday = ui.date === today();
  const daySets = setsOn(ui.date);
  const dayVol = daySets.reduce((a, s) => a + volume(exById(s.exId), s), 0);
  const active = state.exercises.filter((e) => !e.archived);
  const usedParts = PARTS.filter((p) => active.some((e) => exParts(e).includes(p.id)));
  const list = active.filter((e) => ui.part === 'all' || exParts(e).includes(ui.part));

  const dateInput = h('input', {
    type: 'date', class: 'date-input', value: ui.date, max: today(), 'aria-label': '記録する日',
    onchange: (e) => { if (e.target.value) { ui.date = e.target.value; ui.exId = null; render(); } },
  });

  return h('div', { class: 'log-layout' },
    h('div', { class: 'col-main' },
      h('header', { class: 'page-head' },
        h('div', {},
          h('div', { class: 'eyebrow' }, isToday ? 'TODAY' : '過去の日付に記録中'),
          h('h1', {}, mdw(ui.date))),
        h('label', { class: 'btn ghost date-btn' }, isToday ? '日付を変更' : '変更', dateInput),
        !isToday && h('button', { type: 'button', class: 'btn ghost', onclick: () => { ui.date = today(); ui.exId = null; render(); } }, '今日に戻る')),

      h('div', { class: 'tiles three' },
        tile('種目', new Set(daySets.map((s) => s.exId)).size, ''),
        tile('セット', daySets.length, ''),
        tile('ボリューム', fmtNum(dayVol), 'kg')),

      h('div', { class: 'chips scroll', role: 'tablist', 'aria-label': '部位で絞り込み' },
        [{ id: 'all', name: 'すべて' }, ...usedParts].map((p) => h('button', {
          type: 'button', class: 'chip' + (ui.part === p.id ? ' on' : ''),
          onclick: () => { ui.part = p.id; render(); },
        }, p.id !== 'all' && partDot(p.id), p.name))),

      list.length === 0
        ? h('p', { class: 'muted pad' }, 'メニューがありません。「メニュー」タブから追加してください。')
        : h('div', { class: 'ex-grid' }, list.map((ex) => {
          const n = daySets.filter((s) => s.exId === ex.id).length;
          const last = lastSession(ex.id, ui.date);
          return h('button', {
            type: 'button', class: 'ex-card' + (ui.exId === ex.id ? ' on' : '') + (n ? ' done' : ''),
            onclick: () => { selectExercise(ex); render(); },
          },
            h('span', { class: 'eyebrow' }, partsLabel(ex)),
            h('span', { class: 'ex-name' }, ex.name),
            h('span', { class: 'ex-sub' }, last ? `前回 ${md(last.date)}・${fmtSet(ex, last.sets[0])}` : '記録なし'),
            n > 0 && h('span', { class: 'badge' }, `${n}セット`));
        }))),

    h('div', { class: 'sheet', onclick: (e) => { if (e.target === e.currentTarget) { ui.exId = null; render(); } } },
      inputPanel()));
}

function tile(label, value, unit, sub) {
  return h('div', { class: 'tile' },
    h('div', { class: 'tile-k' }, label),
    h('div', { class: 'tile-v' }, value, unit && h('small', {}, unit)),
    sub && h('div', { class: 'tile-sub' }, sub));
}

/* ── 履歴タブ ── */

function editSetDialog(ex, s) {
  let w = s.weight, r = s.reps;
  const field = (label, val, set, dec) => h('label', { class: 'field' }, h('span', {}, label),
    h('input', { type: 'number', inputMode: dec ? 'decimal' : 'numeric', step: 'any', min: '0', value: String(val), oninput: (e) => set(parseFloat(e.target.value) || 0) }));
  const fields = {
    weight: [field('重量 (kg)', w, (v) => { w = v; }, true), field('回数', r, (v) => { r = v; })],
    hiit: [field('本数', r, (v) => { r = v; }), field('高強度 (秒)', w, (v) => { w = v; })],
    cardio: [field('距離 (km)', w, (v) => { w = v; }, true), field('時間 (分)', Math.round(r / 6) / 10, (v) => { r = v * 60; }, true)],
    time: [field('時間 (秒)', r, (v) => { r = v; })],
    body: [field('回数', r, (v) => { r = v; })],
  };
  openDialog(`${ex.name} を編集`, fields[ex.kind],
    [{ label: '削除', kind: 'danger', run: () => { removeSet(s.id); save(); render(); } },
      { label: 'キャンセル' },
      { label: '保存', kind: 'primary', run: () => {
        if (!(r > 0)) { toast('1以上の数を入力してください'); return false; }
        s.weight = Math.max(0, w); s.reps = Math.round(r); s.u = Date.now();
        if (s.rounds) s.rounds = s.rounds.slice(0, s.reps); // HIIT の本数を減らしたら、1本ごとの回数も合わせる
        save(); render();
      } }]);
}

function dayDetail(date) {
  const sets = setsOn(date);
  const groups = [];
  for (const s of sets) {
    let g = groups.find((x) => x.ex.id === s.exId);
    if (!g) { const ex = exById(s.exId); if (!ex) continue; groups.push(g = { ex, sets: [] }); }
    g.sets.push(s);
  }
  const vol = sets.reduce((a, s) => a + volume(exById(s.exId), s), 0);
  return h('section', { class: 'card' },
    h('header', { class: 'card-head' },
      h('div', {}, h('h2', {}, mdw(date)),
        h('div', { class: 'muted' }, sets.length ? `${groups.length}種目・${sets.length}セット・${fmtNum(vol)}kg` : '記録はありません')),
      date <= today() && h('button', { type: 'button', class: 'btn ghost', onclick: () => { ui.tab = 'log'; ui.date = date; ui.exId = null; render(); } }, icon('plus'), '追加')),
    groups.map((g) => h('div', { class: 'day-ex' },
      h('div', { class: 'day-ex-name' }, partDot(g.ex.part), g.ex.name),
      h('div', { class: 'chips' }, g.sets.map((s) => h('button', {
        type: 'button', class: 'chip set', onclick: () => editSetDialog(g.ex, s),
      }, fmtSet(g.ex, s)))))),
    sets.length > 0 && h('p', { class: 'hint' }, 'セットをタップすると修正・削除できます'));
}

function viewHistory() {
  const [y, m] = ui.month.split('-').map(Number);
  const first = new Date(y, m - 1, 1);
  const days = new Date(y, m, 0).getDate();
  const counts = {};
  for (const s of state.sets) if (s.date.startsWith(ui.month)) counts[s.date] = (counts[s.date] || 0) + 1;
  const max = Math.max(1, ...Object.values(counts));
  const shift = (n) => () => { const d = new Date(y, m - 1 + n, 1); ui.month = ymd(d).slice(0, 7); render(); };
  const cells = [];
  for (let i = 0; i < first.getDay(); i++) cells.push(h('span', {}));
  for (let d = 1; d <= days; d++) {
    const date = `${ui.month}-${pad2(d)}`;
    const c = counts[date] || 0;
    const lvl = c ? Math.min(3, Math.ceil((c / max) * 3)) : 0; // セット数の多さを3段階の濃さで
    cells.push(h('button', {
      type: 'button',
      class: `cal-day lv${lvl}` + (date === ui.day ? ' on' : '') + (date === today() ? ' today' : ''),
      'aria-label': `${mdw(date)} ${c}セット`,
      onclick: () => { ui.day = date; render(); },
    }, d));
  }
  const monthDays = Object.keys(counts).length;

  return h('div', { class: 'two-col' },
    h('div', {},
      h('header', { class: 'page-head' }, h('div', {}, h('div', { class: 'eyebrow' }, 'HISTORY'), h('h1', {}, '履歴'))),
      h('section', { class: 'card' },
        h('header', { class: 'card-head' },
          h('button', { type: 'button', class: 'icon-btn', 'aria-label': '前の月', onclick: shift(-1) }, icon('chevL')),
          h('div', { class: 'cal-title' }, h('h2', {}, `${y}年${m}月`), h('div', { class: 'muted' }, `トレーニング ${monthDays}日`)),
          h('button', { type: 'button', class: 'icon-btn', 'aria-label': '次の月', disabled: ui.month >= today().slice(0, 7), onclick: shift(1) }, icon('chevR'))),
        h('div', { class: 'cal' }, WD.map((w) => h('span', { class: 'cal-wd' }, w)), cells))),
    h('div', { class: 'col-side' }, dayDetail(ui.day)));
}

/* ── 分析タブ ── */

// 棒グラフ（1系列）。タップ／ホバーした棒の値を上の読み取り欄に表示する
function columns(data, unit, key) {
  const max = Math.max(1, ...data.map((d) => d.value));
  const sel = ui.pick && ui.pick.key === key ? ui.pick.i : data.length - 1;
  const pick = (i) => () => { if (!(ui.pick && ui.pick.key === key && ui.pick.i === i)) { ui.pick = { key, i }; render(); } };
  return h('div', { class: 'chart' },
    h('div', { class: 'readout' }, h('span', {}, data[sel].tip), h('strong', {}, fmtNum(data[sel].value), h('small', {}, unit))),
    h('div', { class: 'cols' }, data.map((d, i) => h('button', {
      type: 'button', class: 'col' + (i === sel ? ' on' : ''), 'aria-label': `${d.tip} ${fmtNum(d.value)}${unit}`,
      onclick: pick(i), onpointerenter: (e) => { if (e.pointerType === 'mouse') pick(i)(); },
    }, h('i', { style: `height:${d.value ? Math.max(3, (d.value / max) * 100) : 0}%` })))),
    h('div', { class: 'cols-x' }, data.map((d) => h('span', {}, d.label))));
}

// 折れ線グラフ（1系列）。点をタップ／ホバーすると値を表示
// opts.goal: 目標値の横線を引く / points[i].avg: 平均線（あれば太線で描き、毎日の値は細い線にする）
function line(points, unit, key, opts = {}) {
  const hasAvg = points.some((p) => p.avg != null);
  const vals = points.flatMap((p) => (p.avg != null ? [p.value, p.avg] : [p.value]));
  if (opts.goal > 0) vals.push(opts.goal);
  let lo = Math.min(...vals), hi = Math.max(...vals);
  if (hi === lo) { hi += 1; lo = Math.max(0, lo - 1); }
  const padV = (hi - lo) * 0.15; lo = Math.max(0, lo - padV); hi += padV;
  const X = (i) => (points.length === 1 ? 50 : (i / (points.length - 1)) * 100);
  const Y = (v) => 100 - ((v - lo) / (hi - lo)) * 100;
  const sel = ui.pick && ui.pick.key === key ? ui.pick.i : points.length - 1;
  const pick = (i) => () => { if (!(ui.pick && ui.pick.key === key && ui.pick.i === i)) { ui.pick = { key, i }; render(); } };
  const pathOf = (get) => points.map((p, i) => `${i ? 'L' : 'M'}${X(i).toFixed(2)},${Y(get(p)).toFixed(2)}`).join(' ');
  const svg = `<svg viewBox="0 0 100 100" preserveAspectRatio="none"><path${hasAvg ? ' class="raw"' : ''} d="${pathOf((p) => p.value)}"/>`
    + (hasAvg ? `<path d="${pathOf((p) => p.avg)}"/>` : '') + '</svg>';
  return h('div', { class: 'chart' + (hasAvg ? ' has-avg' : '') },
    h('div', { class: 'readout' },
      h('span', {}, points[sel].tip, hasAvg && h('small', {}, `7日平均 ${fmtNum(points[sel].avg)}${unit}`)),
      h('strong', {}, fmtNum(points[sel].value), h('small', {}, unit))),
    h('div', { class: 'line' },
      h('div', { class: 'line-y' }, h('span', {}, fmtNum(hi)), h('span', {}, fmtNum((hi + lo) / 2)), h('span', {}, fmtNum(lo))),
      h('div', { class: 'line-plot' },
        opts.goal > 0 && h('div', { class: 'goal-line', style: `top:${Y(opts.goal)}%` }, h('span', {}, `目標 ${fmtNum(opts.goal)}${unit}`)),
        h('div', { html: svg }),
        points.map((p, i) => h('button', {
          type: 'button', class: 'pt' + (i === sel ? ' on' : ''), style: `left:${X(i)}%;top:${Y(p.value)}%`,
          'aria-label': `${p.tip} ${fmtNum(p.value)}${unit}`,
          onclick: pick(i), onpointerenter: (e) => { if (e.pointerType === 'mouse') pick(i)(); },
        })))),
    h('div', { class: 'line-x' }, h('span', {}, points[0].label),
      hasAvg && h('span', { class: 'legend' }, h('i', { class: 'lg-raw' }), '毎日', h('i', { class: 'lg-avg' }), '7日平均'),
      points.length > 1 && h('span', {}, points[points.length - 1].label)));
}

function seg(options, value, onPick) {
  return h('div', { class: 'seg' }, options.map(([id, label]) => h('button', {
    type: 'button', class: id === value ? 'on' : '', onclick: () => { onPick(id); ui.pick = null; render(); },
  }, label)));
}

function viewStats() {
  if (!state.sets.length) {
    return h('div', {},
      h('header', { class: 'page-head' }, h('div', {}, h('div', { class: 'eyebrow' }, 'STATS'), h('h1', {}, '分析'))),
      h('section', { class: 'card empty' }, h('div', { class: 'empty-art' }, icon('stats')),
        h('p', {}, '記録がたまると、ここに成長の推移が表示されます')));
  }
  const t = today(), w0 = weekStart(t);
  const inWeek = (start) => state.sets.filter((s) => s.date >= start && s.date < addDays(start, 7));
  const vol = (sets) => sets.reduce((a, s) => a + volume(exById(s.exId), s), 0);
  const thisW = inWeek(w0), lastW = inWeek(addDays(w0, -7));
  const dv = vol(thisW) - vol(lastW);

  // 直近8週
  const weeks = [];
  for (let i = 7; i >= 0; i--) {
    const start = addDays(w0, -7 * i), sets = inWeek(start);
    weeks.push({
      label: md(start), tip: `${md(start)}〜${md(addDays(start, 6))}`,
      value: ui.statMode === 'volume' ? vol(sets) : ui.statMode === 'sets' ? sets.length : new Set(sets.map((s) => s.date)).size,
    });
  }
  const modeUnit = { volume: 'kg', sets: 'セット', days: '日' }[ui.statMode];

  // 直近4週の部位バランス（セット数）
  const from = addDays(t, -27);
  const byPart = PARTS.map((p) => ({
    // 複数のカテゴリに関わるメニュー（デッドリフトなど）は、それぞれのカテゴリに数える
    p, n: state.sets.filter((s) => { const ex = exById(s.exId); return s.date >= from && ex && exParts(ex).includes(p.id); }).length,
  })).filter((x) => x.n > 0).sort((a, b) => b.n - a.n);
  const maxPart = Math.max(1, ...byPart.map((x) => x.n));

  // 種目別の推移
  const withData = state.exercises.filter((e) => state.sets.some((s) => s.exId === e.id));
  const ex = withData.find((e) => e.id === ui.statEx) || withData[0];
  const byDay = {};
  for (const s of setsOf(ex.id)) byDay[s.date] = Math.max(byDay[s.date] || 0, score(ex, s));
  const allPts = Object.keys(byDay).sort().map((d) => ({ label: md(d), tip: mdw(d), value: byDay[d] }));
  const pts = allPts.slice(-20);
  const exSets = setsOf(ex.id);

  return h('div', {},
    h('header', { class: 'page-head' }, h('div', {}, h('div', { class: 'eyebrow' }, 'STATS'), h('h1', {}, '分析'))),
    h('div', { class: 'tiles four' },
      tile('今週のトレ日数', new Set(thisW.map((s) => s.date)).size, '日'),
      tile('今週のボリューム', fmtNum(vol(thisW)), 'kg',
        vol(lastW) > 0 ? `先週比 ${dv >= 0 ? '+' : '−'}${fmtNum(Math.abs(dv))}kg` : null),
      tile('継続', weekStreak(), '週連続'),
      tile('累計トレ日数', workoutDates().length, '日')),

    h('div', { class: 'grid-2' },
      h('section', { class: 'card' },
        h('header', { class: 'card-head' }, h('h2', {}, '週ごとの推移'),
          seg([['volume', 'ボリューム'], ['sets', 'セット数'], ['days', '日数']], ui.statMode, (v) => { ui.statMode = v; })),
        columns(weeks, modeUnit, 'weeks'),
        h('p', { class: 'hint' }, '直近8週（月曜はじまり）。ボリューム＝重量×回数の合計')),

      h('section', { class: 'card' },
        h('header', { class: 'card-head' }, h('h2', {}, '部位バランス'), h('span', { class: 'muted' }, '直近4週のセット数')),
        byPart.length === 0 ? h('p', { class: 'muted' }, '直近4週の記録がありません')
          : h('div', { class: 'bars' }, byPart.map((x) => h('div', { class: 'bar-row' },
            h('span', { class: 'bar-k' }, x.p.name),
            h('span', { class: 'bar-track' }, h('i', { style: `width:${(x.n / maxPart) * 100}%;background:var(--p-${x.p.id})` })),
            h('span', { class: 'bar-v' }, x.n)))))),

    h('section', { class: 'card' },
      h('header', { class: 'card-head' }, h('h2', {}, '種目別の伸び'),
        h('select', { class: 'select', 'aria-label': '種目', onchange: (e) => { ui.statEx = e.target.value; ui.pick = null; render(); } },
          withData.map((e) => h('option', { value: e.id, selected: e.id === ex.id }, e.name)))),
      h('div', { class: 'tiles three flat' },
        tile(scoreLabel(ex), fmtNum(Math.max(...exSets.map((s) => score(ex, s)))), scoreUnit(ex)),
        ex.kind === 'weight'
          ? tile('最大重量', fmtNum(Math.max(...exSets.map((s) => s.weight))), 'kg')
          : ex.kind === 'hiit' ? tile('累計本数', fmtNum(exSets.reduce((a, s) => a + s.reps, 0)), '本')
            : ex.kind === 'cardio' && !timeOnly(ex) ? tile('累計距離', fmtNum(exSets.reduce((a, s) => a + s.weight, 0)), 'km')
              : tile('累計', fmtNum(exSets.reduce((a, s) => a + score(ex, s), 0)), scoreUnit(ex)),
        tile('実施日数', allPts.length, '日')),
      line(pts, scoreUnit(ex), 'ex:' + ex.id),
      h('p', { class: 'hint' }, `各日のベスト（${scoreLabel(ex)}）の推移。` +
        (ex.kind === 'weight' ? '推定1RM＝重量×(1＋回数÷30)。' : '') + (allPts.length > 20 ? '直近20回分を表示。' : ''))));
}

/* ── からだタブ（体重・体脂肪率・筋肉量・ウエスト・身長・目標体重） ── */

// グラフで切り替えられる項目
const BODY_METRICS = { weight: ['体重', 'kg'], fat: ['体脂肪率', '%'], muscle: ['筋肉量', 'kg'], waist: ['ウエスト', 'cm'] };

function bodyDialog(rec) {
  const lastRec = state.body[state.body.length - 1];
  const d = rec ? { ...rec } : { date: today(), weight: lastRec ? lastRec.weight : 60, fat: 0, muscle: 0, waist: 0 };
  const numIn = (label, val, set, ph) => h('label', { class: 'field' }, h('span', {}, label),
    h('input', { type: 'number', inputMode: 'decimal', step: 'any', min: '0', value: val ? String(val) : '', placeholder: ph, oninput: (e) => set(parseFloat(e.target.value) || 0) }));
  openDialog(rec ? `${mdw(rec.date)} の記録` : 'からだを記録', [
    h('label', { class: 'field' }, h('span', {}, '日付'),
      h('input', { type: 'date', value: d.date, max: today(), onchange: (e) => { if (e.target.value) d.date = e.target.value; } })),
    numIn('体重 (kg)', d.weight, (v) => { d.weight = v; }, '例: 65.5'),
    h('div', { class: 'eyebrow dlg-sep' }, 'わかる項目だけで OK（空欄可）'),
    h('div', { class: 'field-row' },
      numIn('体脂肪率 (%)', d.fat, (v) => { d.fat = v; }, '例: 18.5'),
      numIn('筋肉量 (kg)', d.muscle, (v) => { d.muscle = v; }, '例: 52.0')),
    numIn('ウエスト (cm)', d.waist, (v) => { d.waist = v; }, '例: 78'),
    !rec && state.body.some((b) => b.date === d.date) && h('p', { class: 'hint' }, '今日の記録はすでにあります。保存すると上書きします。'),
  ], [
    rec && { label: '削除', kind: 'danger', run: () => { removeBody(rec.id); save(); toast('削除しました'); render(); } },
    { label: 'キャンセル' },
    { label: '保存', kind: 'primary', run: () => {
      if (!(d.weight >= 20 && d.weight <= 300)) { toast('体重は 20〜300kg の範囲で入力してください'); return false; }
      if (d.fat < 0 || d.fat > 70) { toast('体脂肪率は 0〜70% の範囲で入力してください'); return false; }
      if (d.muscle < 0 || d.muscle > d.weight) { toast('筋肉量は体重より小さい値で入力してください'); return false; }
      if (d.waist < 0 || d.waist > 250) { toast('ウエストは 250cm までで入力してください'); return false; }
      if (d.date > today()) { toast('未来の日付は記録できません'); return false; }
      if (rec && rec.date !== d.date) removeBody(rec.id); // 日付を変えたら、元の日の記録は消す
      const id = 'b-' + d.date, r1 = (v) => Math.round(v * 10) / 10;
      state.body = state.body.filter((b) => b.id !== id);
      state.body.push({ id, date: d.date, weight: Math.round(d.weight * 100) / 100, fat: r1(d.fat), muscle: r1(d.muscle), waist: r1(d.waist), u: Date.now() });
      state.body.sort((a, b) => (a.date < b.date ? -1 : 1));
      save(); toast('記録しました'); render();
    } },
  ].filter(Boolean));
}

// 身長・目標体重など「1つの数値」を設定するダイアログ
function settingDialog(title, label, key, min, max, hint, canClear) {
  let v = state.settings[key];
  const apply = (val) => { state.settings[key] = val; state.settings.u = Date.now(); save(); toast('保存しました'); render(); };
  openDialog(title, [
    h('label', { class: 'field' }, h('span', {}, label),
      h('input', { type: 'number', inputMode: 'decimal', step: 'any', min: '0', value: v ? String(v) : '', oninput: (e) => { v = parseFloat(e.target.value) || 0; } })),
    h('p', { class: 'hint' }, hint),
  ], [
    canClear && state.settings[key] > 0 && { label: '設定を消す', kind: 'danger', run: () => apply(0) },
    { label: 'キャンセル' },
    { label: '保存', kind: 'primary', run: () => {
      if (!(v >= min && v <= max)) { toast(`${min}〜${max} の範囲で入力してください`); return false; }
      apply(Math.round(v * 10) / 10);
    } },
  ].filter(Boolean));
}
const heightDialog = () => settingDialog('身長', '身長 (cm)', 'height', 100, 250, 'BMI と標準体重の計算に使います。');
const goalDialog = () => settingDialog('目標体重', '目標体重 (kg)', 'goalWeight', 20, 300, 'グラフに目標の線が入り、あと何 kg かが表示されます。', true);

// 体重グラフ用: その日を含む直近7日間の平均（毎日の増減をならして、本当の傾向を見る）
function weightAverages(list) {
  return list.map((b) => {
    const from = addDays(b.date, -6);
    const win = list.filter((x) => x.date >= from && x.date <= b.date);
    return win.reduce((a, x) => a + x.weight, 0) / win.length;
  });
}

function viewBody() {
  const list = state.body;
  const last = list[list.length - 1], prev = list[list.length - 2];
  const { height, goalWeight: goal } = state.settings;
  const m2 = height > 0 ? (height / 100) ** 2 : 0;
  const latest = (key) => [...list].reverse().find((b) => b[key] > 0);
  const lastFat = latest('fat'), lastMuscle = latest('muscle'), lastWaist = latest('waist');
  const diff = last && prev ? last.weight - prev.weight : null;
  const signed = (v, unit) => `${v > 0 ? '+' : v < 0 ? '−' : '±'}${fmtNum(Math.abs(v))}${unit}`;
  // 目標まであとどれくらいか。最初の記録より軽い目標なら「減量」、重い目標なら「増量」とみなす
  let goalSub = 'タップして設定';
  if (goal > 0 && last) {
    const losing = list[0].weight >= goal;
    const reached = losing ? last.weight <= goal : last.weight >= goal;
    goalSub = reached ? '達成！おめでとうございます' : `あと ${signed(goal - last.weight, 'kg')}`;
  } else if (goal > 0) goalSub = '体重を記録すると差が出ます';
  const tapTile = (label, value, unit, sub, onclick) => h('button', { type: 'button', class: 'tile tap', onclick },
    h('div', { class: 'tile-k' }, label),
    h('div', { class: 'tile-v' }, value, unit && h('small', {}, unit)),
    h('div', { class: 'tile-sub' }, sub));

  const head = h('header', { class: 'page-head' },
    h('div', {}, h('div', { class: 'eyebrow' }, 'BODY'), h('h1', {}, 'からだ')),
    h('button', { type: 'button', class: 'btn primary', onclick: () => bodyDialog(list.find((b) => b.date === today()) || null) }, icon('plus'), '記録'));
  const tiles = h('div', { class: 'tiles four' },
    tile('体重', last ? fmtNum(last.weight) : '—', last ? 'kg' : '',
      diff != null ? `前回比 ${signed(diff, 'kg')}（${md(prev.date)}）` : last ? md(last.date) : 'まだ記録がありません'),
    tapTile('目標体重', goal ? fmtNum(goal) : '—', goal ? 'kg' : '', goalSub, goalDialog),
    tile('BMI', last && m2 ? fmtNum(last.weight / m2) : '—', '', m2 ? `標準体重 ${fmtNum(22 * m2)}kg` : '身長を入れると計算します'),
    tile('体脂肪率', lastFat ? fmtNum(lastFat.fat) : '—', lastFat ? '%' : '',
      lastFat && last ? `除脂肪体重 ${fmtNum(last.weight * (1 - lastFat.fat / 100))}kg` : '入力は任意です'));
  const facts = h('div', { class: 'chips facts' },
    h('button', { type: 'button', class: 'chip', onclick: heightDialog }, '身長 ', h('b', {}, height ? `${fmtNum(height)}cm` : '未設定')),
    lastMuscle && h('span', { class: 'chip' }, '筋肉量 ', h('b', {}, `${fmtNum(lastMuscle.muscle)}kg`)),
    lastWaist && h('span', { class: 'chip' }, 'ウエスト ', h('b', {}, `${fmtNum(lastWaist.waist)}cm`)));

  if (!list.length) {
    return h('div', {}, head, tiles, facts,
      h('section', { class: 'card empty' }, h('div', { class: 'empty-art' }, icon('body')),
        h('p', {}, '体重を記録すると、ここに推移のグラフが表示されます')));
  }

  const metric = ui.bodyMetric, unit = BODY_METRICS[metric][1];
  const from = addDays(today(), -ui.bodyRange);
  const avgs = metric === 'weight' ? weightAverages(list) : null;
  const pts = list.map((b, i) => ({ b, i })).filter(({ b }) => b.date >= from && b[metric] > 0)
    .map(({ b, i }) => ({ label: md(b.date), tip: mdw(b.date), value: b[metric], avg: avgs && list.length >= 7 ? avgs[i] : undefined }));
  const available = Object.keys(BODY_METRICS).filter((k) => k === 'weight' || k === 'fat' || list.some((b) => b[k] > 0));
  const chart = h('section', { class: 'card' + (pts.length > 40 ? ' dense' : '') },
    h('header', { class: 'card-head' },
      seg(available.map((k) => [k, BODY_METRICS[k][0]]), metric, (v) => { ui.bodyMetric = v; }),
      seg([[30, '1ヶ月'], [90, '3ヶ月'], [365, '1年']], ui.bodyRange, (v) => { ui.bodyRange = v; })),
    pts.length ? line(pts, unit, `body:${metric}:${ui.bodyRange}`, { goal: metric === 'weight' ? goal : 0 })
      : h('p', { class: 'muted pad' }, 'この期間の記録がありません'),
    pts.length > 1 && h('p', { class: 'hint' },
      `この期間で ${signed(pts[pts.length - 1].value - pts[0].value, metric === 'fat' ? 'ポイント' : unit)}（${pts[0].label} → ${pts[pts.length - 1].label}）`));

  const history = h('section', { class: 'card list' },
    h('div', { class: 'eyebrow' }, '記録'),
    [...list].reverse().slice(0, 60).map((b) => h('button', { type: 'button', class: 'row body-row', onclick: () => bodyDialog(b) },
      h('span', { class: 'body-date' }, mdw(b.date)),
      h('span', { class: 'body-v' }, h('b', {}, `${fmtNum(b.weight)}kg`),
        h('small', {}, [b.fat > 0 && `${fmtNum(b.fat)}%`, b.muscle > 0 && `筋 ${fmtNum(b.muscle)}kg`, b.waist > 0 && `W ${fmtNum(b.waist)}cm`].filter(Boolean).join('・'))))),
    h('p', { class: 'hint' }, 'タップすると修正・削除できます' + (list.length > 60 ? '（直近60件を表示）' : '')));

  return h('div', { class: 'two-col' }, h('div', {}, head, tiles, facts, chart), h('div', { class: 'col-side' }, history));
}

/* ── メニュータブ（メニュー管理＋設定） ── */

function exerciseDialog(ex) {
  const isNew = !ex;
  const d = ex ? { ...ex, parts: [...exParts(ex)] }
    : { name: '', part: 'chest', parts: ['chest'], kind: 'weight', step: 2.5, defWeight: 20, defReps: 10, rest: 10, prep: 10, restSec: 0 };
  const numField = (label, val, set, dec) => h('label', { class: 'field' }, h('span', {}, label),
    h('input', { type: 'number', inputMode: dec ? 'decimal' : 'numeric', step: 'any', min: '0', value: String(val), oninput: (e) => set(parseFloat(e.target.value) || 0) }));
  // 記録のしかたを変えたら、その方式に合う初期値に入れ替える
  const setKind = (k) => {
    if (k === d.kind) return;
    d.kind = k;
    Object.assign(d, { weight: { step: 2.5, defWeight: 20, defReps: 10 }, body: { defWeight: 0, defReps: 10 }, time: { defWeight: 0, defReps: 60 },
      hiit: { defWeight: 20, defReps: 8, rest: 10 }, cardio: { step: 0.5, defWeight: 5, defReps: 1800 } }[k]);
  };
  const body = h('div', {});
  const draw = () => setKids(body,
    h('label', { class: 'field' }, h('span', {}, 'メニュー名'),
      h('input', { type: 'text', value: d.name, maxLength: 40, placeholder: '例: インクラインベンチプレス', oninput: (e) => { d.name = e.target.value; } })),
    h('div', { class: 'field' }, h('span', {}, 'カテゴリ（複数選べます）'),
      h('div', { class: 'chips' }, PARTS.map((p) => h('button', {
        type: 'button', class: 'chip' + (d.parts.includes(p.id) ? ' on' : ''), 'aria-pressed': String(d.parts.includes(p.id)), onclick: () => {
          if (d.parts.includes(p.id)) {
            if (d.parts.length === 1) return toast('カテゴリは1つ以上選んでください');
            d.parts = d.parts.filter((x) => x !== p.id);
          } else {
            d.parts.push(p.id);
            if (isNew && p.id === 'hiit') setKind('hiit'); // カテゴリに合う記録方式を自動で選ぶ
            if (isNew && p.id === 'cardio') setKind('cardio');
          }
          if (isNew && !d.parts.some((x) => x === 'hiit' || x === 'cardio') && (d.kind === 'hiit' || d.kind === 'cardio')) setKind('weight');
          d.part = d.parts[0];
          draw();
        },
      }, partDot(p.id), p.name))),
      d.parts.length > 1 && h('p', { class: 'hint' }, `メインは「${partName(d.parts[0])}」（最初に選んだもの）。分析の部位バランスでは、選んだカテゴリすべてに数えます。`)),
    h('label', { class: 'field' }, h('span', {}, '記録のしかた'),
      h('select', { class: 'select wide', onchange: (e) => { setKind(e.target.value); draw(); } },
        Object.entries(KINDS).map(([k, v]) => h('option', { value: k, selected: d.kind === k }, v)))),
    d.kind === 'weight' && h('div', { class: 'field-row' },
      h('label', { class: 'field' }, h('span', {}, '最初の重量 (kg)'),
        h('input', { type: 'number', inputMode: 'decimal', step: 'any', min: '0', value: String(d.defWeight), oninput: (e) => { d.defWeight = parseFloat(e.target.value) || 0; } })),
      h('label', { class: 'field' }, h('span', {}, '＋−の刻み (kg)'),
        h('select', { class: 'select wide', onchange: (e) => { d.step = parseFloat(e.target.value); } },
          [0.5, 1, 2, 2.5, 5, 10].map((v) => h('option', { value: String(v), selected: d.step === v }, v))))),
    d.kind === 'hiit' && [
      h('div', { class: 'field-row' },
        numField('本数', d.defReps, (v) => { d.defReps = Math.round(v); }),
        numField('高強度 (秒)', d.defWeight, (v) => { d.defWeight = Math.round(v); })),
      h('div', { class: 'field-row' },
        numField('インターバル (秒)', d.rest, (v) => { d.rest = Math.round(v); }),
        numField('開始前の準備 (秒)', d.prep, (v) => { d.prep = Math.round(v); })),
      h('p', { class: 'hint' }, '例: タバタ式は 8本・高強度20秒・インターバル10秒。開始前の準備は、スタートを押してから1本目が始まるまでの時間です。実施するときにも調整できます。')],
    d.kind === 'cardio' && [
      h('div', { class: 'field-row' },
        numField('最初の距離 (km)', d.defWeight, (v) => { d.defWeight = v; }, true),
        numField('最初の時間 (分)', Math.round(d.defReps / 6) / 10, (v) => { d.defReps = Math.round(v * 60); }, true)),
      h('p', { class: 'hint' }, '距離を 0 にすると、時間だけを記録するメニューになります（バイクなど）。')],
    (d.kind === 'weight' || d.kind === 'body' || d.kind === 'time') && h('label', { class: 'field' }, h('span', {}, d.kind === 'time' ? '目標の秒数' : '目標の回数'),
      h('input', { type: 'number', inputMode: 'numeric', min: '1', value: String(d.defReps), oninput: (e) => { d.defReps = parseInt(e.target.value, 10) || 0; } })),
    (d.kind === 'weight' || d.kind === 'body' || d.kind === 'time') && h('div', { class: 'field' }, h('span', {}, 'セット間の休憩'),
      h('div', { class: 'chips' }, [0, 60, 90, 120, 180, 240, 300].map((sec) => h('button', {
        type: 'button', class: 'chip' + (d.restSec === sec ? ' on' : ''), onclick: () => { d.restSec = sec; draw(); },
      }, sec ? fmtRest(sec) : `標準（${fmtRest(state.settings.restSec)}）`))),
      h('p', { class: 'hint' }, '記録したあとに始まる休憩タイマーの時間です。「標準」は設定の休憩時間に従います。')),
    d.kind === 'weight' && h('p', { class: 'hint' }, '「目標の回数」は、今日の目安（重量アップの提案）の基準になります。前回すべてのセットでこの回数以上できたら、次は刻み 1 つぶん重い重量を提案します。'));
  draw();

  const n = ex ? state.sets.filter((s) => s.exId === ex.id).length : 0;
  openDialog(isNew ? 'メニューを追加' : 'メニューを編集', body, [
    !isNew && { label: '削除', kind: 'danger', run: () => {
      // openDialog の後始末（close）より後に確認ダイアログを開く
      setTimeout(() => confirmDialog(`「${ex.name}」を削除`,
        n ? `このメニューの記録 ${n}セット分も一緒に削除されます。元に戻せません。` : 'このメニューを削除します。',
        '削除する', () => {
          removeExercise(ex.id);
          save(); toast('削除しました'); render();
        }), 0);
    } },
    { label: 'キャンセル' },
    { label: '保存', kind: 'primary', run: () => {
      d.name = d.name.trim();
      if (!d.name) { toast('メニュー名を入力してください'); return false; }
      if (!(d.defReps > 0) || (d.kind === 'hiit' && !(d.defWeight > 0))) { toast('1以上の数を入力してください'); return false; }
      if (isNew) state.exercises.push({ ...d, id: uid(), archived: false, u: Date.now() });
      else Object.assign(ex, d, { u: Date.now() });
      save(); toast(isNew ? '追加しました' : '保存しました'); render();
    } },
  ].filter(Boolean));
}

function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = h('a', { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function exportCsv() {
  const q = (v) => `"${String(v).replace(/"/g, '""')}"`;
  const rows = [['日付', 'メニュー', 'カテゴリ', '重量(kg)', '回数・本数', '時間(秒)', '距離(km)', 'HIIT 目標回数(1本)', 'HIIT 1本ごとの回数', 'HIIT 合計回数'].join(',')];
  for (const s of [...state.sets].sort((a, b) => a.date.localeCompare(b.date) || a.ts - b.ts)) {
    const ex = exById(s.exId); if (!ex) continue;
    const k = ex.kind;
    rows.push([s.date, q(ex.name), q(exParts(ex).map(partName).join('・')),
      k === 'weight' ? s.weight : '',
      k === 'time' || k === 'cardio' ? '' : s.reps,
      k === 'time' || k === 'cardio' ? s.reps : k === 'hiit' ? s.reps * s.weight : '',
      k === 'cardio' ? s.weight : '',
      s.rounds ? s.target : '', s.rounds ? q(s.rounds.join('/')) : '', s.rounds ? sumReps(s.rounds) : ''].join(','));
  }
  download(`kintore-log-${today()}.csv`, '\uFEFF' + rows.join('\r\n'), 'text/csv'); // BOM 付き＝Excel で文字化けしない
}
function exportBodyCsv() {
  const rows = ['日付,体重(kg),体脂肪率(%),筋肉量(kg),ウエスト(cm)',
    ...state.body.map((b) => [b.date, b.weight, b.fat || '', b.muscle || '', b.waist || ''].join(','))];
  download(`kintore-body-${today()}.csv`, '\uFEFF' + rows.join('\r\n'), 'text/csv');
}
function importJson(file) {
  const reader = new FileReader();
  reader.onload = () => {
    let next = null;
    try { next = normalize(JSON.parse(reader.result)); } catch (_) { /* 下で案内 */ }
    if (!next) return toast('このファイルは読み込めませんでした');
    confirmDialog('バックアップから復元',
      `メニュー ${next.exercises.length}件・記録 ${next.sets.length}セットを読み込みます。いまのデータは置き換えられます。`,
      '置き換える', () => { next.epoch = Date.now(); state = next; save(); toast('復元しました'); render(); });
  };
  reader.readAsText(file);
}

function syncCard() {
  if (syncCfg) {
    return h('section', { class: 'card list' },
      h('div', { class: 'eyebrow' }, '端末間の同期'),
      h('div', { class: 'row' },
        h('span', {}, h('b', {}, 'GitHub と同期中'), h('small', { id: 'sync-status', class: sync.error ? 'err' : '' }, syncStatusText())),
        h('button', { type: 'button', class: 'btn ghost', onclick: () => syncNow(true) }, '今すぐ同期')),
      h('p', { class: 'hint' }, 'アプリを開いたときと記録したときに自動で同期します。もう一台でも同じトークンを設定してください。'),
      h('div', { class: 'btn-col' },
        h('button', {
          type: 'button', class: 'btn danger-text',
          onclick: () => confirmDialog('同期をやめる', 'この端末からトークンを消します。記録はこの端末にも GitHub にも残ります。', 'やめる',
            () => { clearTimeout(sync.timer); syncCfg = null; sync.error = ''; saveSyncCfg(); render(); }),
        }, 'この端末の同期をやめる')));
  }
  const input = h('input', { type: 'password', placeholder: 'ghp_… または github_pat_…', autocomplete: 'off', autocapitalize: 'off', spellcheck: false, 'aria-label': 'GitHub トークン' });
  return h('section', { class: 'card list' },
    h('div', { class: 'eyebrow' }, '端末間の同期'),
    h('p', { class: 'hint' }, 'iPhone と iPad で同じ記録を使えます。データは自分の GitHub アカウントの非公開 Gist に保管します。'),
    h('ol', { class: 'steps' },
      h('li', {}, h('a', { href: 'https://github.com/settings/tokens/new?scopes=gist&description=kintore-log', target: '_blank', rel: 'noopener' }, 'GitHub のトークン作成ページ'), 'を開く（gist だけにチェック）'),
      h('li', {}, '「Generate token」で出てきた文字列をコピー'),
      h('li', {}, '下に貼り付けて「同期を始める」。もう一台でも同じ文字列を貼る')),
    h('label', { class: 'field' }, input),
    h('div', { class: 'btn-col' },
      h('button', { type: 'button', class: 'btn primary', onclick: () => connectSync(input.value) }, '同期を始める')));
}

// 保存してある古いアプリ本体を捨てて、最新版を読み込み直す。記録データ（localStorage）には触れない
async function updateApp() {
  toast('最新版を読み込んでいます…');
  try {
    if ('serviceWorker' in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((r) => r.unregister()));
    }
    if (window.caches) await Promise.all((await caches.keys()).map((k) => caches.delete(k)));
    await Promise.all(['./', 'index.html', 'app.js', 'styles.css', 'sw.js'].map((u) => fetch(u, { cache: 'reload' })));
  } catch (_) { /* オフラインなどで失敗しても、そのまま読み込み直す */ }
  location.reload();
}

function viewMenu() {
  const st = state.settings;
  const toggle = (label, sub, key) => h('label', { class: 'row' },
    h('span', {}, h('b', {}, label), sub && h('small', {}, sub)),
    h('input', { type: 'checkbox', class: 'switch', checked: st[key], onchange: (e) => { st[key] = e.target.checked; st.u = Date.now(); save(); render(); } }));
  const fileInput = h('input', { type: 'file', accept: 'application/json,.json', hidden: true, onchange: (e) => { if (e.target.files[0]) importJson(e.target.files[0]); e.target.value = ''; } });

  return h('div', { class: 'two-col' },
    h('div', {},
      h('header', { class: 'page-head' },
        h('div', {}, h('div', { class: 'eyebrow' }, 'MENU'), h('h1', {}, 'メニュー')),
        h('button', { type: 'button', class: 'btn primary', onclick: () => exerciseDialog(null) }, icon('plus'), '追加')),
      PARTS.map((p) => {
        const list = state.exercises.filter((e) => e.part === p.id);
        if (!list.length) return null;
        return h('section', { class: 'card list' },
          h('div', { class: 'eyebrow' }, partDot(p.id), p.name),
          list.map((ex) => h('div', { class: 'row' + (ex.archived ? ' off' : '') },
            h('button', { type: 'button', class: 'row-main', onclick: () => exerciseDialog(ex) },
              h('b', {}, ex.name),
              h('small', {}, [
                exParts(ex).length > 1 && exParts(ex).map(partName).join('・'),
                ex.kind === 'weight' ? `${ex.step}kg刻み` : ex.kind === 'hiit' ? `${ex.defReps}本・高強度${ex.defWeight}秒／休憩${ex.rest}秒` : KINDS[ex.kind],
                !['hiit', 'cardio'].includes(ex.kind) && `休憩 ${fmtRest(restFor(ex))}`,
              ].filter(Boolean).join('・'))),
            h('input', {
              type: 'checkbox', class: 'switch', checked: !ex.archived, 'aria-label': `${ex.name}を記録画面に表示`,
              onchange: (e) => { ex.archived = !e.target.checked; ex.u = Date.now(); save(); render(); },
            }))));
      }),
      h('p', { class: 'hint pad' }, 'スイッチを切ると、記録は残したまま記録画面から隠せます')),

    h('div', { class: 'col-side' },
      h('header', { class: 'page-head sub' }, h('div', {}, h('div', { class: 'eyebrow' }, 'SETTINGS'), h('h1', {}, '設定'))),
      h('section', { class: 'card list' },
        h('div', { class: 'eyebrow' }, '休憩タイマー'),
        toggle('記録したら自動でスタート', 'セット間の休憩をカウントダウン', 'restAuto'),
        h('div', { class: 'row' }, h('span', {}, h('b', {}, '標準の休憩時間'), h('small', {}, 'メニューで決めていないときに使います')),
          h('div', { class: 'chips' }, [60, 90, 120, 180].map((s) => h('button', {
            type: 'button', class: 'chip' + (st.restSec === s ? ' on' : ''), onclick: () => { st.restSec = s; st.u = Date.now(); save(); render(); },
          }, s < 120 ? `${s}秒` : `${s / 60}分`)))),
        toggle('合図の音を鳴らす', '休憩タイマーの終了と、HIIT タイマーの合図', 'sound'),
        toggle('HIIT 中は消音モードでも鳴らす', 'オンだと、ほかのアプリの音楽が止まることがあります', 'loud')),
      syncCard(),
      h('section', { class: 'card list' },
        h('div', { class: 'eyebrow' }, 'データ'),
        h('p', { class: 'hint' }, '万一に備えて、ときどきバックアップを書き出しておくと安心です。'),
        h('div', { class: 'btn-col' },
          h('button', { type: 'button', class: 'btn', onclick: () => download(`kintore-log-${today()}.json`, JSON.stringify(state, null, 2), 'application/json') }, 'バックアップを書き出す'),
          h('button', { type: 'button', class: 'btn', onclick: () => fileInput.click() }, 'バックアップから復元'), fileInput,
          h('button', { type: 'button', class: 'btn', onclick: exportCsv }, 'トレーニングを CSV で書き出す'),
          h('button', { type: 'button', class: 'btn', onclick: exportBodyCsv }, '体重を CSV で書き出す'),
          h('button', {
            type: 'button', class: 'btn danger-text',
            onclick: () => confirmDialog('すべてのデータを削除', 'メニューと記録をすべて消して、初期状態に戻します。元に戻せません。', '削除する',
              () => { state = defaultState(); state.epoch = Date.now(); save(); toast('初期状態に戻しました'); render(); }),
          }, 'すべてのデータを削除'))),
      h('section', { class: 'card list' },
        h('div', { class: 'eyebrow' }, 'アプリ'),
        h('div', { class: 'row' },
          h('span', {}, h('b', {}, 'バージョン'), h('small', {}, APP_BUILD.startsWith('__') ? '開発版' : APP_BUILD)),
          h('button', { type: 'button', class: 'btn ghost', onclick: updateApp }, '最新版に更新')),
        h('p', { class: 'hint' }, '新しい機能が出てこないときに押してください。記録は消えません。'))));
}

/* ───────────── 起動 ───────────── */

render();
// 日付をまたいでアプリに戻ってきたら「今日」を更新する
let lastDay = today();
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  if (today() !== lastDay) { if (ui.date === lastDay) ui.date = today(); lastDay = today(); render(); }
  if (rest.end) drawRest();
  if (hiit.on) { keepAwake(); tickHiit(); }
});
// 同期のタイミング: 起動時／アプリに戻ったとき／アプリを離れるとき（送り残しを出さない）／電波が戻ったとき
document.addEventListener('visibilitychange', () => {
  if (!syncCfg) return;
  if (!document.hidden) syncNow();
  else if (sync.timer) syncNow();
});
window.addEventListener('online', () => syncNow());
if (syncCfg) syncNow();
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
// 端末がデータを勝手に消さないようお願いする（対応ブラウザのみ）
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
