import { createDiningApi, DiningApiError } from './dining-api.js';

// Public HTTPS base URL for the separately deployed dining API.
const DEFAULT_DINING_API_BASE_URL = 'https://ttudiningapiunofficial.dorelboim.com';
const API_OVERRIDE_STORAGE_KEY = 'dining-api-base-url';

function isLoopbackHost(hostname) {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]' || hostname === '::1';
}

function validateApiBaseUrl(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.username || parsed.password || parsed.search || parsed.hash) return null;
    if (parsed.protocol === 'https:') return parsed.href.replace(/\/+$/, '');
    if (parsed.protocol === 'http:' && isLoopbackHost(parsed.hostname)) {
      return parsed.href.replace(/\/+$/, '');
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Resolve the active TTU Dining API base URL.
 * Defaults to the public HTTPS deployment. When running on a local loopback host,
 * developers can point to an authorized local API via ?api=http://127.0.0.1:3002
 * (persisted for the browser session; ?api=default resets to the public endpoint).
 */
export function getDiningApiBaseUrl() {
  const globalOverride = validateApiBaseUrl(globalThis.__DINING_API_BASE_URL__);
  if (globalOverride) return globalOverride;

  if (typeof location !== 'undefined' && isLoopbackHost(location.hostname)) {
    try {
      const param = new URLSearchParams(location.search).get('api');
      if (param === 'default' || param === 'reset') {
        sessionStorage.removeItem(API_OVERRIDE_STORAGE_KEY);
      } else if (param) {
        const validated = validateApiBaseUrl(param);
        if (validated) {
          sessionStorage.setItem(API_OVERRIDE_STORAGE_KEY, validated);
          return validated;
        }
      }
      const stored = validateApiBaseUrl(sessionStorage.getItem(API_OVERRIDE_STORAGE_KEY));
      if (stored) return stored;
    } catch {
      // Ignore storage/URL access errors and fall back to default.
    }
  }

  return DEFAULT_DINING_API_BASE_URL;
}

export function isLocalApiOverride() {
  return getDiningApiBaseUrl() !== DEFAULT_DINING_API_BASE_URL;
}

export function diningClient(options = {}) {
  return createDiningApi({ baseUrl: getDiningApiBaseUrl(), ...options });
}

export function diningResource(resource, load = (api, signal) => api.getDining({ signal })) {
  return resource(() => true, async (_, { signal }) => {
    // Prepare the local view during prerendering, then request fresh data on activation.
    if (document.prerendering) {
      await new Promise((resolve) => {
        function resume() {
          document.removeEventListener('prerenderingchange', resume);
          signal.removeEventListener('abort', resume);
          resolve();
        }
        document.addEventListener('prerenderingchange', resume, { once: true });
        signal.addEventListener('abort', resume, { once: true });
      });
    }
    signal.throwIfAborted();
    return load(diningClient(), signal);
  }, {
    initialValue: null,
    onError() {},
  });
}

export const nutrientFields = [
  ['calories', 'Calories', 'kcal'],
  ['protein', 'Protein', 'g'],
  ['carbs', 'Carbohydrates', 'g'],
  ['fat', 'Fat', 'g'],
  ['fiber', 'Fiber', 'g'],
  ['sodium', 'Sodium', 'mg'],
  ['sugar', 'Sugar', 'g'],
];

// Dietary preference keys that Nutritionix includes in availableAllergenFields
// but are NOT food allergens. Never categorize these as allergens.
export const DIETARY_PREFERENCE_KEYS = new Set(['meat', 'animalProducts']);

const ALLERGEN_LABELS = {
  gluten: 'Gluten',
  milk: 'Milk',
  eggs: 'Eggs',
  fish: 'Fish',
  shellfish: 'Shellfish',
  treeNuts: 'Tree Nuts',
  peanuts: 'Peanuts',
  wheat: 'Wheat',
  soy: 'Soy',
  meat: 'Meat',
  animalProducts: 'Animal Products',
  corn: 'Corn',
  seeds: 'Seeds',
  sulfites: 'Sulfites',
  nitrates: 'Nitrates',
  yeast: 'Yeast',
  alcohol: 'Alcohol',
  artificialColoring: 'Artificial Coloring',
  onion: 'Onion',
  garlic: 'Garlic',
  msg: 'MSG',
  crustaceanShellfish: 'Crustacean Shellfish',
  molluscanShellfish: 'Molluscan Shellfish',
  sesame: 'Sesame',
  celery: 'Celery',
  mustard: 'Mustard',
  lupin: 'Lupin',
  crossContact: 'Cross-Contact',
};

const DIETARY_FILTER_LABELS = {
  meat: 'Vegetarian (no meat)',
  animalProducts: 'No animal products',
};

export function isDietaryPreferenceKey(key) {
  return DIETARY_PREFERENCE_KEYS.has(key);
}

export function formatAllergenName(key) {
  if (typeof key !== 'string' || !key) return '';
  if (ALLERGEN_LABELS[key]) return ALLERGEN_LABELS[key];
  return key
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/^./, ch => ch.toUpperCase());
}

