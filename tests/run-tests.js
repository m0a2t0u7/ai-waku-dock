"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
const scripts = Array.from(html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi), (m) => m[1]);
assert.equal(scripts.length, 1, "index.html のインラインJSは1本であること");
const appScript = scripts[0];
JSON.parse(fs.readFileSync(path.join(root, "manifest.webmanifest"), "utf8"));
console.log("PASS  manifest JSON.parse");

const windowObject = { __AI_WAKU_DOCK_TEST__: true };
const context = vm.createContext({
  window: windowObject,
  localStorage: { getItem() { return null; }, setItem() {} },
  console,
  Date,
  Math,
  URLSearchParams,
  setTimeout,
  clearTimeout,
});
new vm.Script(appScript, { filename: "index-inline.js" }).runInContext(context);
const api = windowObject.__AI_WAKU_DOCK_API__;
assert.ok(api, "テストAPIを取得できること");

const defaults = api.defState();
assert.equal(defaults.v, 2, "新規状態はv2であること");
assert.equal(defaults.accounts.length, 2, "新規状態は2アカウントであること");
assert.deepEqual(Array.from(defaults.accounts, (a) => a.svc), ["claude", "gpt"], "ClaudeとChatGPTが1件ずつであること");
console.log("PASS  dynamic account defaults 1 + 1");

const oldAccount = { id: "old", svc: "gpt", name: "保存済み", winH: 5, start: 123, pct5: 40, wDay: 4, wTime: "09:00", wPct: 60, open: false };
const migrated = api.normalizeState({ v: 1, accounts: [oldAccount], theme: "dark", notify: true });
assert.equal(migrated.accounts.length, 1, "既存アカウント数を維持すること");
assert.equal(migrated.accounts[0].name, "保存済み", "既存アカウント内容を維持すること");
assert.equal(migrated.v, 2, "既存状態をv2へ移行すること");
assert.equal(api.normalizeState({ v: 2, accounts: [], theme: "auto", notify: false }).accounts.length, 0, "全アカウント削除後も空状態を維持すること");
console.log("PASS  account migration preserves existing and empty states");

const MS_DAY = 86400000;
const weeklyTimes = ["00:00", "09:00", "18:37", "23:59"];
const weeklyStart = new Date(2026, 0, 1, 0, 0, 0, 0).getTime();
const weeklyEnd = new Date(2027, 0, 1, 0, 0, 0, 0).getTime();
let weeklyCases = 0;
for (let now = weeklyStart; now < weeklyEnd; now += 17 * 60000) {
  for (let dow = 0; dow < 7; dow += 1) {
    for (const time of weeklyTimes) {
      const ts = api.nextWeekly({ wDay: dow, wTime: time }, now);
      const d = new Date(ts);
      const [hh, mm] = time.split(":").map(Number);
      assert.ok(ts > now, "週次リセットが未来であること");
      assert.ok(ts - now <= 7 * MS_DAY, "週次リセットが7日以内であること");
      assert.equal(d.getDay(), dow, "週次リセットの曜日が一致すること");
      assert.equal(d.getHours(), hh, "週次リセットの時が一致すること");
      assert.equal(d.getMinutes(), mm, "週次リセットの分が一致すること");
      weeklyCases += 1;
    }
  }
}
console.log(`PASS  weekly exhaustive ${weeklyCases.toLocaleString("en-US")} cases`);

const now = new Date(2026, 7, 31, 12, 0, 0, 0).getTime();
const local = (year, month, day, hour, minute) => new Date(year, month - 1, day, hour, minute, 0, 0).getTime();
const timeCases = [
  ["2026-09-07T18:00:00Z", Date.parse("2026-09-07T18:00:00Z")],
  ["2026-09-07 18:00", local(2026, 9, 7, 18, 0)],
  ["9月7日 18:00", local(2026, 9, 7, 18, 0)],
  ["あと2時間30分", now + 150 * 60000],
  ["3時間後", now + 180 * 60000],
  ["あと45分", now + 45 * 60000],
  ["Resets in 4 hours", now + 240 * 60000],
  ["23:17", local(2026, 8, 31, 23, 17)],
  ["6:30 PM", local(2026, 8, 31, 18, 30)],
  ["18時", local(2026, 8, 31, 18, 0)],
];
for (const [input, expected] of timeCases) {
  assert.equal(api.resolveTime(input, now), expected, `日時解析: ${input}`);
}
assert.equal(api.resolveTime("5時間の上限に達しました", now), null, "5時間の上限を相対時刻にしないこと");
const nextThursday = api.resolveTime("Thursday at 9:00 AM", now);
assert.equal(new Date(nextThursday).getDay(), 4);
assert.equal(new Date(nextThursday).getHours(), 9);
console.log(`PASS  time parser ${timeCases.length + 2} cases`);

