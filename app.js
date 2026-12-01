(() => {
  const STORAGE_KEY = "kr_forensics_deadlines_v1";
  const THEME_KEY = "kr_forensics_theme_v1";

  const CATEGORIES = [
    "수사기관",
    "연구기관",
    "중앙부처·특사경",
    "행정조사·사정",
    "감독·공공기관",
    "보안·정보기관",
    "지자체·군"
  ];

  const ELIGIBILITIES = [
    "학사(경력0년)",
    "석사(경력0년)",
    "경력필수(2~3년↑)",
    "자격증필수"
  ];

  const STATUSES = [
    { key: "confirmed", label: "확정" },
    { key: "estimated", label: "예상(정기)" },
    { key: "rolling", label: "수시(모니터링)" }
  ];

  let items = loadItems();
  let state = {
    categories: new Set(CATEGORIES),
    eligibilities: new Set(ELIGIBILITIES),
    statuses: new Set(STATUSES.map(s => s.key)),
    starredOnly: false,
    search: "",
    sort: "deadline",
    preset: "all",
    pastCollapsed: false
  };

  // DOM refs
  const elClock = document.getElementById("live-kst-clock");
  const elCatPills = document.getElementById("filter-category");
  const elEligPills = document.getElementById("filter-eligibility");
  const elStatusPills = document.getElementById("filter-status");
  const elSearch = document.getElementById("search-input");
  const elSort = document.getElementById("sort-select");
  const elUpcomingList = document.getElementById("upcoming-list");
  const elRollingList = document.getElementById("rolling-list");
  const elRollingSection = document.getElementById("rolling-section");
  const elPastList = document.getElementById("past-list");
  const elPastSection = document.getElementById("past-section");
  const elUpcomingCount = document.getElementById("upcoming-count");
  const elRollingCount = document.getElementById("rolling-count");
  const elPastCount = document.getElementById("past-count");

  const elStatConfirmed = document.getElementById("stat-confirmed");
  const elStatEstimated = document.getElementById("stat-estimated");
  const elStatRolling = document.getElementById("stat-rolling");
  const elStatNextName = document.getElementById("stat-next-name");
  const elStatNextCountdown = document.getElementById("stat-next-countdown");

  // Modal refs
  const elBackdrop = document.getElementById("modal-backdrop");
  const elModalTitle = document.getElementById("modal-title");
  const elForm = document.getElementById("item-form");
  const elDeleteBtn = document.getElementById("btn-delete-item");

  // ---------- Storage + Auto-Confirm Merge ----------
  function applyAutoConfirmed(list) {
    const live = window.LIVE_NOTICES || {};
    const autoMap = live.autoConfirmed || {};
    const autoNew = Array.isArray(live.autoNewCards) ? live.autoNewCards : [];

    // 1) Remove stale previously-injected auto cards no longer active in live_notices.js
    const activeAutoIds = new Set(autoNew.map(c => c.id));
    let merged = list.filter(item => !item.id.startsWith("auto-gojobs-") || activeAutoIds.has(item.id));

    // 2) Auto-promote matching 예상/수시 cards -> 확정 (unless user manually edited it)
    merged = merged.map(item => {
      const patch = autoMap[item.id];
      if (!patch || item.manualOverride) return item;
      return {
        ...item,
        status: "confirmed",
        autoConfirmed: true,
        role: patch.role || item.role,
        start: patch.start || item.start,
        end: patch.end || item.end,
        periodNote: patch.periodNote || item.periodNote,
        url: patch.url || item.url,
        urlLabel: patch.urlLabel || item.urlLabel
      };
    });

    // 3) Inject newly detected active agency notices (e.g. 국과수/신규기관 나라일터 진행중 공고)
    const existingIds = new Set(merged.map(i => i.id));
    autoNew.forEach(card => {
      if (!existingIds.has(card.id)) {
        merged.unshift({ ...card, autoConfirmed: true });
      }
    });

    return merged;
  }

  function loadItems() {
    const defaults = JSON.parse(JSON.stringify(window.DEFAULT_DEADLINES || []));
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          const existingIds = new Set(parsed.map(i => i.id));
          const added = defaults.filter(d => !existingIds.has(d.id));
          return applyAutoConfirmed(added.length ? [...parsed, ...added] : parsed);
        }
      }
    } catch (e) {
      console.warn("localStorage load failed:", e);
    }
    return applyAutoConfirmed(defaults);
  }

  function saveItems() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
    } catch (e) {
      console.warn("localStorage save failed:", e);
    }
  }

  // ---------- URL Query Sync (sec-deadlines style) ----------
  function loadStateFromURL() {
    const params = new URLSearchParams(window.location.search);
    if (params.has("category")) {
      const vals = params.get("category").split(",").filter(v => CATEGORIES.includes(v));
      if (vals.length) state.categories = new Set(vals);
    }
    if (params.has("elig")) {
      const vals = params.get("elig").split(",").filter(v => ELIGIBILITIES.includes(v));
      if (vals.length) state.eligibilities = new Set(vals);
    }
    if (params.has("status")) {
      const validKeys = STATUSES.map(s => s.key);
      const vals = params.get("status").split(",").filter(v => validKeys.includes(v));
      if (vals.length) state.statuses = new Set(vals);
    }
    if (params.get("starred") === "1") state.starredOnly = true;
    if (params.has("q")) {
      state.search = params.get("q");
      elSearch.value = state.search;
    }
  }

  function syncURL() {
    const params = new URLSearchParams();
    if (state.categories.size !== CATEGORIES.length) {
      params.set("category", [...state.categories].join(","));
    }
    if (state.eligibilities.size !== ELIGIBILITIES.length) {
      params.set("elig", [...state.eligibilities].join(","));
    }
    if (state.statuses.size !== STATUSES.length) {
      params.set("status", [...state.statuses].join(","));
    }
    if (state.starredOnly) params.set("starred", "1");
    if (state.search.trim()) params.set("q", state.search.trim());
    const qs = params.toString();
    const newUrl = qs ? `${window.location.pathname}?${qs}` : window.location.pathname;
    try {
      window.history.replaceState(null, "", newUrl);
    } catch (_) {
      // file:// protocol may ignore replaceState in some browsers
    }
  }

  // ---------- Time & Calendar Diff (월, 일, 시간, 분) ----------
  function pad2(n) {
    return String(n).padStart(2, "0");
  }

  function formatKSTClock(date) {
    const kst = new Date(date.getTime() + (date.getTimezoneOffset() + 540) * 60000);
    const y = kst.getFullYear();
    const m = pad2(kst.getMonth() + 1);
    const d = pad2(kst.getDate());
    const hh = pad2(kst.getHours());
    const mm = pad2(kst.getMinutes());
    const ss = pad2(kst.getSeconds());
    return `현재 ${y}.${m}.${d} ${hh}:${mm}:${ss} KST`;
  }

  function formatDateShort(isoStr) {
    if (!isoStr) return "";
    const dt = new Date(isoStr);
    if (Number.isNaN(dt.getTime())) return "";
    const kst = new Date(dt.getTime() + (dt.getTimezoneOffset() + 540) * 60000);
    const days = ["일", "월", "화", "수", "목", "금", "토"];
    return `${kst.getFullYear()}.${pad2(kst.getMonth() + 1)}.${pad2(kst.getDate())}(${days[kst.getDay()]}) ${pad2(kst.getHours())}:${pad2(kst.getMinutes())}`;
  }

  /**
   * Calendar-accurate diff between `now` and `target` in months, days, hours, minutes, seconds.
   */
  function computeCountdownParts(nowMs, targetMs) {
    if (targetMs <= nowMs) {
      return { passed: true, months: 0, days: 0, hours: 0, minutes: 0, seconds: 0, totalDays: 0 };
    }
    // Convert both to KST wall-clock components so month rollovers follow KST calendar
    const offset = (new Date().getTimezoneOffset() + 540) * 60000;
    const start = new Date(nowMs + offset);
    const end = new Date(targetMs + offset);

    let months = (end.getFullYear() - start.getFullYear()) * 12 + (end.getMonth() - start.getMonth());
    const anchor = new Date(start.getTime());
    anchor.setMonth(anchor.getMonth() + months);

    if (anchor.getTime() > end.getTime()) {
      months -= 1;
      anchor.setTime(start.getTime());
      anchor.setMonth(anchor.getMonth() + months);
    }

    let remSec = Math.floor((end.getTime() - anchor.getTime()) / 1000);
    const days = Math.floor(remSec / 86400);
    remSec -= days * 86400;
    const hours = Math.floor(remSec / 3600);
    remSec -= hours * 3600;
    const minutes = Math.floor(remSec / 60);
    const seconds = remSec - minutes * 60;

    const totalDays = Math.floor((targetMs - nowMs) / 86400000);
    return { passed: false, months, days, hours, minutes, seconds, totalDays };
  }

  function formatCountdownText(parts) {
    if (parts.passed) return "마감됨";
    const segs = [];
    if (parts.months > 0) segs.push(`${parts.months}개월`);
    segs.push(`${parts.days}일`);
    segs.push(`${pad2(parts.hours)}시간`);
    segs.push(`${pad2(parts.minutes)}분`);
    return segs.join(" ");
  }

  function getItemTiming(item, nowMs) {
    if (item.status === "rolling" || !item.end) {
      return { phase: "rolling", targetMs: Infinity };
    }
    const startMs = item.start ? new Date(item.start).getTime() : null;
    const endMs = new Date(item.end).getTime();
    if (Number.isNaN(endMs)) {
      return { phase: "rolling", targetMs: Infinity };
    }
    if (nowMs > endMs) {
      return { phase: "past", startMs, endMs, targetMs: endMs };
    }
    if (startMs && nowMs >= startMs && nowMs <= endMs) {
      return { phase: "open", startMs, endMs, targetMs: endMs };
    }
    return { phase: "upcoming", startMs, endMs, targetMs: endMs };
  }

  // ---------- ICS Calendar Export ----------
  function downloadICS(item) {
    if (!item.end) return;
    const toICSDate = (iso) => {
      const d = new Date(iso);
      return d.toISOString().replace(/[-:]/g, "").split(".")[0] + "Z";
    };
    const dtStart = item.start ? toICSDate(item.start) : toICSDate(item.end);
    const dtEnd = toICSDate(item.end);
    const summary = `[${item.status === "confirmed" ? "확정" : "예상"}] ${item.agency} - ${item.role}`;
    const desc = `${item.periodNote || ""}\\nURL: ${item.url || ""}\\n학사: ${item.bachelorReq || ""}\\n석사: ${item.masterReq || ""}`;

    const ics = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//KR Forensics Deadlines//KO",
      "BEGIN:VEVENT",
      `UID:${item.id}@kr-forensics-deadlines`,
      `DTSTAMP:${toICSDate(new Date().toISOString())}`,
      `DTSTART:${dtStart}`,
      `DTEND:${dtEnd}`,
      `SUMMARY:${summary}`,
      `DESCRIPTION:${desc}`,
      `URL:${item.url || ""}`,
      "BEGIN:VALARM",
      "TRIGGER:-P2D",
      "ACTION:DISPLAY",
      `DESCRIPTION:${summary} 마감 2일 전!`,
      "END:VALARM",
      "END:VEVENT",
      "END:VCALENDAR"
    ].join("\r\n");

    const blob = new Blob([ics], { type: "text/calendar;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${item.id}.ics`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  // ---------- Filter Pills ----------
  function renderFilters() {
    elCatPills.innerHTML = "";
    CATEGORIES.forEach(cat => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `pill ${state.categories.has(cat) ? "active" : ""}`;
      btn.textContent = cat;
      btn.addEventListener("click", () => {
        toggleSet(state.categories, cat, CATEGORIES);
        clearActivePreset();
        syncURL();
        renderAll();
      });
      elCatPills.appendChild(btn);
    });

    elEligPills.innerHTML = "";
    ELIGIBILITIES.forEach(elig => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `pill ${state.eligibilities.has(elig) ? "active" : ""}`;
      btn.textContent = elig;
      btn.addEventListener("click", () => {
        toggleSet(state.eligibilities, elig, ELIGIBILITIES);
        clearActivePreset();
        syncURL();
        renderAll();
      });
      elEligPills.appendChild(btn);
    });

    elStatusPills.innerHTML = "";
    STATUSES.forEach(st => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `pill ${state.statuses.has(st.key) ? "active" : ""}`;
      btn.textContent = st.label;
      btn.addEventListener("click", () => {
        toggleSet(state.statuses, st.key, STATUSES.map(s => s.key));
        clearActivePreset();
        syncURL();
        renderAll();
      });
      elStatusPills.appendChild(btn);
    });
  }

  function toggleSet(set, val, allValues) {
    if (set.size === allValues.length) {
      // sec-deadlines style: clicking one when all are selected isolates that one
      set.clear();
      set.add(val);
    } else if (set.has(val)) {
      set.delete(val);
      if (set.size === 0) allValues.forEach(v => set.add(v));
    } else {
      set.add(val);
    }
  }

  function clearActivePreset() {
    state.preset = "custom";
    document.querySelectorAll(".preset-btn[data-preset]").forEach(b => b.classList.remove("active"));
  }

  function applyPreset(preset) {
    state.preset = preset;
    state.starredOnly = false;
    state.categories = new Set(CATEGORIES);
    state.eligibilities = new Set(ELIGIBILITIES);
    state.statuses = new Set(STATUSES.map(s => s.key));

    if (preset === "grad2027") {
      state.eligibilities = new Set(["석사(경력0년)", "학사(경력0년)"]);
    } else if (preset === "bachelor0") {
      state.eligibilities = new Set(["학사(경력0년)"]);
    } else if (preset === "confirmed") {
      state.statuses = new Set(["confirmed"]);
    } else if (preset === "starred") {
      state.starredOnly = true;
    }

    document.querySelectorAll(".preset-btn[data-preset]").forEach(b => {
      b.classList.toggle("active", b.dataset.preset === preset);
    });
    syncURL();
    renderAll();
  }

  // ---------- Filtering & Sorting ----------
  function matchesFilter(item) {
    if (!state.categories.has(item.category)) return false;
    if (!state.statuses.has(item.status)) return false;
    if (state.starredOnly && !item.starred) return false;

    const itemEligs = Array.isArray(item.eligibility) ? item.eligibility : [];
    if (state.eligibilities.size < ELIGIBILITIES.length) {
      const hasMatch = itemEligs.some(e => state.eligibilities.has(e));
      if (!hasMatch) return false;
    }

    const q = state.search.trim().toLowerCase();
    if (q) {
      const hay = [
        item.category,
        item.agency,
        item.role,
        item.periodNote,
        item.bachelorReq,
        item.masterReq,
        item.process,
        ...itemEligs
      ].join(" ").toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  }

  function sortItems(list, nowMs) {
    const statusWeight = { confirmed: 0, estimated: 1, rolling: 2 };
    return [...list].sort((a, b) => {
      if (state.sort === "agency") {
        return a.agency.localeCompare(b.agency, "ko");
      }
      if (state.sort === "category") {
        const c = a.category.localeCompare(b.category, "ko");
        if (c !== 0) return c;
        return a.agency.localeCompare(b.agency, "ko");
      }
      if (state.sort === "status") {
        const sw = (statusWeight[a.status] ?? 9) - (statusWeight[b.status] ?? 9);
        if (sw !== 0) return sw;
      }
      // default: deadline soonest first
      const ta = getItemTiming(a, nowMs).targetMs;
      const tb = getItemTiming(b, nowMs).targetMs;
      if (ta !== tb) return ta - tb;
      return (b.starred ? 1 : 0) - (a.starred ? 1 : 0);
    });
  }

  // ---------- Card Rendering ----------
  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function buildCard(item, nowMs) {
    const timing = getItemTiming(item, nowMs);
    const statusClass =
      timing.phase === "past"
        ? "status-past"
        : timing.phase === "open"
        ? "status-open"
        : `status-${item.status}`;

    const statusBadge = (() => {
      if (timing.phase === "past") return `<span class="badge badge-cat">마감됨</span>`;
      if (timing.phase === "open") {
        return `<span class="badge badge-open">● 접수 중 (${item.status === "confirmed" ? "확정" : "예상"})</span>`;
      }
      if (item.status === "confirmed") return `<span class="badge badge-confirmed">확정 공고</span>`;
      if (item.status === "estimated") return `<span class="badge badge-estimated">예상 정기</span>`;
      return `<span class="badge badge-rolling">수시 모니터링</span>`;
    })();

    const eligBadges = (item.eligibility || [])
      .map(e => {
        const hl = e === "석사(경력0년)" || e === "학사(경력0년)";
        return `<span class="badge ${hl ? "badge-elig-highlight" : "badge-elig"}">${escapeHtml(e)}</span>`;
      })
      .join("");

    // Period line
    let periodHtml = "";
    if (item.start && item.end) {
      const prefix = item.status === "confirmed" ? "확정 모집기간" : "예상 모집기간";
      periodHtml = `<span class="period-label">${prefix}:</span> <span class="mono">${formatDateShort(item.start)} ~ ${formatDateShort(item.end)}</span>`;
      if (item.periodNote) {
        periodHtml += ` <span class="divider">·</span> <span>${escapeHtml(item.periodNote)}</span>`;
      }
    } else {
      periodHtml = `<span class="period-label">모집 패턴:</span> <span>${escapeHtml(item.periodNote || "수시 채용 — 나라일터/기관 사이트 확인")}</span>`;
    }

    // Countdown box
    let countdownHtml = "";
    if (timing.phase === "rolling") {
      countdownHtml = `
        <div class="countdown-box">
          <div class="countdown-caption">상시 모니터링</div>
          <div class="countdown-value mono">수시 공고</div>
          <div class="countdown-sub">공고 확인 시 '일정 수정'으로 확정 등록</div>
        </div>
      `;
    } else if (timing.phase === "past") {
      countdownHtml = `
        <div class="countdown-box">
          <div class="countdown-caption">접수 마감</div>
          <div class="countdown-value mono">종료됨</div>
          <div class="countdown-sub mono">${formatDateShort(item.end)}</div>
        </div>
      `;
    } else {
      const endParts = computeCountdownParts(nowMs, timing.endMs);
      const isUrgent = item.status === "confirmed" && endParts.totalDays <= 14;
      const boxClass = timing.phase === "open" ? "live-open" : isUrgent ? "urgent" : "";
      const caption =
        timing.phase === "open"
          ? "접수 마감까지 남은 시간"
          : item.status === "confirmed"
          ? "확정 마감까지 남은 시간"
          : "예상 마감까지 남은 시간";

      let subText = `D-${endParts.totalDays} · ${pad2(endParts.seconds)}초`;
      if (timing.phase === "upcoming" && timing.startMs && timing.startMs > nowMs) {
        const startParts = computeCountdownParts(nowMs, timing.startMs);
        subText = `접수 시작까지 ${formatCountdownText(startParts)}`;
      }

      countdownHtml = `
        <div class="countdown-box ${boxClass}" data-countdown-id="${escapeHtml(item.id)}">
          <div class="countdown-caption">${caption}</div>
          <div class="countdown-value mono">${formatCountdownText(endParts)}</div>
          <div class="countdown-sub mono">${subText}</div>
        </div>
      `;
    }

    const card = document.createElement("article");
    card.className = `card ${statusClass}`;
    card.innerHTML = `
      <div class="card-main">
        <div class="card-left">
          <div class="card-badges">
            <span class="badge badge-cat">${escapeHtml(item.category)}</span>
            ${statusBadge}
            ${item.autoConfirmed ? `<span class="badge badge-auto">🤖 자동 확정</span>` : ""}
            ${eligBadges}
          </div>
          <div class="card-title-row">
            <button class="star-btn ${item.starred ? "starred" : ""}" type="button" data-action="star" title="즐겨찾기">
              ${item.starred ? "★" : "☆"}
            </button>
            <h3 class="agency-name">
              <a href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(item.agency)} ↗</a>
            </h3>
          </div>
          <div class="role-name">${escapeHtml(item.role)}</div>
          <div class="period-line">${periodHtml}</div>
          <div class="req-grid">
            <div class="req-item"><strong>학사 요건:</strong> ${escapeHtml(item.bachelorReq || "-")}</div>
            <div class="req-item"><strong>석사 요건:</strong> ${escapeHtml(item.masterReq || "-")}</div>
            ${item.process ? `<div class="req-item req-process"><strong>전형·포인트:</strong> ${escapeHtml(item.process)}</div>` : ""}
          </div>
        </div>

        <div class="card-right">
          ${countdownHtml}
          <div class="card-actions">
            <a class="btn btn-xs btn-primary" href="${escapeHtml(item.url)}" target="_blank" rel="noopener noreferrer">
              ${escapeHtml(item.urlLabel || "공고 확인")} ↗
            </a>
            ${item.subUrl ? `<a class="btn btn-xs btn-ghost" href="${escapeHtml(item.subUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(item.subUrlLabel || "서브 링크")} ↗</a>` : ""}
            ${timing.phase !== "rolling" && timing.phase !== "past" ? `<button class="btn btn-xs btn-ghost" type="button" data-action="ics" title="캘린더(.ics) 저장">📅 캘린더</button>` : ""}
            <button class="btn btn-xs btn-ghost" type="button" data-action="edit">✏️ 일정 수정</button>
          </div>
        </div>
      </div>
    `;

    card.querySelector('[data-action="star"]').addEventListener("click", () => {
      item.starred = !item.starred;
      saveItems();
      renderAll();
    });

    card.querySelector('[data-action="edit"]').addEventListener("click", () => openModal(item));

    const icsBtn = card.querySelector('[data-action="ics"]');
    if (icsBtn) {
      icsBtn.addEventListener("click", () => downloadICS(item));
    }

    return card;
  }

  // ---------- Stats & Main Render ----------
  function renderStats(nowMs) {
    let confirmed = 0;
    let estimated = 0;
    let rolling = 0;
    let soonest = null;
    let soonestMs = Infinity;

    items.forEach(item => {
      const t = getItemTiming(item, nowMs);
      if (t.phase === "rolling") {
        rolling += 1;
      } else if (t.phase !== "past") {
        if (item.status === "confirmed") confirmed += 1;
        else estimated += 1;
        if (t.endMs < soonestMs) {
          soonestMs = t.endMs;
          soonest = item;
        }
      }
    });

    elStatConfirmed.textContent = confirmed;
    elStatEstimated.textContent = estimated;
    elStatRolling.textContent = rolling;

    if (soonest) {
      elStatNextName.textContent = `${soonest.agency} (${soonest.status === "confirmed" ? "확정" : "예상"})`;
      const parts = computeCountdownParts(nowMs, soonestMs);
      elStatNextCountdown.textContent = `${formatCountdownText(parts)} 남음`;
    } else {
      elStatNextName.textContent = "예정 공고 없음";
      elStatNextCountdown.textContent = "—";
    }
  }

  function renderAll() {
    renderFilters();
    const nowMs = Date.now();
    renderStats(nowMs);

    const filtered = items.filter(matchesFilter);
    const upcoming = [];
    const rolling = [];
    const past = [];

    filtered.forEach(item => {
      const t = getItemTiming(item, nowMs);
      if (t.phase === "rolling") rolling.push(item);
      else if (t.phase === "past") past.push(item);
      else upcoming.push(item);
    });

    const sortedUpcoming = sortItems(upcoming, nowMs);
    const sortedRolling = sortItems(rolling, nowMs);
    const sortedPast = sortItems(past, nowMs).reverse();

    elUpcomingCount.textContent = sortedUpcoming.length;
    elUpcomingList.innerHTML = "";
    if (sortedUpcoming.length === 0) {
      elUpcomingList.innerHTML = `<div class="empty-state">조건에 맞는 진행·예정·예상 공고가 없습니다.</div>`;
    } else {
      sortedUpcoming.forEach(item => elUpcomingList.appendChild(buildCard(item, nowMs)));
    }

    elRollingCount.textContent = sortedRolling.length;
    elRollingSection.hidden = !state.statuses.has("rolling") && sortedRolling.length === 0;
    elRollingList.innerHTML = "";
    if (sortedRolling.length === 0) {
      elRollingList.innerHTML = `<div class="empty-state">조건에 맞는 수시 모니터링 기관이 없습니다.</div>`;
    } else {
      sortedRolling.forEach(item => elRollingList.appendChild(buildCard(item, nowMs)));
    }

    elPastCount.textContent = sortedPast.length;
    elPastSection.hidden = sortedPast.length === 0;
    elPastList.hidden = state.pastCollapsed;
    elPastList.innerHTML = "";
    sortedPast.forEach(item => elPastList.appendChild(buildCard(item, nowMs)));
  }

  // Lightweight 1-second tick updating only countdown DOM & KST clock
  function tickCountdowns() {
    const now = new Date();
    const nowMs = now.getTime();
    elClock.textContent = formatKSTClock(now);
    renderStats(nowMs);

    document.querySelectorAll("[data-countdown-id]").forEach(box => {
      const id = box.dataset.countdownId;
      const item = items.find(i => i.id === id);
      if (!item) return;
      const timing = getItemTiming(item, nowMs);
      if (timing.phase === "past") {
        renderAll();
        return;
      }
      const endParts = computeCountdownParts(nowMs, timing.endMs);
      const valEl = box.querySelector(".countdown-value");
      const subEl = box.querySelector(".countdown-sub");
      if (valEl) valEl.textContent = formatCountdownText(endParts);
      if (subEl) {
        if (timing.phase === "upcoming" && timing.startMs && timing.startMs > nowMs) {
          const startParts = computeCountdownParts(nowMs, timing.startMs);
          subEl.textContent = `접수 시작까지 ${formatCountdownText(startParts)}`;
        } else {
          subEl.textContent = `D-${endParts.totalDays} · ${pad2(endParts.seconds)}초`;
        }
      }
    });
  }

  // ---------- Modal Add / Edit ----------
  function isoToLocalInput(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    const kst = new Date(d.getTime() + (d.getTimezoneOffset() + 540) * 60000);
    return `${kst.getFullYear()}-${pad2(kst.getMonth() + 1)}-${pad2(kst.getDate())}T${pad2(kst.getHours())}:${pad2(kst.getMinutes())}`;
  }

  function localInputToKstIso(val) {
    if (!val) return "";
    return `${val}:00+09:00`;
  }

  function openModal(item = null) {
    elForm.reset();
    document.querySelectorAll('input[name="elig"]').forEach(cb => (cb.checked = false));

    if (item) {
      elModalTitle.textContent = `일정 수정 — ${item.agency}`;
      document.getElementById("field-id").value = item.id;
      document.getElementById("field-category").value = item.category;
      document.getElementById("field-status").value = item.status;
      document.getElementById("field-agency").value = item.agency;
      document.getElementById("field-role").value = item.role;
      document.getElementById("field-start").value = isoToLocalInput(item.start);
      document.getElementById("field-end").value = isoToLocalInput(item.end);
      document.getElementById("field-period-note").value = item.periodNote || "";
      document.getElementById("field-bachelor").value = item.bachelorReq || "";
      document.getElementById("field-master").value = item.masterReq || "";
      document.getElementById("field-process").value = item.process || "";
      document.getElementById("field-url").value = item.url || "";
      document.getElementById("field-url-label").value = item.urlLabel || "";
      (item.eligibility || []).forEach(e => {
        const cb = document.querySelector(`input[name="elig"][value="${e}"]`);
        if (cb) cb.checked = true;
      });
      elDeleteBtn.hidden = false;
    } else {
      elModalTitle.textContent = "새 채용 공고 추가";
      document.getElementById("field-id").value = "";
      document.getElementById("field-status").value = "confirmed";
      elDeleteBtn.hidden = true;
    }

    elBackdrop.hidden = false;
  }

  function closeModal() {
    elBackdrop.hidden = true;
  }

  elForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const id = document.getElementById("field-id").value || `custom-${Date.now()}`;
    const eligs = [...document.querySelectorAll('input[name="elig"]:checked')].map(cb => cb.value);
    const existing = items.find(i => i.id === id);

    const next = {
      id,
      category: document.getElementById("field-category").value,
      status: document.getElementById("field-status").value,
      agency: document.getElementById("field-agency").value.trim(),
      role: document.getElementById("field-role").value.trim(),
      start: localInputToKstIso(document.getElementById("field-start").value),
      end: localInputToKstIso(document.getElementById("field-end").value),
      periodNote: document.getElementById("field-period-note").value.trim(),
      eligibility: eligs.length ? eligs : ["석사(경력0년)"],
      bachelorReq: document.getElementById("field-bachelor").value.trim(),
      masterReq: document.getElementById("field-master").value.trim(),
      process: document.getElementById("field-process").value.trim(),
      url: document.getElementById("field-url").value.trim(),
      urlLabel: document.getElementById("field-url-label").value.trim() || "공고 확인",
      subUrl: existing ? existing.subUrl : "",
      subUrlLabel: existing ? existing.subUrlLabel : "",
      starred: existing ? existing.starred : false,
      manualOverride: true,
      autoConfirmed: false
    };

    if (existing) {
      const idx = items.findIndex(i => i.id === id);
      items[idx] = next;
    } else {
      items.unshift(next);
    }

    saveItems();
    closeModal();
    renderAll();
  });

  elDeleteBtn.addEventListener("click", () => {
    const id = document.getElementById("field-id").value;
    if (!id) return;
    if (confirm("이 공고 항목을 삭제할까요?")) {
      items = items.filter(i => i.id !== id);
      saveItems();
      closeModal();
      renderAll();
    }
  });

  // ---------- Events ----------
  document.getElementById("btn-add-item").addEventListener("click", () => openModal(null));
  document.getElementById("btn-close-modal").addEventListener("click", closeModal);
  document.getElementById("btn-cancel-modal").addEventListener("click", closeModal);
  elBackdrop.addEventListener("click", (e) => {
    if (e.target === elBackdrop) closeModal();
  });

  document.querySelectorAll(".preset-btn[data-preset]").forEach(btn => {
    btn.addEventListener("click", () => applyPreset(btn.dataset.preset));
  });

  document.getElementById("btn-reset-filters").addEventListener("click", () => {
    state.search = "";
    elSearch.value = "";
    state.sort = "deadline";
    elSort.value = "deadline";
    applyPreset("all");
  });

  elSearch.addEventListener("input", (e) => {
    state.search = e.target.value;
    syncURL();
    renderAll();
  });

  elSort.addEventListener("change", (e) => {
    state.sort = e.target.value;
    renderAll();
  });

  document.getElementById("btn-toggle-past").addEventListener("click", () => {
    state.pastCollapsed = !state.pastCollapsed;
    elPastList.hidden = state.pastCollapsed;
  });

  // Export / Import JSON
  document.getElementById("btn-export").addEventListener("click", () => {
    const blob = new Blob([JSON.stringify(items, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `forensics-deadlines-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  });

  document.getElementById("input-import").addEventListener("change", (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(reader.result);
        if (!Array.isArray(parsed)) throw new Error("배열 형식이 아닙니다.");
        items = parsed;
        saveItems();
        renderAll();
        alert(`총 ${items.length}개 공고를 불러왔습니다.`);
      } catch (err) {
        alert(`JSON 불러오기 실패: ${err.message}`);
      }
    };
    reader.readAsText(file);
    e.target.value = "";
  });

  document.getElementById("btn-reset-data").addEventListener("click", () => {
    if (confirm("직접 추가/수정한 내용을 초기화하고 기본 데이터로 되돌릴까요?")) {
      localStorage.removeItem(STORAGE_KEY);
      items = applyAutoConfirmed(JSON.parse(JSON.stringify(window.DEFAULT_DEADLINES || [])));
      renderAll();
    }
  });

  // Theme toggle
  const btnTheme = document.getElementById("btn-theme");
  function applyTheme(theme) {
    document.documentElement.setAttribute("data-theme", theme);
    btnTheme.textContent = theme === "dark" ? "☀️" : "🌙";
    localStorage.setItem(THEME_KEY, theme);
  }
  const savedTheme = localStorage.getItem(THEME_KEY) || (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
  applyTheme(savedTheme);
  btnTheme.addEventListener("click", () => {
    const curr = document.documentElement.getAttribute("data-theme");
    applyTheme(curr === "dark" ? "light" : "dark");
  });

  // ---------- Live Feed Render ----------
  function renderLiveFeed() {
    const data = window.LIVE_NOTICES;
    const elUpdated = document.getElementById("live-feed-updated");
    const elSched = document.getElementById("live-feed-schedule");
    const elList = document.getElementById("live-feed-list");
    if (!data || !elList) return;

    if (elUpdated) elUpdated.textContent = `마지막 갱신: ${data.lastUpdatedKST || "-"}`;
    if (elSched) {
      const checked = Array.isArray(data.sourcesChecked) ? ` · 점검: ${data.sourcesChecked.join(", ")}` : "";
      elSched.textContent = `${data.schedule || "매일 09:00 / 21:00 KST"}${checked}`;
    }

    elList.innerHTML = "";
    const notices = Array.isArray(data.notices) ? data.notices : [];
    if (notices.length === 0) {
      elList.innerHTML = `<div class="live-feed-meta">최근 키워드 일치 공고가 아직 없습니다. (매일 09:00 / 21:00 KST 자동 확인)</div>`;
      return;
    }

    notices.slice(0, 8).forEach(n => {
      const row = document.createElement("div");
      row.className = "live-feed-item";
      const kws = (n.keywords || []).map(k => `<span class="badge badge-elig">${escapeHtml(k)}</span>`).join("");
      const activeBadge = n.active
        ? `<span class="badge badge-open">진행중</span>`
        : `<span class="badge badge-cat">참고(종료)</span>`;
      row.innerHTML = `
        <div class="live-feed-item-left">
          ${activeBadge}
          <span class="badge badge-cat">${escapeHtml(n.source)}</span>
          <a class="live-feed-item-title" href="${escapeHtml(n.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(n.title)} ↗</a>
          ${kws}
        </div>
        <div class="live-feed-item-right mono">
          ${n.date ? `<span>게시 ${escapeHtml(n.date)}</span>` : ""}
          ${n.deadline ? `<span style="color:${n.active ? "var(--confirmed)" : "var(--text-muted)"};font-weight:700;">마감 ${escapeHtml(n.deadline)}</span>` : ""}
        </div>
      `;
      elList.appendChild(row);
    });
  }

  // ---------- PWA Service Worker & Install Button ----------
  if ("serviceWorker" in navigator && window.location.protocol !== "file:") {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  }

  let deferredInstallPrompt = null;
  const btnInstallPwa = document.getElementById("btn-install-pwa");
  const elInstallBackdrop = document.getElementById("install-backdrop");
  const btnCloseInstall = document.getElementById("btn-close-install");

  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    if (btnInstallPwa) btnInstallPwa.textContent = "📲 바로 앱 설치";
  });

  if (btnInstallPwa) {
    btnInstallPwa.addEventListener("click", async () => {
      if (deferredInstallPrompt) {
        deferredInstallPrompt.prompt();
        await deferredInstallPrompt.userChoice;
        deferredInstallPrompt = null;
      } else if (elInstallBackdrop) {
        elInstallBackdrop.hidden = false;
      }
    });
  }

  if (btnCloseInstall && elInstallBackdrop) {
    btnCloseInstall.addEventListener("click", () => (elInstallBackdrop.hidden = true));
    elInstallBackdrop.addEventListener("click", (e) => {
      if (e.target === elInstallBackdrop) elInstallBackdrop.hidden = true;
    });
  }

  // Init
  loadStateFromURL();
  renderLiveFeed();
  renderAll();
  tickCountdowns();
  setInterval(tickCountdowns, 1000);
})();