export function formatDietaryFilterLabel(key) {
  return DIETARY_FILTER_LABELS[key] ?? formatAllergenName(key);
}

// Separate dietary preferences and meat/animal notes out of scraped TTU allergensText
// so labels like "Vegetarian", "Vegan", "Pork", or "Beef" are never presented as allergens.
const SCRAPED_DIETARY_TOKENS = new Map([
  ['vegetarian', 'Vegetarian'],
  ['vegan', 'Vegan'],
  ['gluten-free', 'Gluten-Free'],
  ['gluten free', 'Gluten-Free'],
  ['halal', 'Halal'],
  ['kosher', 'Kosher'],
  ['plant-based', 'Plant-Based'],
  ['plant based', 'Plant-Based'],
  ['smart choices', 'Smart Choices'],
  ['smart choice', 'Smart Choices'],
]);

const SCRAPED_INGREDIENT_NOTES = new Map([
  ['pork', 'Contains pork'],
  ['beef', 'Contains beef'],
  ['chicken', 'Contains chicken'],
  ['turkey', 'Contains turkey'],
  ['meat', 'Contains meat'],
  ['poultry', 'Contains poultry'],
  ['lamb', 'Contains lamb'],
  ['animal products', 'Contains animal products'],
]);

export function parseScrapedAllergensAndDietary(allergensText, dietary = null) {
  const allergens = [];
  const dietaryLabels = [];
  const ingredientNotes = [];

  const pushUnique = (list, value) => {
    if (value && !list.includes(value)) list.push(value);
  };

  if (dietary && typeof dietary === 'object') {
    if (dietary.vegan === true) pushUnique(dietaryLabels, 'Vegan');
    if (dietary.vegetarian === true) pushUnique(dietaryLabels, 'Vegetarian');
    if (dietary.glutenFree === true) pushUnique(dietaryLabels, 'Gluten-Free');
    if (dietary.halal === true) pushUnique(dietaryLabels, 'Halal');
    if (dietary.kosher === true) pushUnique(dietaryLabels, 'Kosher');
  }

  if (typeof allergensText === 'string' && allergensText.trim()) {
    const tokens = allergensText
      .split(/[,;/]+/)
      .map(part => part.trim())
      .filter(Boolean);

    for (const token of tokens) {
      const normalized = token.toLowerCase().replace(/\s+/g, ' ');
      if (SCRAPED_DIETARY_TOKENS.has(normalized)) {
        pushUnique(dietaryLabels, SCRAPED_DIETARY_TOKENS.get(normalized));
      } else if (SCRAPED_INGREDIENT_NOTES.has(normalized)) {
        pushUnique(ingredientNotes, SCRAPED_INGREDIENT_NOTES.get(normalized));
      } else {
        const display = normalized === 'msg' ? 'MSG' : token[0].toUpperCase() + token.slice(1);
        pushUnique(allergens, display);
      }
    }
  }

  return { allergens, dietaryLabels, ingredientNotes };
}

/**
 * Analyze structured or scraped allergen data honestly without categorizing dietary
 * preferences as allergens and without labeling incomplete data as allergen-free.
 */
