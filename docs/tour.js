const $ = (s) => document.querySelector(s);
const channels = [...document.querySelectorAll(".options button")];
const screen = $(".screen");
const preview = $(".screen img");
const large = $("dialog");
const motion = matchMedia("(prefers-reduced-motion: reduce)");
const isEn = document.documentElement.lang.toLowerCase().startsWith("en");
const assetPrefix = isEn ? "../assets/tour/" : "assets/tour/";
const text = isEn
  ? {
      tips: [
        "Open GitHub from the service list to separate personal tokens, deploy keys and recovery codes.",
        "When you copy a likely secret, history masks the value and unchanged clipboards auto-clear after 30 seconds.",
        "Keep itineraries, drafts and images together in encrypted local notes.",
        "Review detected local coding tools and grant or revoke credential access per tool.",
        "Press ⌘K on Mac and type an action name to jump straight to it.",
      ],
      pause: "Pause demo",
      play: "Play demo",
      alt: (label) => label + " screen using sample data",
      zoom: (label) => "Zoom " + label + " demo",
      detailOpen: "View GitHub group →",
      detailBack: "← Back to services",
      detailTitle: "GitHub credentials",
      copyDefault: "Copy command",
      copyDone: "Copied ✓",
      copyFallback: "Copy manually",
    }
  : {
      tips: [
        "进入 GitHub 平台，区分个人令牌、部署密钥和恢复码。",
        "复制到疑似密钥时，历史记录隐藏原文，未变化的剪贴板默认在 30 秒后清空。",
        "把行程、草稿和图片一起存进加密笔记。",
        "查看本机检测到的开发工具，逐项授予或撤销凭据访问。",
        "在 Mac 上按 ⌘K，输入操作名称就可以跳转。",
      ],
      pause: "暂停演示",
      play: "播放演示",
      alt: (label) => label + "界面，使用模拟数据",
      zoom: (label) => "放大" + label + "演示",
      detailOpen: "查看 GitHub 分组 →",
      detailBack: "← 返回平台列表",
      detailTitle: "GitHub 凭据列表",
      copyDefault: "复制命令",
      copyDone: "已复制 ✓",
      copyFallback: "请手动复制",
    };
const tips = text.tips;
let current = 0;
let running = !motion.matches;
let elapsed = 0;
let timer;
let visible = true;
let last = performance.now();
let selectedImage;
function playState() {
  $("#play").setAttribute("aria-label", running ? text.pause : text.play);
  $("#play path").setAttribute(
    "d",
    running ? "M9 6v12m6-12v12" : "M8 5v14l10-7Z",
  );
  last = performance.now();
  clearInterval(timer);
  if (running && !document.hidden && !large.open && visible) {
    timer = setInterval(() => {
      const now = performance.now();
      elapsed += now - last;
      last = now;
      if (elapsed >= 5500) select(current + 1, false);
      else channels[current].style.setProperty("--progress", elapsed / 5500);
    }, 50);
  }
}
function showImage(name, label) {
  selectedImage = name;
  const src = assetPrefix + name + ".png";
  preview.src = src;
  preview.alt = text.alt(label);
  screen.setAttribute("aria-label", text.zoom(label));
  if (large.open) {
    $("dialog img").src = src;
    $("dialog img").alt = preview.alt;
    $("dialog span").textContent = label;
  }
  if (!motion.matches)
    preview.animate(
      [
        { opacity: 0.36, transform: "scale(1.018)" },
        { opacity: 1, transform: "none" },
      ],
      { duration: 320, easing: "ease-out" },
    );
}
function select(index, manual = true) {
  if (manual) running = false;
  elapsed = 0;
  current = (index + channels.length) % channels.length;
  const active = channels[current];
  const label = active.querySelector("b").textContent;
  channels.forEach((b) => b.setAttribute("aria-pressed", b === active));
  active.style.setProperty("--progress", running ? 0 : 1);
  $("#number").textContent = String(current + 1).padStart(2, "0");
  $("#now").textContent = label;
  $("#tip").textContent = tips[current];
  syncDetail();
  showImage(active.dataset.id, label);
  playState();
}
channels.forEach(
  (b, i) =>
    (b.onclick = () => {
      select(i);
      if (screen.getBoundingClientRect().top < 0)
        $("#demo").scrollIntoView({ block: "center" });
    }),
);
$("#prev").onclick = $("#large-prev").onclick = () => select(current - 1);
$("#next").onclick = $("#large-next").onclick = () => select(current + 1);
$("#play").onclick = () => {
  running = !running;
  if (running && selectedImage === "github") select(0, false);
  else playState();
};
function zoom() {
  $("dialog img").src = preview.src;
  $("dialog img").alt = preview.alt;
  $("dialog span").textContent = $("#now").textContent;
  large.showModal();
  playState();
}
large.onclose = playState;
large.onclick = (e) => {
  if (e.target === large) large.close();
};
screen.onclick = $("#expand-view").onclick = zoom;
document.addEventListener("keydown", (e) => {
  if (!large.open && !e.target.closest(".set,.options")) return;
  if (!["ArrowLeft", "ArrowRight"].includes(e.key)) return;
  e.preventDefault();
  select(current + (e.key === "ArrowRight" ? 1 : -1));
  if (e.target.closest(".options")) channels[current].focus();
});
document.addEventListener("visibilitychange", playState);
motion.onchange = () => {
  if (motion.matches) {
    running = false;
    playState();
  }
};
new IntersectionObserver(([entry]) => {
  visible = entry.isIntersecting;
  playState();
}).observe(screen);
const details = document.createElement("button");
details.textContent = text.detailOpen;
details.className = "detail";
details.onclick = () => {
  if (selectedImage === "github") {
    select(0);
    return;
  }
  running = false;
  playState();
  showImage("github", text.detailTitle);
  details.textContent = text.detailBack;
};
$("#tip").after(details);
const syncDetail = () => {
  details.hidden = current !== 0;
  details.textContent = text.detailOpen;
};