function simplified(hits) {
  return Array.from(hits, ({ pct, kind, ts, svc }) => ({ pct, kind, ts, svc }));
}

const parseCases = [
  { name: "空", text: "", expected: [] },
  { name: "％なし", text: "週間枠\n木曜 9:00", expected: [] },
  { name: "空行あり", text: "Claude\n5時間枠\n42%\nあと2時間30分\n\n週間枠\n80%\n木曜 9:00", expectedKinds: ["five", "week"], expectedPcts: [42, 80], distinctTimes: true },
  { name: "空行なし", text: "Claude\n5時間枠\n10%\n23:17\n週間枠\n20%\n木曜 9:00", expectedKinds: ["five", "week"], expectedPcts: [10, 20], distinctTimes: true },
  { name: "英語", text: "ChatGPT\n5-hour session\n25%\nResets in 4 hours\nWeekly limit\n50%\nThursday at 9:00 AM", expectedKinds: ["five", "week"], expectedPcts: [25, 50], distinctTimes: true },
  { name: "1行に全部", text: "ChatGPT 5h 33% Resets in 4 hours", expectedKinds: ["five"], expectedPcts: [33] },
  { name: "日時が％の上", text: "5時間枠\nリセット 23:17\n65%", expectedKinds: ["five"], expectedPcts: [65], expectedTs: local(2026, 8, 31, 23, 17) },
  { name: "種別不明", text: "利用量\n44%\nあと45分", expectedKinds: ["?"], expectedPcts: [44] },
  { name: "日時なし", text: "週間枠\n71%", expectedKinds: ["week"], expectedPcts: [71], expectedTs: null },
  { name: "範囲外", text: "5時間枠\n120%\nあと2時間", expected: [] },
  { name: "4枠まとめて", text: "Claude\n5時間枠\n11%\nあと1時間\n週間枠\n22%\n木曜 9:00\n5時間枠\n33%\nあと3時間\n週間枠\n44%\n金曜 18:00", expectedKinds: ["five", "week", "five", "week"], expectedPcts: [11, 22, 33, 44] },
];

for (const test of parseCases) {
  const actual = simplified(api.parseUsage(test.text, now));
  if (test.expected) assert.deepEqual(actual, test.expected, test.name);
  if (test.expectedKinds) assert.deepEqual(actual.map((x) => x.kind), test.expectedKinds, `${test.name}: kind`);
  if (test.expectedPcts) assert.deepEqual(actual.map((x) => x.pct), test.expectedPcts, `${test.name}: pct`);
  if (Object.hasOwn(test, "expectedTs")) assert.equal(actual[0].ts, test.expectedTs, `${test.name}: ts`);
  if (test.distinctTimes) assert.notEqual(actual[0].ts, actual[1].ts, `${test.name}: 2枠の日時が異なること`);
}
console.log(`PASS  usage parser ${parseCases.length} cases`);

const xssText = '5時間枠\n35% <img src=x onerror="window.__xss=1"><script>window.__xss=2<\/script>\nあと2時間';
const xssHits = api.parseUsage(xssText, now);
assert.equal(xssHits.length, 1);
assert.match(xssHits[0].line, /<img/);
console.log("PASS  hostile text remains inert parser data");

const notifNow = Date.now();
api.setState({
  v: 1,
  theme: "auto",
  notify: true,
  accounts: [{ id: "test", svc: "gpt", name: "ChatGPT 1", winH: 5, start: notifNow, pct5: 25, wDay: null, wTime: "09:00", wPct: null, open: false }],
});
const title = api.notifTitle();
assert.doesNotMatch(title, /あと|残り|\b(?:in)\b/i, "通知タイトルに相対時間を入れないこと");
assert.match(title, /→\s*\d{1,2}\/\d{1,2}\s+\d{2}:\d{2}/, "通知タイトルに絶対日時を入れること");
console.log("PASS  notification uses absolute time only");

api.setState({
  v: 2,
  theme: "auto",
  notify: true,
  accounts: [
    { id: "c1", svc: "claude", name: "Claude 1", winH: 5, start: null, pct5: null, wDay: null, wTime: "09:00", wPct: null, open: false },
    { id: "c2", svc: "claude", name: "Claude 2", winH: 5, start: null, pct5: null, wDay: null, wTime: "09:00", wPct: null, open: false },
    { id: "g1", svc: "gpt", name: "ChatGPT 1", winH: 5, start: null, pct5: null, wDay: null, wTime: "09:00", wPct: null, open: false },
  ],
});
assert.equal(Array.from(api.notifLines()).length, 3, "通知本文は現在のアカウント数に追従すること");
console.log("PASS  notification follows dynamic account count");

console.log("ALL TESTS PASSED");