export function analyzeItemAllergens(item, calcLine = null) {
  const report = calcLine ? calcLine.allergens : item?.allergens;
  const scraped = parseScrapedAllergensAndDietary(
    calcLine?.allergensText ?? item?.allergensText ?? '',
    item?.dietary ?? null,
  );

  const dietaryLabels = [...scraped.dietaryLabels];
  const ingredientNotes = [...scraped.ingredientNotes];
  const pushUnique = (list, value) => {
    if (value && !list.includes(value)) list.push(value);
  };

  if (report && report.fields && typeof report.fields === 'object') {
    const reportedAllergens = [];
    const unknownAllergens = [];

    for (const [key, entry] of Object.entries(report.fields)) {
      if (isDietaryPreferenceKey(key)) {
        if (entry?.status === 'contains') {
          const sources = entry.sources?.length ? ` (${entry.sources.join(', ')})` : '';
          pushUnique(ingredientNotes, `Contains ${formatAllergenName(key).toLowerCase()}${sources}`);
        }
        continue;
      }
      if (entry?.status === 'contains') {
        reportedAllergens.push({
          key,
          label: formatAllergenName(key),
          sourcesText: entry.sources?.length ? entry.sources.join(', ') : '',
        });
      } else if (entry?.status === 'unknown') {
        unknownAllergens.push(formatAllergenName(key));
      }
    }

    const activeSelectionCount = calcLine
      ? (calcLine.selections?.length ?? 0)
      : (item?.defaultSelections?.length ?? 0);
    const hasNoSelectedIngredients = Boolean(item?.isCustomizable) && activeSelectionCount === 0;

    let completeness = 'complete';
    let statusMessage = '';
    if (hasNoSelectedIngredients) {
      completeness = 'unselected';
      statusMessage = 'Select ingredients above to view allergen details for your custom meal.';
    } else if (unknownAllergens.length > 0) {
      completeness = 'incomplete';
      statusMessage = `Allergen data is incomplete for: ${unknownAllergens.join(', ')}.`;
    } else if (reportedAllergens.length === 0) {
      completeness = 'complete';
      statusMessage = 'No tracked major allergens reported for the selected ingredients.';
    }

    return {
      reportedAllergens,
      unknownAllergens,
      dietaryLabels,
      ingredientNotes,
      completeness,
      statusMessage,
    };
  }

  // Item without full structured allergen screening
  const reportedAllergens = scraped.allergens.map((label, idx) => ({
    key: `menu-allergen-${idx}-${label.toLowerCase()}`,
    label,
    sourcesText: '',
  }));

  return {
    reportedAllergens,
    unknownAllergens: [],
    dietaryLabels,
    ingredientNotes,
    completeness: reportedAllergens.length > 0 ? 'incomplete' : 'unavailable',
    statusMessage: reportedAllergens.length > 0
      ? 'Full ingredient-level allergen details are not available for this item.'
      : 'Allergen information is not listed for this item.',
  };
}

/**
 * Determine whether an item has usable nutritional information.
 */
export function hasNutritionInfo(item) {
  if (!item || typeof item !== 'object') return false;
  if (item.nutritionSummary && typeof item.nutritionSummary === 'object') {
    if (Object.values(item.nutritionSummary).some(v => Number.isFinite(v))) return true;
  }
  if (item.defaultNutrition && typeof item.defaultNutrition === 'object') {
    if (Object.values(item.defaultNutrition).some(e => e && e.display !== null && e.display !== undefined)) {
      return true;
    }
  }
  return false;
}

/**
 * Return a student-friendly action button label appropriate to the item's capabilities.
 */
export function foodItemActionLabel(item) {
  if (!item) return 'View Details';
  if (item.isCustomizable && hasNutritionInfo(item)) return 'Customize & Nutrition';
  if (hasNutritionInfo(item)) return 'Nutrition Facts';
  return 'View Item Details';
}

/**
 * Separate actual dining stations (Nutritionix station hierarchy) from scraped TTU menu sections
 * so inflated section counts are not misrepresented as physical dining stations.
 */
export function splitLocationStations(stations) {
  const list = Array.isArray(stations) ? stations : [];
  const diningStations = [];
  const additionalSections = [];
  for (const st of list) {
    if (st.source === 'ttu-menu') {
      additionalSections.push(st);
    } else {
      diningStations.push(st);
    }
  }
  return { diningStations, additionalSections };
}

