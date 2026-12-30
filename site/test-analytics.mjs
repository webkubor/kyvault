import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const tourSource = readFileSync(new URL("../docs/tour.js", import.meta.url), "utf8");

function makeStorage(initial = {}, { failRead = false, failWrite = false } = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    getItem(key) {
      if (failRead) throw new Error("storage read disabled");
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      if (failWrite) throw new Error("storage write disabled");
      map.set(key, String(value));
    },
    removeItem(key) {
      map.delete(key);
    },
  };
}

function createFakeDom(docListeners, winListeners) {
  const makeEl = () => ({
    dataset: { id: "vault" },
    style: { setProperty() {} },
    hidden: false,
    open: false,
    src: "",
    alt: "",
    textContent: "Vault",
    className: "",
    setAttribute() {},
    getBoundingClientRect: () => ({ top: 100 }),
    scrollIntoView() {},
    focus() {},
    after() {},
    animate() {},
    showModal() {},
    close() {},
    querySelector: () => ({ textContent: "Vault", setAttribute() {} }),
  });
  const elements = new Map();
  const getEl = (s) => {
    if (!elements.has(s)) elements.set(s, makeEl());
    return elements.get(s);
  };
  return {
    documentElement: { lang: "zh-CN" },
    hidden: false,
    querySelector: (s) => getEl(s),
    querySelectorAll: (s) => (s === ".options button" ? [makeEl()] : []),
    createElement: () => makeEl(),
    createRange: () => ({ selectNodeContents() {} }),
    addEventListener(type, fn) {
      (docListeners[type] ??= []).push(fn);
    },
  };
}

