(function () {
  "use strict";

  const state = {
    data: null,
    source: "",
    busy: false,
  };

  const $ = (id) => document.getElementById(id);

  function toast(message) {
    const el = $("toast");
    if (!el) return;
    el.textContent = message;
    el.classList.add("show");
    clearTimeout(toast._t);
    toast._t = setTimeout(() => el.classList.remove("show"), 2400);
  }

  function escapeHtml(text) {
    return String(text || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function formatTime(ms) {
    if (!ms) return "";
    return new Intl.DateTimeFormat("zh-CN", {
      timeZone: "Asia/Shanghai",
      hour: "2-digit",
      minute: "2-digit",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date(ms));
  }

  function pickEveningSummary() {
    const summaries =
      state.data && state.data.summaries && typeof state.data.summaries === "object"
        ? state.data.summaries
        : {};
    const today = BabyChatStore.shanghaiDate();
    if (summaries[today]) return summaries[today];
    const keys = Object.keys(summaries).sort();
    if (!keys.length) return null;
    return summaries[keys[keys.length - 1]];
  }

  function setLoading(show, title, sub) {
    const overlay = $("loadingOverlay");
    if (!overlay) return;
    if (show) {
      $("loadingTitle").textContent = title || "处理中";
      $("loadingSub").textContent = sub || "请稍候…";
      overlay.hidden = false;
      document.body.classList.add("is-loading");
    } else {
      overlay.hidden = true;
      document.body.classList.remove("is-loading");
    }
  }

  async function withLoading(title, sub, work) {
    if (state.busy) return null;
    state.busy = true;
    setLoading(true, title, sub);
    try {
      return await work();
    } finally {
      state.busy = false;
      setLoading(false);
    }
  }

  function liveAge() {
    const cfg = (state.data && state.data.config) || {};
    const days = BabyChatStore.ageDaysOn(cfg.birthDate);
    return {
      name: cfg.name || "葫芦宝",
      days,
      label: BabyChatStore.ageLabel(days),
    };
  }

  function renderEvening() {
    const body = $("eveningBody");
    if (!body) return;
    if (!state.data) {
      body.className = "evening-body is-empty";
      body.textContent = "加载中…";
      return;
    }

    const age = liveAge();
    $("brandName").textContent = age.name;

    const item = pickEveningSummary();
    const today = BabyChatStore.shanghaiDate();
    let pushMeta = "今晚 22:00 后推送到企业微信（仅年龄）";
    if (item) {
      const isToday = item.date === today;
      const pushState = item.pushedAt
        ? `已推送 · ${formatTime(item.pushedAt)}`
        : item.pushError
          ? `未推送：${item.pushError}`
          : "已生成，待推送";
      const pushedAge = item.ageLabel || "";
      pushMeta = isToday
        ? `${pushState}${pushedAge ? ` · ${pushedAge}` : ""}`
        : `${item.date || ""} · ${pushState}${pushedAge ? ` · ${pushedAge}` : ""}`;
    }

    body.className = "evening-body";
    body.innerHTML = `
      <div class="age-hero">${escapeHtml(age.label)}</div>
      <div class="age-sub">第 ${age.days == null ? "—" : age.days} 天 · ${escapeHtml(today)}</div>
      <div class="evening-meta">${escapeHtml(pushMeta)}</div>
    `;
  }

  function render() {
    if (!state.data) return;
    renderEvening();
  }

  async function reload(options) {
    const opts = options || {};
    const run = async () => {
      const loaded = await BabyChatStore.loadRaw();
      state.data = loaded.data;
      state.source = loaded.source;
      render();
    };
    if (opts.silent || state.busy) {
      await run();
      return;
    }
    await withLoading("同步中", "正在拉取…", run);
  }

  async function boot() {
    try {
      await withLoading("加载中", "正在打开…", async () => {
        await reload({ silent: true });
      });
    } catch (error) {
      toast(error.message || "加载失败");
      const body = $("eveningBody");
      if (body) {
        body.className = "evening-body is-empty";
        body.textContent = "加载失败，请检查网络或配置";
      }
    }
  }

  boot();
})();