const STANDALONE_ADDON_RE = /\b(add[- ]?on|condiment|dressing|dipping sauce|side of|extra\s+|topping|packet|ketchup|mustard|mayonnaise|mayo\b|salsa cup|syrup|butter pat|margarine|cream cheese|sour cream|whipped cream|croutons|jalapeno|pickles|olives|relish|hot sauce|bbq sauce|ranch|vinaigrette|gravy)\b/i;

/**
 * Identify standalone ingredients, condiments, dressings, or add-ons so complete meals
 * and primary dishes appear first in browsing and search results.
 */
export function isStandaloneAddon(item) {
  if (!item || typeof item !== 'object') return false;
  if (item.isCustomizable) return false;
  const name = String(item.name ?? '').trim();
  if (!name) return false;
  if (STANDALONE_ADDON_RE.test(name)) return true;
  if (/^(add|extra|side|single slice of)\s+/i.test(name)) return true;
  return false;
}

/**
 * Rank food items so complete meals and items with nutritional information appear ahead
 * of standalone ingredients/add-ons and items without nutritional information.
 */
export function rankSearchItems(items, query = '') {
  const list = Array.isArray(items) ? [...items] : [];
  const normQuery = String(query ?? '').trim().toLowerCase();

  const matchScore = (item) => {
    if (!normQuery) return 0;
    const name = String(item.name ?? '').toLowerCase();
    if (name === normQuery) return 3;
    if (name.startsWith(normQuery)) return 2;
    if (name.includes(normQuery)) return 1;
    return 0;
  };

  return list.sort((a, b) => {
    const aHasNutr = hasNutritionInfo(a) ? 1 : 0;
    const bHasNutr = hasNutritionInfo(b) ? 1 : 0;
    if (aHasNutr !== bHasNutr) return bHasNutr - aHasNutr;

    const aAddon = isStandaloneAddon(a) ? 1 : 0;
    const bAddon = isStandaloneAddon(b) ? 1 : 0;
    if (aAddon !== bAddon) return aAddon - bAddon;

    const aScore = matchScore(a);
    const bScore = matchScore(b);
    if (aScore !== bScore) return bScore - aScore;

    const aCust = a.isCustomizable ? 1 : 0;
    const bCust = b.isCustomizable ? 1 : 0;
    if (aCust !== bCust) return bCust - aCust;

    return String(a.name ?? '').localeCompare(String(b.name ?? ''), undefined, {
      numeric: true,
      sensitivity: 'base',
    });
  });
}

/**
 * Merge station lists for display so matching names across sources (e.g., duplicate "Pizza"
 * or "Breakfast" headings) present as one unified dining station, while keeping actual dining
 * stations clearly distinguished from additional menu categories without exposing source jargon.
 */
export function mergeLocationStations(stations) {
  const { diningStations, additionalSections } = splitLocationStations(stations);
  const byNormName = new Map();
  const primaryStations = [];
  const moreCategories = [];

  for (const st of diningStations) {
    const seen = new Set();
    const items = [];
    for (const item of st.items ?? []) {
      if (!seen.has(item.id)) {
        seen.add(item.id);
        items.push(item);
      }
    }
    const merged = {
      id: st.id,
      stationIds: [st.id],
      name: st.name,
      description: st.description ?? null,
      items,
      itemCount: items.length || st.itemCount || 0,
      isPrimary: true,
    };
    primaryStations.push(merged);
    byNormName.set(String(st.name ?? '').trim().toLowerCase(), { merged, seen });
  }

  for (const sec of additionalSections) {
    const key = String(sec.name ?? '').trim().toLowerCase();
    if (byNormName.has(key)) {
      const target = byNormName.get(key);
      for (const item of sec.items ?? []) {
        if (!target.seen.has(item.id)) {
          target.seen.add(item.id);
          target.merged.items.push(item);
        }
      }
      target.merged.stationIds.push(sec.id);
      target.merged.itemCount = target.merged.items.length || (target.merged.itemCount + (sec.itemCount ?? 0));
      continue;
    }

    const seen = new Set();
    const items = [];
    for (const item of sec.items ?? []) {
      if (!seen.has(item.id)) {
        seen.add(item.id);
        items.push(item);
      }
    }
    moreCategories.push({
      id: sec.id,
      stationIds: [sec.id],
      name: sec.name,
      description: sec.description ?? null,
      items,
      itemCount: items.length || sec.itemCount || 0,
      isPrimary: false,
    });
  }

  return { primaryStations, moreCategories };
}