select(0, false);
$("#copy").onclick = async () => {
  try {
    await navigator.clipboard.writeText($("code").textContent);
    $("#copy").textContent = text.copyDone;
  } catch {
    const range = document.createRange();
    range.selectNodeContents($("code"));
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    $("#copy").textContent = text.copyFallback;
  }
  setTimeout(() => ($("#copy").textContent = text.copyDefault), 2200);
};
// Anonymous website counts & active browser counts; no URL, referrer, identity or credentials leave the page.
(() => {
  if (
    location.origin !== "https://ky.webkubor.online" ||
    (location.pathname !== "/" &&
      location.pathname !== "/en/" &&
      location.pathname !== "/en")
  )
    return;
  const ENDPOINT = "https://api.webkubor.online/v1/analytics/events";
  const OPT_OUT_KEY = "kyvault-analytics";
  const ACTIVE_KEY = "kyvault-analytics-active";
  const RW_CHECK_KEY = "kyvault-analytics-rw";
  const isProbe = new URLSearchParams(location.search).get("cs_probe") === "1";
  let activeInFlight = false;
  let probeMarker = {};

  function isOptedOut() {
    if (
      navigator.doNotTrack === "1" ||
      window.doNotTrack === "1" ||
      navigator.globalPrivacyControl === true
    )
      return true;
    try {
      return localStorage.getItem(OPT_OUT_KEY) === "off";
    } catch {
      return true;
    }
  }

  function utcPeriods(now) {
    const y = now.getUTCFullYear();
    const m = String(now.getUTCMonth() + 1).padStart(2, "0");
    const d = String(now.getUTCDate()).padStart(2, "0");
    const thu = new Date(Date.UTC(y, now.getUTCMonth(), now.getUTCDate()));
    thu.setUTCDate(thu.getUTCDate() + 4 - (thu.getUTCDay() || 7));
    const isoYear = thu.getUTCFullYear();
    const yearStart = Date.UTC(isoYear, 0, 1);
    const isoWeek = Math.ceil(((thu.getTime() - yearStart) / 86400000 + 1) / 7);
    return {
      day: `${y}-${m}-${d}`,
      week: `${isoYear}-W${String(isoWeek).padStart(2, "0")}`,
      month: `${y}-${m}`,
    };
  }

  async function postEvent(event, properties) {
    const payload = {
      project: "kyvault",
      event_id: crypto.randomUUID(),
      event,
      properties,
    };
    if (isProbe) payload.is_probe = true;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    try {
      const res = await fetch(ENDPOINT, {
        method: "POST",
        credentials: "omit",
        referrerPolicy: "no-referrer",
        headers: { "content-type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify(payload),
      });
      return Boolean(res && res.status >= 200 && res.status < 300);
    } catch {
      return false;
    } finally {
      clearTimeout(timeout);
    }
  }

  function readMarker() {
    if (isProbe) return { ...probeMarker };
    try {
      const raw = localStorage.getItem(ACTIVE_KEY);
      if (raw === null) return {};
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
      return parsed;
    } catch {
      return null;
    }
  }

  function canWriteStorage() {
    if (isProbe) return true;
    try {
      localStorage.setItem(RW_CHECK_KEY, "1");
      localStorage.removeItem(RW_CHECK_KEY);
      return true;
    } catch {
      return false;
    }
  }

  function writeMarker(marker) {
    if (isProbe) {
      probeMarker = { ...marker };
      return true;
    }
    try {
      localStorage.setItem(ACTIVE_KEY, JSON.stringify(marker));
      return true;
    } catch {
      return false;
    }
  }

  async function reportActive() {
    if (activeInFlight || isOptedOut()) return;
    activeInFlight = true;
    try {
      const marker = readMarker();
      if (!marker) return;
      const stamp = utcPeriods(new Date());
      const due = [];
      if (!marker.n) due.push("new");
      if (marker.d !== stamp.day) due.push("day");
      if (marker.w !== stamp.week) due.push("week");
      if (marker.m !== stamp.month) due.push("month");
      if (due.length === 0 || !canWriteStorage()) return;

      for (const period of due) {
        if (isOptedOut()) return;
        const ok = await postEvent("user_active", { period });
        if (!ok) continue;
        if (period === "new") marker.n = 1;
        else if (period === "day") marker.d = stamp.day;
        else if (period === "week") marker.w = stamp.week;
        else if (period === "month") marker.m = stamp.month;
        if (!writeMarker(marker)) return;
      }
    } finally {
      activeInFlight = false;
    }
  }

  try {
    if (isOptedOut()) return;
    void postEvent("page.view", {});
    void reportActive();
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden) void reportActive();
    });
    window.addEventListener("focus", () => {
      if (!document.hidden) void reportActive();
    });
  } catch {
    /* Measurement must never interrupt browsing. */
  }
})();
