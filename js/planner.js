import {
  clearPlannedMealsForDate,
  getPlannedMealsByMonth,
  getPlannedMealsForDate,
  parseLocalDate,
  removePlannedMeal,
  summarizeDayMeals,
} from './meal-plan-store.js';

const currencyFormatter = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

function dateKey(year, monthIndex, day) {
  return `${year}-${String(monthIndex + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

// Initialize after Plain mounts the planner fields and calendar slots.
app.ready().then(() => {
  const today = new Date();
  const currentYear = today.getFullYear();
  const currentMonth = today.getMonth();
  const requestedDate = parseLocalDate(new URLSearchParams(location.search).get('date'));

  let selectedDay = requestedDate ? requestedDate.day : today.getDate();

  // Blank by default; user enters their own budget & expenses.
  // Catalog meals stored in browser localStorage hydrate days without overwriting manual edits.
  const monthlyEntries = new Map();
  const manualOverrides = new Set();
  let dayData;
  let monthMealsByDay = new Map();
  let dayButtons;
  let daysInMonth;
  let monthLabel;

  // DOM Elements
  const budgetInput = document.getElementById('planner-budget');
  const valDailyAvg = document.getElementById('val-daily-avg');
  const valTotalSpent = document.getElementById('val-total-spent');
  const valRemaining = document.getElementById('val-remaining');

  const detailHeading = document.getElementById('detail-heading');
  const dayStatusPill = document.getElementById('day-status-pill');
  const planLocationInput = document.getElementById('plan-location');
  const planSpendInput = document.getElementById('plan-spend');
  const btnSaveDay = document.getElementById('btn-save-day');
  const btnClearDay = document.getElementById('btn-clear-day');
  const saveFeedback = document.getElementById('save-feedback');

  const plannedMealsNutrition = document.getElementById('planned-meals-nutrition');
  const plannedMealsList = document.getElementById('planned-meals-list');
  const plannedMealsEmpty = document.getElementById('planned-meals-empty');

  const overallSwatch = document.getElementById('overall-swatch');
  const overallStatusText = document.getElementById('overall-status-text');
  const monthSelect = document.getElementById('calendar-month');
  const yearSelect = document.getElementById('calendar-year');
  const calendarGrid = document.getElementById('calendar-grid');
  if (!budgetInput || !monthSelect || !yearSelect || !calendarGrid) return;

  const longDate = new Intl.DateTimeFormat('en-US', { dateStyle: 'long' });
  let currentDate;
  let feedbackTimer;

  function readBudget() {
    const budget = budgetInput.valueAsNumber;
    return budgetInput.validity.valid && Number.isFinite(budget) ? budget : 0;
  }

  function hydrateMonthFromCatalogMeals(year, month) {
    monthMealsByDay = getPlannedMealsByMonth(year, month);
    for (const [day, meals] of monthMealsByDay.entries()) {
      const iso = dateKey(year, month, day);
      if (manualOverrides.has(iso)) continue;
      const summary = summarizeDayMeals(meals);
      dayData[day] = {
        location: summary.locations.join(', '),
        amount: summary.totalPriceCents !== null ? Number((summary.totalPriceCents / 100).toFixed(2)) : '',
      };
    }
  }

  function renderPlannedMealsForSelectedDay() {
    if (!plannedMealsList || !plannedMealsEmpty || !plannedMealsNutrition) return;
    const year = Number(yearSelect.value);
    const month = Number(monthSelect.value);
    const iso = dateKey(year, month, selectedDay);
    const meals = getPlannedMealsForDate(iso);

    if (!meals.length) {
      plannedMealsList.replaceChildren();
      plannedMealsEmpty.hidden = false;
      plannedMealsNutrition.hidden = true;
      plannedMealsNutrition.textContent = '';
      return;
    }

    plannedMealsEmpty.hidden = true;
    const summary = summarizeDayMeals(meals);
    if (summary.nutritionTotals) {
      const nt = summary.nutritionTotals;
      const note = summary.missingNutritionCount > 0
        ? ` (${summary.missingNutritionCount} item${summary.missingNutritionCount === 1 ? '' : 's'} without nutrition)`
        : '';
      plannedMealsNutrition.textContent =
        `Day totals: ${Math.round(nt.calories)} kcal · ${Math.round(nt.protein)}g protein · ${Math.round(nt.carbs)}g carbs · ${Math.round(nt.fat)}g fat · ${Math.round(nt.sodium)}mg sodium${note}`;
      plannedMealsNutrition.hidden = false;
    } else {
      plannedMealsNutrition.textContent = 'Nutritional totals unavailable for the planned items on this day.';
      plannedMealsNutrition.hidden = false;
    }

    const fragment = document.createDocumentFragment();
    for (const meal of meals) {
      const li = document.createElement('li');
      li.className = 'planned-meal-item';

      const topRow = document.createElement('div');
      topRow.className = 'planned-meal-row';

      const nameEl = document.createElement('span');
      nameEl.className = 'planned-meal-name';
      nameEl.textContent = meal.servings !== 1 ? `${meal.name} (×${meal.servings})` : meal.name;

      const priceEl = document.createElement('span');
      priceEl.className = 'planned-meal-price';
      priceEl.textContent = meal.priceCents !== null
        ? currencyFormatter.format(meal.priceCents / 100)
        : (meal.priceLabel || 'Price unavailable');

      topRow.append(nameEl, priceEl);
      li.append(topRow);

      const metaParts = [];
      if (meal.locationName) metaParts.push(meal.locationName);
      if (meal.stationName) metaParts.push(meal.stationName);
      if (meal.nutritionSummary && Number.isFinite(meal.nutritionSummary.calories)) {
        metaParts.push(`${Math.round(meal.nutritionSummary.calories)} kcal`);
      } else {
        metaParts.push('Nutrition unavailable');
      }
      if (metaParts.length) {
        const metaEl = document.createElement('span');
        metaEl.className = 'planned-meal-meta';
        metaEl.textContent = metaParts.join(' · ');
        li.append(metaEl);
      }

      if (meal.customizationSummary) {
        const customEl = document.createElement('span');
        customEl.className = 'planned-meal-custom';
        customEl.textContent = meal.customizationSummary;
        li.append(customEl);
      }

      if (meal.containsAllergens.length) {
        const allergenEl = document.createElement('span');
        allergenEl.className = 'planned-meal-allergens';
        allergenEl.textContent = `Allergens: ${meal.containsAllergens.join(', ')}`;
        li.append(allergenEl);
      }

      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'button planned-meal-remove';
      removeBtn.textContent = 'Remove meal';
      removeBtn.setAttribute('aria-label', `Remove ${meal.name} from ${iso}`);
      removeBtn.addEventListener('click', () => {
        removePlannedMeal(meal.id);
        monthMealsByDay = getPlannedMealsByMonth(year, month);
        const remaining = monthMealsByDay.get(selectedDay) ?? [];
        if (!manualOverrides.has(iso)) {
          if (remaining.length) {
            const nextSummary = summarizeDayMeals(remaining);
            dayData[selectedDay] = {
              location: nextSummary.locations.join(', '),
              amount: nextSummary.totalPriceCents !== null ? Number((nextSummary.totalPriceCents / 100).toFixed(2)) : '',
            };
          } else {
            delete dayData[selectedDay];
          }
          const currentData = dayData[selectedDay];
          planLocationInput.value = currentData?.location ?? '';
          planSpendInput.value = (currentData && currentData.amount !== undefined && currentData.amount !== '') ? currentData.amount : '';
        }
        recalculate();
        showFeedback('Meal removed');
      });
      li.append(removeBtn);

      fragment.append(li);
    }

    plannedMealsList.replaceChildren(fragment);
  }

  // Calculate and re-render entire state
  function recalculate() {
    const totalBudget = readBudget();
    const dailyAvg = totalBudget > 0 ? (totalBudget / daysInMonth) : 0;

    // Update header metric
    valDailyAvg.textContent = totalBudget > 0 ? `$${dailyAvg.toFixed(2)} / day` : '$0.00 / day';

    let totalSpent = 0;

    // Keep visible cell information and its accessible name in sync.
    dayButtons.forEach(btn => {
      const day = Number(btn.dataset.day);
      const data = dayData[day];
      const locationText = data?.location?.trim() ?? '';
      const hasAmount = data && data.amount !== undefined && data.amount !== '' && !isNaN(parseFloat(data.amount));
      const amount = hasAmount ? parseFloat(data.amount) : 0;
      const over = hasAmount && amount > dailyAvg;
      const meals = monthMealsByDay.get(day) ?? [];
      totalSpent += amount;

      btn.classList.toggle('day-on', Boolean(hasAmount && !over));
      btn.classList.toggle('day-over', Boolean(over));
      btn.querySelector('.calendar-amount').textContent = hasAmount ? `$${amount.toFixed(2)}` : '—';
      btn.querySelector('.calendar-location').textContent = locationText;
      const mealBadge = btn.querySelector('.calendar-meals-badge');
      if (mealBadge) {
        mealBadge.textContent = meals.length ? `${meals.length} ${meals.length === 1 ? 'meal' : 'meals'}` : '';
        mealBadge.hidden = !meals.length;
      }
      const mealSuffix = meals.length ? `, ${meals.length} planned ${meals.length === 1 ? 'meal' : 'meals'}` : '';
      const name = hasAmount
        ? `$${amount.toFixed(2)} at ${locationText || 'Dining'} (${over ? 'Over Budget' : 'On Budget'})${mealSuffix}`
        : locationText ? `${locationText}, no spend logged${mealSuffix}` : `No spend logged${mealSuffix}`;
      btn.setAttribute('aria-label', `${monthLabel} ${day}: ${name}`);
      btn.title = name;
    });

    // Metrics Banner
    valTotalSpent.textContent = `$${totalSpent.toFixed(2)}`;

    const remaining = Number((totalBudget - totalSpent).toFixed(2));
    if (totalBudget > 0) {
      valRemaining.textContent = `$${Math.abs(remaining).toFixed(2)}${remaining < 0 ? ' over' : ''}`;
      if (remaining >= 0) {
        valRemaining.className = 'metric-value highlight-green';
      } else {
        valRemaining.className = 'metric-value highlight-red';
      }
    } else {
      valRemaining.textContent = '$0.00';
      valRemaining.className = 'metric-value';
    }

    // Overall budget swatch & text
    if (overallSwatch && overallStatusText) {
      overallSwatch.classList.remove('on-budget', 'over-budget', 'neutral');
      overallStatusText.classList.remove('text-green', 'text-red');

      if (totalBudget <= 0) {
        if (totalSpent > 0) {
          overallSwatch.classList.add('over-budget');
          overallStatusText.classList.add('text-red');
          overallStatusText.textContent = `Over Budget ($${totalSpent.toFixed(2)} spent with no budget)`;
        } else {
          overallSwatch.classList.add('neutral');
          overallStatusText.textContent = 'Enter budget to track';
        }
      } else {
        if (remaining >= 0) {
          overallSwatch.classList.add('on-budget');
          overallStatusText.classList.add('text-green');
          overallStatusText.textContent = `On Budget ($${remaining.toFixed(2)} remaining)`;
        } else {
          overallSwatch.classList.add('over-budget');
          overallStatusText.classList.add('text-red');
          overallStatusText.textContent = `Over Budget by $${Math.abs(remaining).toFixed(2)}`;
        }
      }
    }

    // Update detail card for currently selected day
    updateDetailCard(dailyAvg);
    renderPlannedMealsForSelectedDay();
  }

  function updateDetailCard(dailyAvg) {
    const date = new Date(Number(yearSelect.value), Number(monthSelect.value), selectedDay);
    const label = longDate.format(date);
    if (label !== currentDate) {
      const time = document.createElement('time');
      const month = String(date.getMonth() + 1).padStart(2, '0');
      const day = String(date.getDate()).padStart(2, '0');
      time.dateTime = `${date.getFullYear()}-${month}-${day}`;
      time.textContent = label;
      detailHeading.replaceChildren(time);
      currentDate = label;
      saveFeedback.classList.remove('visible');
      clearTimeout(feedbackTimer);
    }

    const totalBudget = readBudget();
    const data = dayData[selectedDay];
    const hasData = data && data.amount !== undefined && data.amount !== '' && !isNaN(parseFloat(data.amount));

    dayStatusPill.classList.remove('status-on', 'status-over', 'status-neutral');

    if (!hasData) {
      dayStatusPill.classList.add('status-neutral');
      dayStatusPill.textContent = 'Not Logged';
    } else {
      const amount = parseFloat(data.amount);
      if (totalBudget > 0 ? (amount > dailyAvg) : (amount > 0)) {
        dayStatusPill.classList.add('status-over');
        dayStatusPill.textContent = 'Over Budget';
      } else {
        dayStatusPill.classList.add('status-on');
        dayStatusPill.textContent = 'On Budget';
      }
    }
  }

  // Select a day
  function selectDay(day) {
    selectedDay = day;
    dayButtons.forEach(btn => {
      if (parseInt(btn.dataset.day, 10) === day) {
        btn.classList.add('day-selected');
        btn.setAttribute('aria-pressed', 'true');
      } else {
        btn.classList.remove('day-selected');
        btn.setAttribute('aria-pressed', 'false');
      }
    });

    const currentData = dayData[day];
    planLocationInput.value = (currentData && currentData.location) ? currentData.location : '';
    planSpendInput.value = (currentData && currentData.amount !== undefined && currentData.amount !== '') ? currentData.amount : '';

    const totalBudget = readBudget();
    const dailyAvg = totalBudget > 0 ? (totalBudget / daysInMonth) : 0;
    updateDetailCard(dailyAvg);
    renderPlannedMealsForSelectedDay();
  }

  // Save spending for current day
  function saveCurrentDay() {
    const loc = planLocationInput.value.trim();
    const rawAmt = planSpendInput.value.trim();

    if (!planSpendInput.validity.valid) return;

    const iso = dateKey(Number(yearSelect.value), Number(monthSelect.value), selectedDay);
    manualOverrides.add(iso);

    if (loc === '' && rawAmt === '') {
      delete dayData[selectedDay];
    } else {
      dayData[selectedDay] = {
        location: loc,
        amount: rawAmt === '' ? '' : (parseFloat(rawAmt) || 0),
      };
    }

    recalculate();
    showFeedback('Saved!');
  }

  // Clear spending and planned catalog meals for current day
  function clearCurrentDay() {
    const year = Number(yearSelect.value);
    const month = Number(monthSelect.value);
    const iso = dateKey(year, month, selectedDay);

    clearPlannedMealsForDate(iso);
    monthMealsByDay = getPlannedMealsByMonth(year, month);
    manualOverrides.delete(iso);
    delete dayData[selectedDay];
    planLocationInput.value = '';
    planSpendInput.value = '';

    recalculate();
    showFeedback('Cleared!');
  }

  function showFeedback(message) {
    clearTimeout(feedbackTimer);
    saveFeedback.textContent = message;
    saveFeedback.classList.add('visible');
    feedbackTimer = setTimeout(() => saveFeedback.classList.remove('visible'), 1600);
  }

  if (budgetInput) {
    budgetInput.addEventListener('input', recalculate);
  }

  if (planLocationInput) {
    planLocationInput.addEventListener('input', () => {
      const iso = dateKey(Number(yearSelect.value), Number(monthSelect.value), selectedDay);
      manualOverrides.add(iso);
      const loc = planLocationInput.value.trim();
      const rawAmt = planSpendInput.value.trim();
      if (loc === '' && rawAmt === '') {
        delete dayData[selectedDay];
      } else {
        if (!dayData[selectedDay]) dayData[selectedDay] = { location: '', amount: '' };
        dayData[selectedDay].location = planLocationInput.value;
      }
      recalculate();
    });
  }

  if (planSpendInput) {
    // Auto update on change/input for instant feedback
    planSpendInput.addEventListener('input', () => {
      const iso = dateKey(Number(yearSelect.value), Number(monthSelect.value), selectedDay);
      manualOverrides.add(iso);
      const raw = planSpendInput.value.trim();
      if (raw === '' && (!planLocationInput.value || planLocationInput.value.trim() === '')) {
        delete dayData[selectedDay];
      } else if (raw !== '') {
        const amt = planSpendInput.valueAsNumber;
        if (planSpendInput.validity.valid && Number.isFinite(amt)) {
          if (!dayData[selectedDay]) dayData[selectedDay] = { location: '', amount: '' };
          dayData[selectedDay].amount = amt;
          dayData[selectedDay].location = planLocationInput.value.trim();
        }
      } else {
        if (dayData[selectedDay]) dayData[selectedDay].amount = '';
      }
      recalculate();
    });
  }

  if (btnSaveDay) {
    btnSaveDay.addEventListener('click', saveCurrentDay);
  }

  if (btnClearDay) {
    btnClearDay.addEventListener('click', clearCurrentDay);
  }

  const prevBtn = document.getElementById('btn-prev-month');
  const nextBtn = document.getElementById('btn-next-month');
  const firstYear = Math.min(2026, currentYear, requestedDate ? requestedDate.year : currentYear);
  const lastYear = Math.max(2027, currentYear + 1, requestedDate ? requestedDate.year : currentYear);
  for (let year = firstYear; year <= lastYear; year++) {
    yearSelect.add(new Option(String(year), String(year)));
  }
  yearSelect.value = String(requestedDate ? requestedDate.year : currentYear);
  monthSelect.value = String(requestedDate ? requestedDate.month : currentMonth);

  function renderMonth() {
    const month = Number(monthSelect.value);
    const year = Number(yearSelect.value);
    const firstDay = new Date(year, month, 1);
    monthLabel = firstDay.toLocaleDateString('en-US', { month: 'short' });
    daysInMonth = new Date(year, month + 1, 0).getDate();

    const key = `${year}-${month}`;
    if (!monthlyEntries.has(key)) monthlyEntries.set(key, {});
    dayData = monthlyEntries.get(key);
    hydrateMonthFromCatalogMeals(year, month);

    const cells = document.createDocumentFragment();
    for (let offset = 0; offset < firstDay.getDay(); offset++) {
      const spacer = document.createElement('span');
      spacer.setAttribute('aria-hidden', 'true');
      cells.append(spacer);
    }
    dayButtons = [];
    for (let day = 1; day <= daysInMonth; day++) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'calendar-day';
      button.dataset.day = String(day);
      if (year === currentYear && month === currentMonth && day === today.getDate()) {
        button.setAttribute('aria-current', 'date');
      }
      const number = document.createElement('span');
      number.className = 'calendar-date';
      number.textContent = String(day);
      const amount = document.createElement('span');
      amount.className = 'calendar-amount';
      const locationEl = document.createElement('span');
      locationEl.className = 'calendar-location';
      const mealsBadge = document.createElement('span');
      mealsBadge.className = 'calendar-meals-badge';
      mealsBadge.hidden = true;
      button.append(number, amount, locationEl, mealsBadge);
      button.addEventListener('click', () => selectDay(day));
      dayButtons.push(button);
      cells.append(button);
    }

    calendarGrid.replaceChildren(cells);
    calendarGrid.setAttribute('aria-label', `${monthLabel} ${year} calendar`);
    prevBtn.disabled = year === firstYear && month === 0;
    nextBtn.disabled = year === lastYear && month === 11;
    selectDay(Math.min(selectedDay, daysInMonth));
    recalculate();
  }

  function changeMonth(offset) {
    const date = new Date(Number(yearSelect.value), Number(monthSelect.value) + offset, 1);
    const year = date.getFullYear();
    if (year < firstYear || year > lastYear) return;
    monthSelect.value = String(date.getMonth());
    yearSelect.value = String(year);
    renderMonth();
  }

  monthSelect.addEventListener('change', renderMonth);
  yearSelect.addEventListener('change', renderMonth);
  prevBtn.addEventListener('click', () => changeMonth(-1));
  nextBtn.addEventListener('click', () => changeMonth(1));
  renderMonth();
});