/**
 * Partition a list of food items into complete meals/primary offerings vs. standalone sides,
 * ingredients, condiments, and add-ons, ranking nutrition-backed items first in each group.
 */
export function partitionMealsAndAddons(items, query = '') {
  const ranked = rankSearchItems(items, query);
  const meals = [];
  const addons = [];
  for (const item of ranked) {
    if (isStandaloneAddon(item)) {
      addons.push(item);
    } else {
      meals.push(item);
    }
  }
  return { meals, addons };
}

export function locationMenuLink(locationId, { station = '', q = '' } = {}) {
  const params = new URLSearchParams();
  if (locationId) params.set('location', String(locationId));
  if (station) params.set('station', String(station));
  if (q) params.set('q', String(q));
  const qs = params.toString();
  return qs ? `location-menu.html?${qs}` : 'food-catalog.html';
}

export function foodItemLink(itemId, { locationId = '', stationId = '', from = '', diningId = '' } = {}) {
  const params = new URLSearchParams();
  if (itemId) params.set('item', String(itemId));
  if (locationId) params.set('location', String(locationId));
  if (stationId) params.set('station', String(stationId));
  if (from) params.set('from', String(from));
  if (diningId) params.set('diningId', String(diningId));
  return `food-item.html?${params.toString()}`;
}

export function foodCatalogLink({ location = '', station = '', q = '' } = {}) {
  if (location) return locationMenuLink(location, { station, q });
  return 'food-catalog.html';
}

const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
export const formatPrice = cents => dollars.format(cents / 100);

export function formatCatalogPrice(item) {
  if (!item) return 'Price not listed';
  if (typeof item.price === 'string' && item.price.trim()) {
    return item.priceUnit ? `${item.price} ${item.priceUnit}` : item.price;
  }
  if (Number.isSafeInteger(item.priceCents) && item.priceCents >= 0) {
    const base = formatPrice(item.priceCents);
    return item.priceUnit ? `${base} ${item.priceUnit}` : base;
  }
  if (item.priceRange && Number.isSafeInteger(item.priceRange.minCents) && Number.isSafeInteger(item.priceRange.maxCents)) {
    if (item.priceRange.minCents === item.priceRange.maxCents) {
      return formatPrice(item.priceRange.minCents);
    }
    return `${formatPrice(item.priceRange.minCents)} – ${formatPrice(item.priceRange.maxCents)}`;
  }
  return 'Price not listed';
}

export function isCatalogUnauthorizedError(error) {
  return error instanceof DiningApiError && error.status === 403;
}

export function isCatalogNotFoundError(error) {
  return error instanceof DiningApiError && error.status === 404;
}

export function catalogErrorMessage(error, fallback = 'Campus menu details are currently unavailable.') {
  if (!error) return '';
  if (error instanceof DiningApiError) {
    if (error.status === 403) {
      return 'Interactive menu nutrition and customization are currently unavailable. Published campus dining hours and menus remain available.';
    }
    if (error.status === 404) {
      return 'Interactive nutrition details are not listed for this location. Published hours and external brand links remain available above.';
    }
    if (error.status === 400 && error.apiMessage) {
      return error.apiMessage;
    }
    if (error.status === 502 || error.status === 503) {
      return 'Menu nutrition data is temporarily unavailable. Please try again shortly.';
    }
    if (error.apiMessage) return error.apiMessage;
  }
  return fallback;
}

export function formatNutrientDisplay(entry) {
  if (!entry || entry.display === null || entry.display === undefined) return null;
  const text = String(entry.display);
  if (!entry.unit) return text;
  if (entry.unit === '%') return `${text}%`;
  return `${text}${entry.unit === 'g' || entry.unit === 'mg' || entry.unit === 'mcg' ? entry.unit : ` ${entry.unit}`}`;
}

