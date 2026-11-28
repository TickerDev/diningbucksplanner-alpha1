// Local browser storage for customized meals added from the Food Catalog to the Meal Planner.
// Stores non-sensitive meal entries in this browser only; not synced to a remote account.

const STORAGE_KEY = 'dining-bucks-planned-meals-v1';
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const SUMMARY_KEYS = ['calories', 'protein', 'carbs', 'fat', 'fiber', 'sodium', 'sugar'];

let memoryFallback = [];

function getStorage() {
  try {
    if (typeof localStorage !== 'undefined') return localStorage;
  } catch {
    // Fallback to in-memory storage when localStorage is blocked.
  }
  return null;
}

export function localDateString(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function parseLocalDate(dateStr) {
  if (typeof dateStr !== 'string' || !DATE_RE.test(dateStr)) return null;
  const [y, m, d] = dateStr.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  if (date.getFullYear() !== y || date.getMonth() !== m - 1 || date.getDate() !== d) return null;
  return { year: y, month: m - 1, day: d };
}

function sanitizeNutritionSummary(summary) {
  if (!summary || typeof summary !== 'object') return null;
  const clean = {};
  let hasAny = false;
  for (const key of SUMMARY_KEYS) {
    const val = summary[key];
    if (Number.isFinite(val) && val >= 0) {
      clean[key] = Math.round(val * 100) / 100;
      hasAny = true;
    } else {
      clean[key] = null;
    }
  }
  return hasAny ? clean : null;
}

function sanitizeMeal(entry) {
  if (!entry || typeof entry !== 'object') return null;
  if (typeof entry.id !== 'string' || !entry.id.trim()) return null;
  if (!parseLocalDate(entry.date)) return null;
  if (typeof entry.name !== 'string' || !entry.name.trim()) return null;

  const servings = Number(entry.servings);
  const validServings = Number.isFinite(servings) && servings > 0 && servings <= 20 ? servings : 1;
  const priceCents = Number.isSafeInteger(entry.priceCents) && entry.priceCents >= 0 ? entry.priceCents : null;

  return {
    id: entry.id.trim(),
    date: entry.date,
    itemId: typeof entry.itemId === 'string' ? entry.itemId : '',
    name: entry.name.trim(),
    locationName: typeof entry.locationName === 'string' ? entry.locationName.trim() : '',
    stationName: typeof entry.stationName === 'string' && entry.stationName.trim() ? entry.stationName.trim() : null,
    servings: validServings,
    priceCents,
    priceLabel: typeof entry.priceLabel === 'string' && entry.priceLabel.trim() ? entry.priceLabel.trim() : null,
    customizationSummary: typeof entry.customizationSummary === 'string' ? entry.customizationSummary.trim() : '',
    nutritionSummary: sanitizeNutritionSummary(entry.nutritionSummary),
    containsAllergens: Array.isArray(entry.containsAllergens)
      ? entry.containsAllergens.filter(item => typeof item === 'string' && item.trim())
      : [],
    addedAt: typeof entry.addedAt === 'string' ? entry.addedAt : new Date().toISOString(),
  };
}

function readAll() {
  const storage = getStorage();
  if (!storage) return [...memoryFallback];
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map(sanitizeMeal).filter(Boolean);
  } catch {
    return [];
  }
}

function writeAll(meals) {
  const clean = meals.map(sanitizeMeal).filter(Boolean);
  memoryFallback = clean;
  const storage = getStorage();
  if (!storage) return true;
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(clean));
    return true;
  } catch {
    return false;
  }
}

function createMealId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `meal-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function getAllPlannedMeals() {
  return readAll();
}

export function getPlannedMealsForDate(dateStr) {
  if (!parseLocalDate(dateStr)) return [];
  return readAll().filter(meal => meal.date === dateStr);
}

export function getPlannedMealsByMonth(year, monthIndex) {
  const prefix = `${year}-${String(monthIndex + 1).padStart(2, '0')}-`;
  const byDay = new Map();
  for (const meal of readAll()) {
    if (!meal.date.startsWith(prefix)) continue;
    const day = Number(meal.date.slice(8, 10));
    if (!byDay.has(day)) byDay.set(day, []);
    byDay.get(day).push(meal);
  }
  return byDay;
}

export function addPlannedMeal(input) {
  const candidate = sanitizeMeal({
    ...input,
    id: input?.id || createMealId(),
    addedAt: input?.addedAt || new Date().toISOString(),
  });
  if (!candidate) {
    throw new TypeError('Planned meal requires a valid date (YYYY-MM-DD) and meal name.');
  }
  const existing = readAll();
  existing.push(candidate);
  writeAll(existing);
  return candidate;
}

export function removePlannedMeal(id) {
  const existing = readAll();
  const next = existing.filter(meal => meal.id !== id);
  if (next.length !== existing.length) writeAll(next);
  return next;
}

export function clearPlannedMealsForDate(dateStr) {
  if (!parseLocalDate(dateStr)) return [];
  const next = readAll().filter(meal => meal.date !== dateStr);
  writeAll(next);
  return next;
}

/**
 * Aggregate known prices and known nutrition across meals on a single day.
 * Does not fabricate prices or nutrition for items lacking them.
 */
export function summarizeDayMeals(meals) {
  const list = Array.isArray(meals) ? meals : [];
  let pricedCount = 0;
  let totalPriceCents = 0;
  let nutritionCount = 0;
  const totals = {
    calories: 0,
    protein: 0,
    carbs: 0,
    fat: 0,
    sodium: 0,
  };
  const locations = [];

  for (const meal of list) {
    if (meal.locationName && !locations.includes(meal.locationName)) {
      locations.push(meal.locationName);
    }
    if (Number.isSafeInteger(meal.priceCents)) {
      pricedCount += 1;
      totalPriceCents += meal.priceCents;
    }
    if (meal.nutritionSummary) {
      nutritionCount += 1;
      for (const key of Object.keys(totals)) {
        if (Number.isFinite(meal.nutritionSummary[key])) {
          totals[key] += meal.nutritionSummary[key];
        }
      }
    }
  }

  for (const key of Object.keys(totals)) {
    totals[key] = Math.round(totals[key] * 10) / 10;
  }

  return {
    count: list.length,
    pricedCount,
    unpricedCount: list.length - pricedCount,
    totalPriceCents: pricedCount > 0 ? totalPriceCents : null,
    nutritionCount,
    missingNutritionCount: list.length - nutritionCount,
    nutritionTotals: nutritionCount > 0 ? totals : null,
    locations,
  };
}