function runTour({
  url = "https://ky.webkubor.online/",
  nowIso = "2026-12-30T10:00:00Z",
  dnt = null,
  gpc = false,
  storage = makeStorage(),
  fetchImpl,
} = {}) {
  const parsed = new URL(url);
  const docListeners = {};
  const winListeners = {};
  let currentNow = Date.parse(nowIso);
  const RealDate = Date;
  class FakeDate extends RealDate {
    constructor(...args) {
      super(...(args.length === 0 ? [currentNow] : args));
    }
    static now() {
      return currentNow;
    }
  }

  const requests = [];
  const defaultFetch = async (endpoint, init) => {
    const body = JSON.parse(init.body);
    requests.push({ endpoint, init, body });
    return { ok: true, status: 200 };
  };

  const doc = createFakeDom(docListeners, winListeners);
  const sandbox = {
    URL,
    URLSearchParams,
    Date: FakeDate,
    AbortController,
    setTimeout,
    clearTimeout,
    setInterval: () => 0,
    clearInterval() {},
    performance: { now: () => 0 },
    crypto: globalThis.crypto,
    location: {
      origin: parsed.origin,
      pathname: parsed.pathname,
      search: parsed.search,
      href: parsed.href,
    },
    navigator: {
      doNotTrack: dnt,
      globalPrivacyControl: gpc,
      clipboard: { writeText: async () => {} },
    },
    localStorage: storage,
    document: doc,
    matchMedia: () => ({ matches: true, onchange: null }),
    IntersectionObserver: class {
      observe() {}
    },
    getSelection: () => ({ removeAllRanges() {}, addRange() {} }),
    fetch: async (endpoint, init) => {
      if (fetchImpl) return fetchImpl(endpoint, init, requests);
      return defaultFetch(endpoint, init);
    },
    addEventListener(type, fn) {
      (winListeners[type] ??= []).push(fn);
    },
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.runInNewContext(tourSource, sandbox);

  return {
    requests,
    storage,
    setNow(iso) {
      currentNow = Date.parse(iso);
    },
    async triggerVisible() {
      doc.hidden = false;
      for (const fn of docListeners.visibilitychange || []) fn();
      await flush();
    },
    async triggerFocus() {
      for (const fn of winListeners.focus || []) fn();
      await flush();
    },
  };
}

const flush = () => new Promise((r) => setTimeout(r, 25));

// 1. First visit sends page.view + user_active (new, day, week, month) without is_probe.
{
  const storage = makeStorage();
  const ctx = runTour({ storage, nowIso: "2026-12-30T10:00:00Z" });
  await flush();
  const events = ctx.requests.map((r) => [r.body.event, r.body.properties?.period ?? null]);
  assert.deepEqual(events, [
    ["page.view", null],
    ["user_active", "new"],
    ["user_active", "day"],
    ["user_active", "week"],
    ["user_active", "month"],
  ]);
  assert.ok(ctx.requests.every((r) => !("is_probe" in r.body)));
  const marker = JSON.parse(storage.getItem("kyvault-analytics-active"));
  assert.deepEqual(marker, { d: "2026-12-30", w: "2026-W53", m: "2026-12", n: 1 });
}

// 2. Second visit same UTC day sends page.view only; zero user_active.
{
  const storage = makeStorage({
    "kyvault-analytics-active": JSON.stringify({
      d: "2026-12-30",
      w: "2026-W53",
      m: "2026-12",
      n: 1,
    }),
  });
  const ctx = runTour({ storage, nowIso: "2026-12-30T23:30:00Z" });
  await flush();
  assert.deepEqual(
    ctx.requests.map((r) => r.body.event),
    ["page.view"],
  );
}

// 3. Cross-day (in open tab via visibilitychange), cross-month (same ISO week), and cross-week.
{
  const storage = makeStorage({
    "kyvault-analytics-active": JSON.stringify({
      d: "2026-12-30",
      w: "2026-W53",
      m: "2026-12",
      n: 1,
    }),
  });
  const ctx = runTour({ storage, nowIso: "2026-12-30T23:55:00Z" });
  await flush();
  ctx.requests.length = 0;

  // Cross UTC midnight into 2026-12-31 (same week & month): only day.
  ctx.setNow("2026-12-31T00:05:00Z");
  await ctx.triggerVisible();
  assert.deepEqual(
    ctx.requests.map((r) => [r.body.event, r.body.properties.period]),
    [["user_active", "day"]],
  );

  // Cross month/year into 2027-01-01 (Friday, still ISO week 2026-W53): day + month.
  ctx.requests.length = 0;
  ctx.setNow("2027-01-01T01:00:00Z");
  await ctx.triggerFocus();
  assert.deepEqual(
    ctx.requests.map((r) => [r.body.event, r.body.properties.period]),
    [
      ["user_active", "day"],
      ["user_active", "month"],
    ],
  );

  // Cross ISO week into 2027-01-04 (Monday, 2027-W01): day + week.
  ctx.requests.length = 0;
  ctx.setNow("2027-01-04T08:00:00Z");
  await ctx.triggerVisible();
  assert.deepEqual(
    ctx.requests.map((r) => [r.body.event, r.body.properties.period]),
    [
      ["user_active", "day"],
      ["user_active", "week"],
    ],
  );
}

// 4. Failed HTTP (503) does not write marker; next attempt retries and succeeds.
{
  const storage = makeStorage();
  let failActive = true;
  const ctx = runTour({
    storage,
    nowIso: "2026-12-30T10:00:00Z",
    fetchImpl: async (endpoint, init, requests) => {
      const body = JSON.parse(init.body);
      requests.push({ endpoint, init, body });
      if (body.event === "user_active" && failActive) return { ok: false, status: 503 };
      return { ok: true, status: 200 };
    },
  });
  await flush();
  assert.equal(storage.getItem("kyvault-analytics-active"), null);

  failActive = false;
  ctx.requests.length = 0;
  await ctx.triggerVisible();
  assert.deepEqual(
    ctx.requests.map((r) => r.body.properties.period),
    ["new", "day", "week", "month"],
  );
  assert.ok(storage.getItem("kyvault-analytics-active"));

  ctx.requests.length = 0;
  await ctx.triggerFocus();
  assert.equal(ctx.requests.length, 0);
}

// 5. Single in-flight guard blocks concurrent duplicate active reports.
{
  const storage = makeStorage();
  let releaseFirst;
  const firstPending = new Promise((r) => {
    releaseFirst = r;
  });
  let activeCalls = 0;
  const ctx = runTour({
    storage,
    nowIso: "2026-12-30T10:00:00Z",
    fetchImpl: async (endpoint, init, requests) => {
      const body = JSON.parse(init.body);
      requests.push({ endpoint, init, body });
      if (body.event === "user_active") {
        activeCalls += 1;
        if (activeCalls === 1) await firstPending;
      }
      return { ok: true, status: 200 };
    },
  });
  await flush();
  // Fire overlapping focus/visibility triggers while first user_active is still in flight.
  void ctx.triggerFocus();
  void ctx.triggerVisible();
  releaseFirst();
  await flush();
  const activeEvents = ctx.requests
    .filter((r) => r.body.event === "user_active")
    .map((r) => r.body.properties.period);
  assert.deepEqual(activeEvents, ["new", "day", "week", "month"]);
}

// 6. Opt-out (DNT=1, GPC=true, kyvault-analytics=off) sends nothing and writes no marker.
for (const cfg of [
  { dnt: "1", storage: makeStorage() },
  { gpc: true, storage: makeStorage() },
  { storage: makeStorage({ "kyvault-analytics": "off" }) },
]) {
  const ctx = runTour(cfg);
  await flush();
  assert.equal(ctx.requests.length, 0);
  assert.equal(cfg.storage.getItem("kyvault-analytics-active"), null);
}

// 7. Probe mode (?cs_probe=1) sets is_probe=true and never reads or writes real marker.
{
  const existing = JSON.stringify({ d: "2026-12-30", w: "2026-W53", m: "2026-12", n: 1 });
  const storage = makeStorage({ "kyvault-analytics-active": existing });
  const ctx = runTour({
    url: "https://ky.webkubor.online/en/?cs_probe=1",
    storage,
    nowIso: "2026-12-30T10:00:00Z",
  });
  await flush();
  assert.equal(ctx.requests.length, 5);
  assert.ok(ctx.requests.every((r) => r.body.is_probe === true));
  assert.equal(storage.getItem("kyvault-analytics-active"), existing);
}

// 8. Corrupted marker or unwritable storage blocks user_active completely.
{
  const badJson = makeStorage({ "kyvault-analytics-active": "{broken" });
  const ctx1 = runTour({ storage: badJson });
  await flush();
  assert.deepEqual(
    ctx1.requests.map((r) => r.body.event),
    ["page.view"],
  );

  const roStorage = makeStorage({}, { failWrite: true });
  const ctx2 = runTour({ storage: roStorage });
  await flush();
  assert.deepEqual(
    ctx2.requests.map((r) => r.body.event),
    ["page.view"],
  );
}

console.log("PASS website analytics: page.view, user_active dedup, cross-period, retry, single in-flight, opt-out, probe isolation, storage fail-closed");