export function formatDailyValue(entry) {
  if (!entry || !Number.isFinite(entry.dailyValuePercent)) return '';
  return `${Math.round(entry.dailyValuePercent)}%`;
}

const NUTRITION_LABEL_SPEC = [
  { key: 'fat', label: 'Total Fat', level: 'major', section: 'main', alwaysShow: true },
  { key: 'saturatedFat', label: 'Saturated Fat', level: 'sub', section: 'main' },
  { key: 'transFat', label: 'Trans Fat', level: 'sub', section: 'main' },
  { key: 'polyunsaturatedFat', label: 'Polyunsaturated Fat', level: 'sub', section: 'main' },
  { key: 'monounsaturatedFat', label: 'Monounsaturated Fat', level: 'sub', section: 'main' },
  { key: 'cholesterol', label: 'Cholesterol', level: 'major', section: 'main', alwaysShow: true },
  { key: 'sodium', label: 'Sodium', level: 'major', section: 'main', alwaysShow: true },
  { key: 'carbs', label: 'Total Carbohydrate', level: 'major', section: 'main', alwaysShow: true },
  { key: 'fiber', label: 'Dietary Fiber', level: 'sub', section: 'main' },
  { key: 'sugar', label: 'Total Sugars', level: 'sub', section: 'main' },
  { key: 'addedSugar', label: 'Includes Added Sugars', level: 'sub-deep', section: 'main' },
  { key: 'sugarAlcohol', label: 'Sugar Alcohol', level: 'sub', section: 'main' },
  { key: 'protein', label: 'Protein', level: 'major', section: 'main', alwaysShow: true },
  { key: 'vitaminD', label: 'Vitamin D', level: 'mineral', section: 'vitamins' },
  { key: 'calcium', label: 'Calcium', level: 'mineral', section: 'vitamins' },
  { key: 'iron', label: 'Iron', level: 'mineral', section: 'vitamins' },
  { key: 'potassium', label: 'Potassium', level: 'mineral', section: 'vitamins' },
  { key: 'vitaminA', label: 'Vitamin A', level: 'mineral', section: 'vitamins' },
  { key: 'vitaminC', label: 'Vitamin C', level: 'mineral', section: 'vitamins' },
  { key: 'caffeine', label: 'Caffeine', level: 'mineral', section: 'vitamins', hideWhenZero: true },
];

/**
 * Format an API FullNutrition object into structured FDA Nutrition Facts rows.
 * Uses only API-provided FDA display values and dailyValuePercent without recalculating.
 */
export function buildNutritionFactsModel(nutrition) {
  if (!nutrition || typeof nutrition !== 'object') return null;
  const hasAny = Object.values(nutrition).some(entry => entry && entry.display !== null && entry.display !== undefined);
  if (!hasAny) return null;

  const caloriesEntry = nutrition.calories;
  const fatCaloriesEntry = nutrition.fatCalories;
  const caloriesDisplay = caloriesEntry && caloriesEntry.display !== null && caloriesEntry.display !== undefined
    ? String(caloriesEntry.display)
    : '—';
  const fatCaloriesDisplay = fatCaloriesEntry && fatCaloriesEntry.display !== null && fatCaloriesEntry.display !== undefined
    ? String(fatCaloriesEntry.display)
    : null;

  const mainRows = [];
  const vitaminRows = [];

  for (const spec of NUTRITION_LABEL_SPEC) {
    const entry = nutrition[spec.key];
    const valueText = formatNutrientDisplay(entry);
    if (valueText === null) {
      if (spec.alwaysShow) {
        mainRows.push({
          key: spec.key,
          label: spec.label,
          level: spec.level,
          value: '—',
          dv: '',
          unavailable: true,
        });
      }
      continue;
    }
    if (spec.hideWhenZero && entry.amount === 0) continue;

    const row = {
      key: spec.key,
      label: spec.label,
      level: spec.level,
      value: valueText,
      dv: formatDailyValue(entry),
      unavailable: false,
    };
    if (spec.section === 'vitamins') {
      vitaminRows.push(row);
    } else {
      mainRows.push(row);
    }
  }

  return {
    calories: caloriesDisplay,
    fatCalories: fatCaloriesDisplay,
    mainRows,
    vitaminRows,
  };
}

