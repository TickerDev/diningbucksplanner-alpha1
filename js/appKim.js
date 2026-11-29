(() => {
  "use strict";

  const STORAGE_KEY = "dining-bucks-balance-state-v2";
  const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const DAY_SLOTS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
  const CHART_MAX_DB = 15;
  const CHART_HEIGHT_PX = 250;
  const DEFAULT_DAYS_REMAINING = 600.23 / 10.5; // 57.16476... so initial balance 600.23 yields exact 10.50DB/Day

  const DEFAULT_STATE = {
    startingBalance: 715.73, // 715.73 - 68.00 (last week) - 47.50 (this week actual) = 600.23
    dailyAllowance: 10.5,
    daysRemaining: DEFAULT_DAYS_REMAINING,
    averageMode: "pace", // "pace" | "spend" | "manual"
    lastWeek: [
      { amount: 9.0, projected: false },
      { amount: 11.5, projected: false },
      { amount: 7.2, projected: false },
      { amount: 8.25, projected: false },
      { amount: 7.3, projected: false },
      { amount: 11.45, projected: false },
      { amount: 13.3, projected: false },
    ],
    thisWeek: [
      { amount: 12.6, projected: false },
      { amount: 11.8, projected: false },
      { amount: 8.2, projected: false },
      { amount: 7.8, projected: false },
      { amount: 7.1, projected: false },
      { amount: 9.5, projected: true },
      { amount: 10.5, projected: true },
    ],
  };

  function cloneDefaultState() {
    return JSON.parse(JSON.stringify(DEFAULT_STATE));
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return cloneDefaultState();
      const parsed = JSON.parse(raw);
      if (
        typeof parsed.startingBalance !== "number" ||
        typeof parsed.dailyAllowance !== "number" ||
        typeof parsed.daysRemaining !== "number" ||
        !["pace", "spend", "manual"].includes(parsed.averageMode) ||
        !Array.isArray(parsed.lastWeek) ||
        !Array.isArray(parsed.thisWeek) ||
        parsed.lastWeek.length !== 7 ||
        parsed.thisWeek.length !== 7
      ) {
        return cloneDefaultState();
      }
      return parsed;
    } catch {
      return cloneDefaultState();
    }
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Ignore storage quota / privacy mode errors
    }
  }

  let state = loadState();
  let selectedWeek = "thisWeek";
  let selectedDayIndex = 4; // Thu (most recent logged day in This week)
  let editorOpen = false;
  let averageEditorOpen = false;

  // DOM references
  const balanceValueEl = document.getElementById("balance-value");
  const dailyAvgValueEl = document.getElementById("daily-avg-value");
  const weeklyAvgValueEl = document.getElementById("weekly-avg-value");
  const dailyAvgTrigger = document.getElementById("daily-avg-trigger");
  const weeklyAvgTrigger = document.getElementById("weekly-avg-trigger");
  const averageEditorEl = document.getElementById("average-editor");
  const avgFormEl = document.getElementById("avg-form");
  const closeAvgEditorBtn = document.getElementById("close-avg-editor-btn");
  const avgModeTabEls = Array.from(document.querySelectorAll("[data-avg-mode]"));
  const avgDailyInputEl = document.getElementById("avg-daily-input");
  const avgWeeklyInputEl = document.getElementById("avg-weekly-input");
  const daysLeftFieldEl = document.getElementById("days-left-field");
  const daysLeftInputEl = document.getElementById("days-left-input");
  const avgMetaReadoutEl = document.getElementById("avg-meta-readout");

  const lastWeekDeltaEl = document.getElementById("last-week-delta");
  const thisWeekDeltaEl = document.getElementById("this-week-delta");
  const thisWeekProjectedDeltaEl = document.getElementById(
    "this-week-projected-delta"
  );

  const lastWeekBarsEl = document.getElementById("last-week-bars");
  const lastWeekXAxisEl = document.getElementById("last-week-x-axis");
  const thisWeekBarsEl = document.getElementById("this-week-bars");
  const thisWeekXAxisEl = document.getElementById("this-week-x-axis");

  const toggleEditorBtn = document.getElementById("toggle-editor-btn");
  const closeEditorBtn = document.getElementById("close-editor-btn");
  const editorEl = document.getElementById("daily-editor");
  const editorFormEl = document.getElementById("editor-form");
  const statusMessageEl = document.getElementById("status-message");
  const dayPillsEl = document.getElementById("day-pills");
  const dayAmountLabelEl = document.getElementById("day-amount-label");
  const dayAmountInputEl = document.getElementById("day-amount-input");
  const decrementBtn = document.getElementById("decrement-btn");
  const incrementBtn = document.getElementById("increment-btn");
  const projectedToggleWrap = document.getElementById("projected-toggle-wrap");
  const projectedCheckboxEl = document.getElementById("projected-checkbox");
  const weekTotalReadoutEl = document.getElementById("week-total-readout");
  const openAvgFromEditorBtn = document.getElementById("open-avg-from-editor");
  const resetBtn = document.getElementById("reset-btn");
  const weekTabEls = Array.from(document.querySelectorAll(".week-tab[data-week]"));
  const mealButtonEls = Array.from(document.querySelectorAll(".meal-button"));
  const thresholdLines = Array.from(
    document.querySelectorAll("[data-threshold-line]")
  );
  const thresholdLabels = Array.from(
    document.querySelectorAll("[data-threshold-label]")
  );

  function formatDelta(value) {
    const sign = value >= 0 ? "+" : "-";
    return `${sign}${Math.abs(value).toFixed(2)}DB`;
  }

  function applyDeltaStyle(el, value) {
    el.textContent = formatDelta(value);
    el.classList.toggle("delta--negative", value < 0);
  }

  function getTotalSpent(entries, includeProjected) {
    return entries.reduce((sum, entry) => {
      if (!includeProjected && entry.projected) return sum;
      return sum + entry.amount;
    }, 0);
  }

  function getActualCount(entries) {
    return entries.reduce((count, entry) => count + (entry.projected ? 0 : 1), 0);
  }

  function getMetrics() {
    const lastWeekActual = getTotalSpent(state.lastWeek, false);
    const thisWeekActual = getTotalSpent(state.thisWeek, false);
    const thisWeekProjectedTotal = getTotalSpent(state.thisWeek, true);
    const lastWeekDays = getActualCount(state.lastWeek);
    const thisWeekDays = getActualCount(state.thisWeek);
    const totalLoggedDays = lastWeekDays + thisWeekDays;
    const totalLoggedSpent = lastWeekActual + thisWeekActual;

    const remainingBalance =
      state.startingBalance - lastWeekActual - thisWeekActual;

    const paceDaily =
      state.daysRemaining > 0
        ? Math.max(0, remainingBalance / state.daysRemaining)
        : 0;
    const actualSpendDaily =
      totalLoggedDays > 0 ? totalLoggedSpent / totalLoggedDays : 0;

    let displayedDailyAvg = state.dailyAllowance;
    let budgetDaily = state.dailyAllowance;

    if (state.averageMode === "pace") {
      displayedDailyAvg = paceDaily;
      budgetDaily = paceDaily;
    } else if (state.averageMode === "spend") {
      displayedDailyAvg = actualSpendDaily;
      budgetDaily = actualSpendDaily;
    }

    const displayedWeeklyAvg = displayedDailyAvg * 7;
    const weeklyBudget = budgetDaily * 7;

    return {
      lastWeekActual,
      thisWeekActual,
      thisWeekProjectedTotal,
      thisWeekDays,
      remainingBalance,
      actualSpendDaily,
      actualSpendWeekly: actualSpendDaily * 7,
      displayedDailyAvg,
      displayedWeeklyAvg,
      budgetDaily,
      weeklyBudget,
    };
  }

  function computeBarHeight(amount) {
    const clamped = Math.max(0, Math.min(amount, CHART_MAX_DB));
    return Math.round((clamped / CHART_MAX_DB) * CHART_HEIGHT_PX);
  }

  function openEditorFor(weekKey, dayIndex) {
    selectedWeek = weekKey;
    selectedDayIndex = dayIndex;
    editorOpen = true;
    render();
    dayAmountInputEl.focus();
    dayAmountInputEl.select();
  }

  function openAverageEditor(focusTarget) {
    averageEditorOpen = true;
    render();
    if (focusTarget === "weekly") {
      avgWeeklyInputEl.focus();
      avgWeeklyInputEl.select();
    } else {
      avgDailyInputEl.focus();
      avgDailyInputEl.select();
    }
  }

  function setStatus(message) {
    statusMessageEl.textContent = message;
  }

  function updateThresholdIndicator(budgetDaily) {
    const clampedAllowance = Math.max(0.5, Math.min(budgetDaily, CHART_MAX_DB));
    const topPx = Math.round(
      CHART_HEIGHT_PX - (clampedAllowance / CHART_MAX_DB) * CHART_HEIGHT_PX
    );
    const labelTopPx = Math.max(-6, topPx - 6);
    const labelText = Number.isInteger(clampedAllowance)
      ? String(clampedAllowance)
      : clampedAllowance.toFixed(1).replace(/\.0$/, "");

    thresholdLines.forEach((line) => {
      line.style.top = `${topPx}px`;
    });
    thresholdLabels.forEach((label) => {
      label.style.top = `${labelTopPx}px`;
      label.textContent = labelText;
    });
    document.querySelectorAll(".y-label:not([data-threshold-label])").forEach((tick) => {
      const val = parseFloat(tick.textContent);
      const tickTopPx = Math.round(
        CHART_HEIGHT_PX - (val / CHART_MAX_DB) * CHART_HEIGHT_PX
      ) - 6;
      tick.style.visibility = Math.abs(labelTopPx - tickTopPx) < 12 ? "hidden" : "visible";
    });
  }

  function renderChart(weekKey, barsEl, xAxisEl, budgetDaily) {
    const entries = state[weekKey];
    const weekLabel = weekKey === "lastWeek" ? "Last week" : "This week";

    barsEl.innerHTML = "";
    xAxisEl.innerHTML = "";

    entries.forEach((entry, index) => {
      const dayName = DAYS[index];
      const slot = DAY_SLOTS[index];
      const isSelected =
        editorOpen && selectedWeek === weekKey && selectedDayIndex === index;

      let fillModifier = "bar-fill--under";
      if (entry.projected) {
        fillModifier = "bar-fill--projected";
      } else if (entry.amount > budgetDaily) {
        fillModifier = "bar-fill--over";
      }

      const barLi = document.createElement("li");
      barLi.className = `bar-slot bar-slot--${slot}`;

      const barBtn = document.createElement("button");
      barBtn.type = "button";
      barBtn.className = `bar-button${isSelected ? " is-selected" : ""}`;
      barBtn.setAttribute(
        "aria-label",
        `${weekLabel} ${dayName}: ${entry.amount.toFixed(2)} DB${
          entry.projected ? " (projected)" : ""
        }. Click to edit.`
      );
      barBtn.title = `${weekLabel} ${dayName}: ${entry.amount.toFixed(2)}DB${
        entry.projected ? " (projected)" : ""
      }`;
      barBtn.addEventListener("click", () => openEditorFor(weekKey, index));

      const barFill = document.createElement("span");
      barFill.className = `bar-fill ${fillModifier}`;
      barFill.style.setProperty("--bar-height", `${computeBarHeight(entry.amount)}px`);

      barBtn.appendChild(barFill);
      barLi.appendChild(barBtn);
      barsEl.appendChild(barLi);

      const xLi = document.createElement("li");
      xLi.className = `x-label x-label--${slot}`;

      const xBtn = document.createElement("button");
      xBtn.type = "button";
      xBtn.className = `x-day-btn${isSelected ? " is-selected" : ""}`;
      xBtn.textContent = dayName;
      xBtn.setAttribute("aria-label", `Edit ${weekLabel} ${dayName}`);
      xBtn.addEventListener("click", () => openEditorFor(weekKey, index));

      xLi.appendChild(xBtn);
      xAxisEl.appendChild(xLi);
    });
  }

  function renderAverageEditor(metrics) {
    averageEditorEl.hidden = !averageEditorOpen;
    dailyAvgTrigger.setAttribute("aria-expanded", String(averageEditorOpen));
    weeklyAvgTrigger.setAttribute("aria-expanded", String(averageEditorOpen));

    avgModeTabEls.forEach((tab) => {
      const active = tab.dataset.avgMode === state.averageMode;
      tab.classList.toggle("is-active", active);
      tab.setAttribute("aria-selected", String(active));
    });

    if (document.activeElement !== avgDailyInputEl) {
      avgDailyInputEl.value = metrics.displayedDailyAvg.toFixed(2);
    }
    if (document.activeElement !== avgWeeklyInputEl) {
      avgWeeklyInputEl.value = metrics.displayedWeeklyAvg.toFixed(2);
    }
    if (document.activeElement !== daysLeftInputEl) {
      daysLeftInputEl.value = state.daysRemaining.toFixed(1).replace(/\.0$/, "");
    }

    const isPace = state.averageMode === "pace";
    const isSpend = state.averageMode === "spend";
    avgDailyInputEl.disabled = isSpend;
    avgWeeklyInputEl.disabled = isSpend;
    daysLeftInputEl.disabled = !isPace;
    daysLeftFieldEl.classList.toggle("is-hidden", !isPace);

    avgMetaReadoutEl.textContent = `Actual logged avg: ${metrics.actualSpendDaily.toFixed(
      2
    )}DB/Day (${metrics.actualSpendWeekly.toFixed(2)}DB/Week)`;
  }

  function renderEditor() {
    editorEl.hidden = !editorOpen;
    toggleEditorBtn.setAttribute("aria-expanded", String(editorOpen));
    toggleEditorBtn.textContent = editorOpen
      ? "Hide daily editor"
      : "Edit daily totals";

    weekTabEls.forEach((tab) => {
      const active = tab.dataset.week === selectedWeek;
      tab.classList.toggle("is-active", active);
      tab.setAttribute("aria-selected", String(active));
    });

    const entries = state[selectedWeek];
    dayPillsEl.innerHTML = "";
    entries.forEach((entry, idx) => {
      const pill = document.createElement("button");
      pill.type = "button";
      pill.className = `day-pill${idx === selectedDayIndex ? " is-active" : ""}`;
      pill.addEventListener("click", () => {
        selectedDayIndex = idx;
        renderEditor();
        dayAmountInputEl.focus();
        dayAmountInputEl.select();
      });

      const daySpan = document.createElement("span");
      daySpan.textContent = DAYS[idx];

      const valSpan = document.createElement("span");
      valSpan.className = "day-pill-val";
      valSpan.textContent = entry.projected
        ? `(${entry.amount.toFixed(1)})`
        : entry.amount.toFixed(2);

      pill.appendChild(daySpan);
      pill.appendChild(valSpan);
      dayPillsEl.appendChild(pill);
    });

    const weekName = selectedWeek === "lastWeek" ? "Last week" : "This week";
    const activeEntry = entries[selectedDayIndex];
    dayAmountLabelEl.textContent = `${weekName} · ${DAYS[selectedDayIndex]} total (DB)`;

    if (document.activeElement !== dayAmountInputEl) {
      dayAmountInputEl.value = activeEntry.amount.toFixed(2);
    }

    projectedToggleWrap.hidden = selectedWeek === "lastWeek";
    projectedCheckboxEl.checked = Boolean(activeEntry.projected);

    const loggedSpent = getTotalSpent(entries, false);
    weekTotalReadoutEl.textContent = `Logged spent: ${loggedSpent.toFixed(2)}DB`;
  }

  function renderSummary(metrics) {
    const lastWeekDelta = metrics.weeklyBudget - metrics.lastWeekActual;
    const thisWeekDelta =
      metrics.budgetDaily * metrics.thisWeekDays - metrics.thisWeekActual;
    const thisWeekProjectedDelta =
      metrics.weeklyBudget - metrics.thisWeekProjectedTotal;

    balanceValueEl.textContent = `${metrics.remainingBalance.toFixed(2)}DB`;
    dailyAvgValueEl.textContent = `${metrics.displayedDailyAvg.toFixed(2)}DB/Day`;
    weeklyAvgValueEl.textContent = `${metrics.displayedWeeklyAvg.toFixed(2)}DB/Week`;

    applyDeltaStyle(lastWeekDeltaEl, lastWeekDelta);
    applyDeltaStyle(thisWeekDeltaEl, thisWeekDelta);
    applyDeltaStyle(thisWeekProjectedDeltaEl, thisWeekProjectedDelta);
  }

  function render() {
    const metrics = getMetrics();
    updateThresholdIndicator(metrics.budgetDaily);
    renderSummary(metrics);
    renderAverageEditor(metrics);
    renderChart("lastWeek", lastWeekBarsEl, lastWeekXAxisEl, metrics.budgetDaily);
    renderChart("thisWeek", thisWeekBarsEl, thisWeekXAxisEl, metrics.budgetDaily);
    renderEditor();
  }

  function updateSelectedDayAmount(nextAmount, options = {}) {
    const sanitized = Number.isFinite(nextAmount)
      ? Math.max(0, Math.round(nextAmount * 100) / 100)
      : 0;
    const entry = state[selectedWeek][selectedDayIndex];
    entry.amount = sanitized;
    if (options.markLogged) {
      entry.projected = false;
    }
    saveState();
    render();
  }

  // Event listeners
  editorFormEl.addEventListener("submit", (event) => {
    event.preventDefault();
  });

  avgFormEl.addEventListener("submit", (event) => {
    event.preventDefault();
  });

  dailyAvgTrigger.addEventListener("click", () => {
    if (averageEditorOpen) {
      averageEditorOpen = false;
      render();
    } else {
      openAverageEditor("daily");
    }
  });

  weeklyAvgTrigger.addEventListener("click", () => {
    if (averageEditorOpen) {
      averageEditorOpen = false;
      render();
    } else {
      openAverageEditor("weekly");
    }
  });

  closeAvgEditorBtn.addEventListener("click", () => {
    averageEditorOpen = false;
    render();
    dailyAvgTrigger.focus();
  });

  openAvgFromEditorBtn.addEventListener("click", () => {
    openAverageEditor("daily");
  });

  avgModeTabEls.forEach((tab) => {
    tab.addEventListener("click", () => {
      const nextMode = tab.dataset.avgMode;
      const metrics = getMetrics();
      if (nextMode === "manual") {
        state.dailyAllowance = Math.round(metrics.displayedDailyAvg * 100) / 100;
      }
      state.averageMode = nextMode;
      saveState();
      render();
      const modeNames = {
        pace: "Pace (Balance ÷ days left)",
        spend: "Actual spend average",
        manual: "Manual daily/weekly target",
      };
      setStatus(`Average mode: ${modeNames[nextMode]}`);
    });
  });

  avgDailyInputEl.addEventListener("input", () => {
    const val = parseFloat(avgDailyInputEl.value);
    if (!Number.isFinite(val) || val < 0) return;
    state.averageMode = "manual";
    state.dailyAllowance = Math.round(val * 100) / 100;
    avgWeeklyInputEl.value = (state.dailyAllowance * 7).toFixed(2);
    saveState();
    render();
    setStatus(
      `Set daily average to ${state.dailyAllowance.toFixed(2)}DB/Day (${(
        state.dailyAllowance * 7
      ).toFixed(2)}DB/Week)`
    );
  });

  avgWeeklyInputEl.addEventListener("input", () => {
    const val = parseFloat(avgWeeklyInputEl.value);
    if (!Number.isFinite(val) || val < 0) return;
    state.averageMode = "manual";
    state.dailyAllowance = Math.round((val / 7) * 100) / 100;
    avgDailyInputEl.value = state.dailyAllowance.toFixed(2);
    saveState();
    render();
    setStatus(
      `Set weekly average to ${val.toFixed(2)}DB/Week (${state.dailyAllowance.toFixed(
        2
      )}DB/Day)`
    );
  });

  daysLeftInputEl.addEventListener("input", () => {
    const val = parseFloat(daysLeftInputEl.value);
    if (!Number.isFinite(val) || val < 1 || val > 365) return;
    state.averageMode = "pace";
    state.daysRemaining = val;
    saveState();
    render();
    const metrics = getMetrics();
    setStatus(
      `Pace over ${val} days: ${metrics.displayedDailyAvg.toFixed(2)}DB/Day`
    );
  });

  toggleEditorBtn.addEventListener("click", () => {
    editorOpen = !editorOpen;
    render();
    if (editorOpen) {
      dayAmountInputEl.focus();
      dayAmountInputEl.select();
    }
  });

  closeEditorBtn.addEventListener("click", () => {
    editorOpen = false;
    render();
    toggleEditorBtn.focus();
  });

  weekTabEls.forEach((tab) => {
    tab.addEventListener("click", () => {
      selectedWeek = tab.dataset.week;
      render();
    });
  });

  dayAmountInputEl.addEventListener("input", () => {
    const val = parseFloat(dayAmountInputEl.value);
    if (Number.isNaN(val) || val < 0) return;
    updateSelectedDayAmount(val, {
      markLogged:
        selectedWeek === "thisWeek" &&
        state.thisWeek[selectedDayIndex].projected,
    });
    const weekLabel = selectedWeek === "lastWeek" ? "Last week" : "This week";
    setStatus(
      `Updated ${weekLabel} ${DAYS[selectedDayIndex]} to ${val.toFixed(2)}DB`
    );
  });

  dayAmountInputEl.addEventListener("blur", () => {
    const val = parseFloat(dayAmountInputEl.value);
    const clean = Number.isFinite(val) && val >= 0 ? val : 0;
    dayAmountInputEl.value = clean.toFixed(2);
    updateSelectedDayAmount(clean);
  });

  decrementBtn.addEventListener("click", () => {
    const current = state[selectedWeek][selectedDayIndex].amount;
    const next = Math.max(0, current - 0.5);
    updateSelectedDayAmount(next, {
      markLogged:
        selectedWeek === "thisWeek" &&
        state.thisWeek[selectedDayIndex].projected,
    });
    dayAmountInputEl.value = next.toFixed(2);
    setStatus(`Set ${DAYS[selectedDayIndex]} to ${next.toFixed(2)}DB`);
  });

  incrementBtn.addEventListener("click", () => {
    const current = state[selectedWeek][selectedDayIndex].amount;
    const next = current + 0.5;
    updateSelectedDayAmount(next, {
      markLogged:
        selectedWeek === "thisWeek" &&
        state.thisWeek[selectedDayIndex].projected,
    });
    dayAmountInputEl.value = next.toFixed(2);
    setStatus(`Set ${DAYS[selectedDayIndex]} to ${next.toFixed(2)}DB`);
  });

  projectedCheckboxEl.addEventListener("change", () => {
    if (selectedWeek !== "thisWeek") return;
    state.thisWeek[selectedDayIndex].projected = projectedCheckboxEl.checked;
    saveState();
    render();
    setStatus(
      `This week ${DAYS[selectedDayIndex]} marked as ${
        projectedCheckboxEl.checked ? "projected" : "logged"
      }`
    );
  });

  resetBtn.addEventListener("click", () => {
    state = cloneDefaultState();
    selectedWeek = "thisWeek";
    selectedDayIndex = 4;
    saveState();
    render();
    dayAmountInputEl.value =
      state[selectedWeek][selectedDayIndex].amount.toFixed(2);
    setStatus("Reset to default totals");
  });

  mealButtonEls.forEach((btn) => {
    btn.addEventListener("click", () => {
      const mealName = btn.dataset.mealName;
      const price = parseFloat(btn.dataset.mealPrice);
      const entry = state[selectedWeek][selectedDayIndex];
      entry.amount = Math.round((entry.amount + price) * 100) / 100;
      entry.projected = false;
      saveState();
      render();
      if (editorOpen) {
        dayAmountInputEl.value = entry.amount.toFixed(2);
      }
      const weekLabel = selectedWeek === "lastWeek" ? "Last week" : "This week";
      setStatus(
        `Added ${mealName} (+${price.toFixed(2)}DB) to ${weekLabel} ${
          DAYS[selectedDayIndex]
        }`
      );
    });
  });

  // Initial render
  render();
})();