/**
 * Create initial UI selection map for an item's customization groups.
 * Returns a plain object keyed by groupId -> array of { modifierId, quantity, portionId }.
 */
export function createDefaultSelectionsState(groups) {
  const result = {};
  for (const group of groups ?? []) {
    const defaultPortion = group.portionsEnabled && Array.isArray(group.portions) && group.portions.length
      ? (group.portions.find(p => p.isDefault) ?? group.portions[0])
      : null;

    const selected = [];
    for (const choice of group.choices ?? []) {
      if (!choice.isDefault) continue;
      if (defaultPortion) {
        const matchedPortion = group.portions.find(p => Math.abs(p.multiplier - choice.defaultQuantity) < 1e-6)
          ?? defaultPortion;
        selected.push({
          modifierId: choice.modifierId,
          quantity: matchedPortion.multiplier,
          portionId: matchedPortion.id,
        });
      } else {
        selected.push({
          modifierId: choice.modifierId,
          quantity: choice.defaultQuantity,
          portionId: null,
        });
      }
    }
    result[group.id] = selected;
  }
  return result;
}

/**
 * Build the `groups` array for POST /api/catalog/calculate from UI selection state,
 * strictly enforcing API constraints without duplicating calculation math.
 */
export function buildCalculateGroupsPayload(groups, selectionsByGroup) {
  const payload = [];
  for (const group of groups ?? []) {
    const entries = selectionsByGroup?.[group.id] ?? [];
    const choiceById = new Map((group.choices ?? []).map(c => [c.modifierId, c]));
    const sanitized = [];
    const seen = new Set();

    for (const entry of entries) {
      const choice = choiceById.get(entry.modifierId);
      if (!choice || seen.has(choice.modifierId)) continue;
      if (group.disallowUserChange && !choice.isDefault) continue;
      if (group.maxSelections !== null && sanitized.length >= group.maxSelections) break;
      seen.add(choice.modifierId);

      if (group.portionsEnabled && Array.isArray(group.portions) && group.portions.length > 0) {
        const portion = group.portions.find(p => p.id === entry.portionId)
          ?? group.portions.find(p => p.isDefault)
          ?? group.portions[0];
        sanitized.push({
          modifierId: choice.modifierId,
          portionId: portion.id,
        });
      } else {
        const limit = choice.maxQuantity ?? 100;
        let qty = Number(entry.quantity);
        if (!Number.isFinite(qty) || qty <= 0) {
          qty = choice.isDefault ? choice.defaultQuantity : 1;
        }
        const isDefaultFraction = choice.isDefault && Math.abs(qty - choice.defaultQuantity) < 1e-6;
        if (!isDefaultFraction) {
          qty = Math.max(1, Math.min(limit, Math.round(qty)));
        } else if (qty > limit) {
          qty = limit;
        }
        sanitized.push({
          modifierId: choice.modifierId,
          quantity: qty,
        });
      }
    }

    payload.push({
      groupId: group.id,
      choices: sanitized,
    });
  }
  return payload;
}

export function pricedItems(location) {
  return (location.menus ?? []).flatMap(menu => menu.items).filter(item =>
    Number.isSafeInteger(item.priceCents) && item.priceCents >= 0 && !item.priceUnit);
}

export function lowestListedPrice(location) {
  const prices = pricedItems(location).map(item => item.priceCents);
  return prices.length ? Math.min(...prices) : null;
}

export function diningAvailability(location) {
  const availability = location.availability;
  if (availability?.open === true) return { state: 'open', label: 'Scheduled open' };
  if (availability?.open !== false) return { state: 'unavailable', label: 'Hours unconfirmed' };

  const holidayClosure = availability.basis === 'holiday' && location.exceptions?.some(exception =>
    exception.date === availability.date && exception.kind === 'holiday' &&
    (exception.allClosed === true || exception.hours?.length === 0));
  return holidayClosure
    ? { state: 'holiday', label: 'Closed for the holiday' }
    : { state: 'closed', label: 'Scheduled closed' };
}

export function diningInfoLink(id) {
  return `dining-location.html?location=${encodeURIComponent(id)}`;
}
