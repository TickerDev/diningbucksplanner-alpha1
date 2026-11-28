import assert from 'node:assert/strict';
import { once } from 'node:events';
import { IncomingMessage, ServerResponse } from 'node:http';
import { Duplex } from 'node:stream';
import test from 'node:test';
import { createApp } from '../../ENGR-1340 Project 2/ttu-dining-api/lib/app.mjs';
import { createFoodCatalog } from '../../ENGR-1340 Project 2/ttu-dining-api/lib/food-catalog.mjs';
import { createDiningApi, DiningApiError } from '../js/dining-api.js';
import {
  analyzeItemAllergens,
  buildCalculateGroupsPayload,
  buildNutritionFactsModel,
  catalogErrorMessage,
  createDefaultSelectionsState,
  foodCatalogLink,
  foodItemActionLabel,
  foodItemLink,
  formatAllergenName,
  formatCatalogPrice,
  hasNutritionInfo,
  isCatalogNotFoundError,
  isCatalogUnauthorizedError,
  isDietaryPreferenceKey,
  isStandaloneAddon,
  locationMenuLink,
  mergeLocationStations,
  parseScrapedAllergensAndDietary,
  partitionMealsAndAddons,
  rankSearchItems,
  splitLocationStations,
} from '../js/dining-data.js';
import {
  addPlannedMeal,
  clearPlannedMealsForDate,
  getPlannedMealsByMonth,
  getPlannedMealsForDate,
  removePlannedMeal,
  summarizeDayMeals,
} from '../js/meal-plan-store.js';

function makeNutrition(values = {}) {
  const base = {
    calories: 0, fatCalories: 0, totalFat: 0, saturatedFat: 0, transFat: 0,
    polyunsaturatedFat: 0, monounsaturatedFat: 0, cholesterol: 0, sodium: 0,
    totalCarb: 0, fiber: 0, sugars: 0, addedSugars: 0, sugarAlcohol: 0,
    protein: 0, vitaminA: 0, vitaminC: 0, vitaminD: 0, calcium: 0,
    calciumMgFor2018: 0, iron: 0, ironMgFor2018: 0, potassium: 0, caffeine: 0,
    servingUnitQuantity: 1, servingWeight: 0,
  };
  return { ...base, ...values };
}

function makeItemNutrition(calculated = {}, base = {}) {
  const full = makeNutrition(base);
  for (const [k, v] of Object.entries(makeNutrition(calculated))) {
    full[`calculated${k[0].toUpperCase()}${k.slice(1)}`] = v;
  }
  return full;
}

function makeAllergens(present = [], tracked = ['gluten', 'milk', 'soy', 'peanuts']) {
  const set = new Set(present);
  const all = {};
  for (const field of tracked) {
    all[field] = { presence: set.has(field) ? 1 : 0, description: '' };
  }
  return all;
}

function createFixtureApp({ authorized = true } = {}) {
  const nutritionix = {
    generatedAt: '2026-11-28T00:00:00Z',
    availableAllergenFields: { gluten: 1, milk: 1, soy: 1, peanuts: 1 },
    categories: [{ id: 10, name: 'Raider Exchange - Grill', previewOnly: 0, items: [100, 102, 104] }],
    tags: [
      {
        id: 40988,
        name: 'Raider Exchange',
        inmOrder: 0,
        description: 'West Village dining',
        items: [100, 102, 104],
        modifiers: [],
        itemsNotLinkedToSubcateg: [],
        children: [
          { id: 46, name: 'Burgers &amp; Sandwiches', description: '', items: [100], modifiers: [] },
          { id: 48, name: 'Salads &amp; Bowls', description: '', items: [102], modifiers: [] },
          { id: 47, name: 'Flatbread Pizzas', description: '', items: [104], modifiers: [] },
        ],
      },
    ],
    templates: [
      {
        id: 500,
        name: 'Burger Template',
        items: [100],
        groups: [
          { id: 600, multiplier: 1 },
          { id: 601, multiplier: 1 },
          { id: 602, multiplier: 1 },
          { id: 603, multiplier: 1 },
        ],
      },
      {
        id: 501,
        name: 'Hybrid Pizza Template',
        items: [104],
        groups: [{ id: 604, multiplier: 1 }],
      },
      {
        id: 502,
        name: 'BYO Salad Template',
        items: [102],
        groups: [{ id: 605, multiplier: 1 }],
      },
    ],
    groups: [
      {
        id: 600, name: 'Patty (Hidden)', displayName: 'Patty (Hidden)',
        multipleSelect: 1, divideEvenly: 0, disallowUserChange: 1, enablePortions: 0, portions: [],
        modifiers: [
          { id: 1001, multiplier: 1, maxAmount: 2 },
          { id: 1099, multiplier: 1, maxAmount: 1 },
        ],
      },
      {
        id: 601, name: 'Bread Choice', displayName: 'Choose Bread',
        multipleSelect: 0, divideEvenly: 0, disallowUserChange: 0, enablePortions: 0, portions: [],
        modifiers: [
          { id: 1002, multiplier: 1, maxAmount: 1 },
          { id: 1003, multiplier: 1, maxAmount: 1 },
        ],
      },
      {
        id: 602, name: 'Toppings', displayName: 'Add Toppings',
        multipleSelect: 1, divideEvenly: 0, disallowUserChange: 0, enablePortions: 0, portions: [],
        modifiers: [
          { id: 1004, multiplier: 1, maxAmount: 0 },
          { id: 1005, multiplier: 1, maxAmount: 2 },
        ],
      },
      {
        id: 603, name: 'Sauce', displayName: 'Sauce Portion',
        multipleSelect: 0, divideEvenly: 0, disallowUserChange: 0, enablePortions: 1,
        portions: [
          { portionOrder: 1, name: 'Light', multiplier: 0.5, active: 1, selected: 0 },
          { portionOrder: 2, name: 'Regular', multiplier: 1, active: 1, selected: 1 },
          { portionOrder: 3, name: 'Extra', multiplier: 2, active: 1, selected: 0 },
        ],
        modifiers: [{ id: 1006, multiplier: 1, maxAmount: 1 }],
      },
      {
        id: 604, name: 'Pizza Base', displayName: 'Pizza Base',
        multipleSelect: 1, divideEvenly: 0, disallowUserChange: 1, enablePortions: 0, portions: [],
        modifiers: [
          { id: 1007, multiplier: 1, maxAmount: 2 },
          { id: 1008, multiplier: 1, maxAmount: 2 },
        ],
      },
      {
        id: 605, name: 'Salad Base', displayName: 'Choose a Base',
        multipleSelect: 2, divideEvenly: 1, disallowUserChange: 0, enablePortions: 0, portions: [],
        modifiers: [
          { id: 1009, multiplier: 1, maxAmount: 1 },
          { id: 1010, multiplier: 1, maxAmount: 1 },
        ],
      },
    ],
    items: [
      {
        id: 100, name: 'Raider Classic Burger', slug: 'raider-classic-burger',
        description: 'Chargrilled beef burger', ingredientStatement: '',
        categoryId: 10, templateId: 500, isActive: 1, zeroNutrition: 0,
        servingUnitName: 'burger', servingUnitQuantity: 1,
        modifiers: [1001, 1099, 1002, 1003, 1004, 1005, 1006],
        nutrition: makeItemNutrition({ calories: 550, totalFat: 28, saturatedFat: 10, sodium: 720, totalCarb: 40, protein: 32, servingWeight: 230 }),
        allergens: makeAllergens(['gluten', 'milk']),
        defaultModifiers: [
          { id: 1001, quantity: 1, servingSize: 1, servingWeightGrams: 113 },
          { id: 1002, quantity: 1, servingSize: 1, servingWeightGrams: 70 },
          { id: 1006, quantity: 1, servingSize: 1, servingWeightGrams: 30 },
        ],
      },
      {
        id: 102, name: 'Build Your Own Salad', slug: 'byo-salad',
        description: 'Fresh greens', ingredientStatement: '',
        categoryId: 10, templateId: 502, isActive: 1, zeroNutrition: 0,
        servingUnitName: 'salad', servingUnitQuantity: 1,
        modifiers: [1009, 1010],
        nutrition: makeItemNutrition({ calories: 60, totalCarb: 10, fiber: 4, protein: 4, servingWeight: 100 }),
        allergens: makeAllergens([]),
        defaultModifiers: [{ id: 1009, quantity: 1, servingSize: 1, servingWeightGrams: 100 }],
      },
      {
        id: 104, name: 'Cheese Flatbread Slice', slug: 'cheese-flatbread-slice',
        description: 'Baked flatbread', ingredientStatement: '',
        categoryId: 10, templateId: 501, isActive: 1, zeroNutrition: 0,
        servingUnitName: 'slice', servingUnitQuantity: 1,
        modifiers: [1007, 1008],
        nutrition: makeItemNutrition({ calories: 250, totalFat: 10, totalCarb: 28, protein: 12, servingWeight: 100 }),
        allergens: makeAllergens(['gluten', 'milk']),
        defaultModifiers: [
          { id: 1007, quantity: 0.125, servingSize: 1, servingWeightGrams: 60 },
          { id: 1008, quantity: 0.125, servingSize: 1, servingWeightGrams: 40 },
        ],
      },
    ],
    modifiers: [
      {
        id: 1001, name: 'Beef Patty', isActive: 1, zeroNutrition: 0, description: '', ingredientStatement: '100% Beef, Salt, Pepper',
        servingUnitName: 'patty', servingUnitQuantity: 1,
        nutrition: makeNutrition({ calories: 300, totalFat: 20, saturatedFat: 8, cholesterol: 85, sodium: 350, protein: 24, ironMgFor2018: 3.6, servingWeight: 113 }),
        allergens: makeAllergens([]),
      },
      {
        id: 1099, name: 'Locked Non-Default Extra', isActive: 1, zeroNutrition: 0, description: '', ingredientStatement: 'Mystery',
        servingUnitName: 'piece', servingUnitQuantity: 1,
        nutrition: makeNutrition({ calories: 999 }),
        allergens: makeAllergens(['peanuts']),
      },
      {
        id: 1002, name: 'Brioche Bun', isActive: 1, zeroNutrition: 0, description: '', ingredientStatement: 'Enriched Wheat Flour, Butter, Milk',
        servingUnitName: 'bun', servingUnitQuantity: 1,
        nutrition: makeNutrition({ calories: 180, totalFat: 4, saturatedFat: 1, sodium: 250, totalCarb: 32, fiber: 2, sugars: 4, protein: 6, servingWeight: 70 }),
        allergens: makeAllergens(['gluten', 'milk']),
      },
      {
        id: 1003, name: 'Lettuce Wrap', isActive: 1, zeroNutrition: 0, description: '', ingredientStatement: 'Iceberg Lettuce',
        servingUnitName: 'wrap', servingUnitQuantity: 1,
        nutrition: makeNutrition({ calories: 15, totalCarb: 3, fiber: 1, protein: 1, servingWeight: 45 }),
        allergens: makeAllergens([]),
      },
      {
        id: 1004, name: 'American Cheese', isActive: 1, zeroNutrition: 0, description: '', ingredientStatement: 'Cultured Milk, Salt, Enzymes',
        servingUnitName: 'slice', servingUnitQuantity: 1,
        nutrition: makeNutrition({ calories: 80, totalFat: 6, saturatedFat: 4, sodium: 220, protein: 5, calciumMgFor2018: 150, servingWeight: 21 }),
        allergens: makeAllergens(['milk']),
      },
      {
        id: 1005, name: 'Bacon Strips', isActive: 1, zeroNutrition: 0, description: '', ingredientStatement: 'Pork, Water, Salt, Sugar',
        servingUnitName: 'strip', servingUnitQuantity: 2,
        nutrition: makeNutrition({ calories: 90, totalFat: 7, saturatedFat: 2.5, sodium: 290, protein: 6, servingWeight: 16 }),
        allergens: makeAllergens([]),
      },
      {
        id: 1006, name: 'House Burger Sauce', isActive: 1, zeroNutrition: 0, description: '', ingredientStatement: 'Soybean Oil, Egg Yolk, Vinegar',
        servingUnitName: 'tbsp', servingUnitQuantity: 1,
        nutrition: makeNutrition({ calories: 70, totalFat: 4, saturatedFat: 1, sodium: 120, totalCarb: 8, protein: 2, servingWeight: 30 }),
        allergens: makeAllergens(['soy']),
      },
      {
        id: 1007, name: 'Whole Cheese Crust', isActive: 1, zeroNutrition: 0, description: '', ingredientStatement: 'Wheat Crust, Tomato Sauce',
        servingUnitName: 'crust', servingUnitQuantity: 1,
        nutrition: makeNutrition({ calories: 1200, totalFat: 16, totalCarb: 200, protein: 40, sodium: 1600, servingWeight: 480 }),
        allergens: makeAllergens(['gluten']),
      },
      {
        id: 1008, name: 'Mozzarella Topping', isActive: 1, zeroNutrition: 0, description: '', ingredientStatement: 'Part-Skim Mozzarella Cheese',
        servingUnitName: 'cup', servingUnitQuantity: 1,
        nutrition: makeNutrition({ calories: 800, totalFat: 64, totalCarb: 24, protein: 56, sodium: 1600, servingWeight: 320 }),
        allergens: makeAllergens(['milk']),
      },
      {
        id: 1009, name: 'Romaine Lettuce', isActive: 1, zeroNutrition: 0, description: '', ingredientStatement: 'Romaine Lettuce',
        servingUnitName: 'bowl', servingUnitQuantity: 1,
        nutrition: makeNutrition({ calories: 60, totalCarb: 10, fiber: 4, protein: 4, servingWeight: 100 }),
        allergens: makeAllergens([]),
      },
      {
        id: 1010, name: 'Baby Spinach', isActive: 1, zeroNutrition: 0, description: '', ingredientStatement: 'Baby Spinach',
        servingUnitName: 'bowl', servingUnitQuantity: 1,
        nutrition: makeNutrition({ calories: 40, totalCarb: 6, fiber: 4, protein: 4, servingWeight: 80 }),
        allergens: makeAllergens([]),
      },
    ],
  };

  const diningDataset = {
    source: 'https://www.depts.ttu.edu/hospitality/',
    timezone: 'America/Chicago',
    scheduleType: 'regular',
    updatedAt: '2026-11-28T00:00:00Z',
    checkedAt: '2026-11-28T00:00:00Z',
    count: 2,
    stale: false,
    temporarySchedules: [],
    nutritionix: null,
    nutritionIndexSource: null,
    exceptionsUnavailable: false,
    sources: [],
    issues: [],
    nutrition: [],
    locations: [
      {
        id: 'raider-exchange-west-village',
        name: 'Raider Exchange',
        building: 'West Village',
        description: 'Dining venue in West Village.',
        images: [],
        page: null,
        detailSource: null,
        hours: null,
        hoursSource: null,
        hoursNotes: null,
        mealRates: null,
        exceptions: [],
        menus: [
          {
            url: 'https://www.depts.ttu.edu/hospitality/menus/raider-exchange.php',
            retrievedAt: '2026-11-28T00:00:00Z',
            title: 'Grill Menu',
            items: [
              {
                id: 'scraped-1',
                name: 'Raider Classic Burger',
                category: 'Grill',
                section: 'Burgers',
                caption: null,
                description: null,
                price: '$8.99',
                priceCents: 899,
                priceUnit: null,
                days: null,
                rotation: null,
                availabilityText: null,
                allergens: null,
                dietary: { vegan: null, vegetarian: null, glutenFree: null, halal: null, kosher: null },
                ingredients: null,
                nutritionMatches: null,
              },
              {
                id: 'scraped-2',
                name: 'Seasonal Kettle Chips',
                category: 'Grab & Go',
                section: 'Sides',
                caption: null,
                description: 'Crispy kettle chips',
                price: '$2.49',
                priceCents: 249,
                priceUnit: null,
                days: null,
                rotation: 'Week 2',
                availabilityText: null,
                allergens: 'Processed in a facility with soy',
                dietary: { vegan: true, vegetarian: true, glutenFree: null, halal: null, kosher: null },
                ingredients: 'Potatoes, Sunflower Oil, Sea Salt',
                nutritionMatches: null,
              },
            ],
          },
        ],
        menuLinks: null,
        externalLinks: null,
        nutritionSources: null,
      },
      {
        id: 'chick-fil-a-student-union-building',
        name: 'Chick-fil-A',
        building: 'Student Union Building',
        description: 'National chain',
        images: [],
        page: null,
        detailSource: null,
        hours: null,
        hoursSource: null,
        hoursNotes: null,
        mealRates: null,
        exceptions: [],
        menus: [],
        menuLinks: null,
        externalLinks: null,
        nutritionSources: null,
      },
    ],
  };

  const catalog = createFoodCatalog(nutritionix, diningDataset);
  return createApp({
    getDiningData: async () => diningDataset,
    getCatalogData: async () => catalog,
    isCatalogAuthorized: () => authorized,
  });
}

// In-process Fetch adapter backed directly by Express (no TCP port / server started).
function createInProcessFetcher(app) {
  return async function fetcher(url, init = {}) {
    const parsed = new URL(url);
    const bodyBuffer = init.body ? Buffer.from(String(init.body), 'utf8') : Buffer.alloc(0);

    class MockSocket extends Duplex {
      constructor() {
        super();
        this.chunks = [];
        this.remoteAddress = '127.0.0.1';
      }
      _read() {}
      _write(chunk, _encoding, callback) {
        this.chunks.push(Buffer.from(chunk));
        callback();
      }
    }

    const socket = new MockSocket();
    const req = new IncomingMessage(socket);
    req.method = init.method || 'GET';
    req.url = `${parsed.pathname}${parsed.search}`;
    req.httpVersionMajor = 1;
    req.httpVersionMinor = 1;
    req.headers = {
      host: parsed.host,
      accept: 'application/json',
      ...Object.fromEntries(
        Object.entries(init.headers || {}).map(([k, v]) => [k.toLowerCase(), v]),
      ),
    };
    if (bodyBuffer.length) {
      req.headers['content-length'] = String(bodyBuffer.length);
    }

    const res = new ServerResponse(req);
    res.assignSocket(socket);
    const done = once(res, 'finish');

    app(req, res);
    if (bodyBuffer.length) {
      req.emit('data', bodyBuffer);
      req.emit('end');
    }
    await done;
    socket.destroy();

    const rawResponse = Buffer.concat(socket.chunks).toString('utf8');
    const separator = rawResponse.indexOf('\r\n\r\n');
    const bodyText = separator >= 0 ? rawResponse.slice(separator + 4) : rawResponse;

    return {
      ok: res.statusCode >= 200 && res.statusCode < 300,
      status: res.statusCode,
      async json() {
        return JSON.parse(bodyText);
      },
    };
  };
}

test('frontend API client exercises all 6 catalog endpoints against an authorized local Express instance', async () => {
  const app = createFixtureApp({ authorized: true });
  const api = createDiningApi({
    baseUrl: 'http://127.0.0.1:3001',
    fetcher: createInProcessFetcher(app),
  });

  // 1. GET /api/catalog
  const overview = await api.getCatalog();
  assert.equal(overview.locations.length, 1);
  assert.equal(overview.locations[0].name, 'Raider Exchange');
  assert.deepEqual(overview.availableAllergens, ['gluten', 'milk', 'peanuts', 'soy']);

  // 2. GET /api/catalog/coverage
  const coverage = await api.getCatalogCoverage();
  assert.equal(coverage.summary.uniqueFoodItems, 4);
  assert.equal(coverage.summary.scrapedOnlyFoodItems, 1);
  assert.equal(coverage.summary.customizableMeals, 3);

  // 3. GET /api/catalog/locations/:locationId (resolves by TTU diningLocationId!)
  const loc = await api.getCatalogLocation('raider-exchange-west-village');
  assert.equal(loc.name, 'Raider Exchange');
  assert.ok(loc.stations.some(s => s.name === 'Burgers & Sandwiches'));
  assert.ok(loc.stations.some(s => s.source === 'ttu-menu' && s.name === 'Sides'));

  // 404 for unlinked national chain
  await assert.rejects(
    () => api.getCatalogLocation('chick-fil-a-student-union-building'),
    err => isCatalogNotFoundError(err) && catalogErrorMessage(err).includes('not listed for this location'),
  );

  // 4. GET /api/catalog/items with search, source, customizable, priced, excludeAllergens
  const allItems = await api.getCatalogItems({ limit: 50, offset: 0 });
  assert.equal(allItems.total, 4);

  const milkFree = await api.getCatalogItems({ excludeAllergens: ['milk'] });
  assert.equal(milkFree.items.length, 1);
  assert.equal(milkFree.items[0].name, 'Build Your Own Salad');

  const scrapedOnly = await api.getCatalogItems({ source: 'ttu-menu', priced: true });
  assert.equal(scrapedOnly.total, 1);
  assert.equal(scrapedOnly.items[0].name, 'Seasonal Kettle Chips');
  assert.equal(scrapedOnly.items[0].nutritionSummary, null);

  // 5. GET /api/catalog/items/:itemId + POST /api/catalog/calculate for dynamic burger
  const burger = await api.getCatalogItem('100');
  assert.equal(burger.price, '$8.99');
  assert.equal(formatCatalogPrice(burger), '$8.99');

  const selections = createDefaultSelectionsState(burger.groups);
  // Swap bread from Brioche Bun (1002) to Lettuce Wrap (1003), add 2x American Cheese (1004), set sauce to Extra
  selections['601'] = [{ modifierId: '1003', quantity: 1, portionId: null }];
  selections['602'] = [{ modifierId: '1004', quantity: 2, portionId: null }];
  const extraPortion = burger.groups.find(g => g.id === '603').portions.find(p => p.name === 'Extra');
  selections['603'] = [{ modifierId: '1006', quantity: extraPortion.multiplier, portionId: extraPortion.id }];
  // Also attempt to sneak in a locked non-default choice; payload builder must strip it cleanly
  selections['600'].push({ modifierId: '1099', quantity: 1, portionId: null });

  const payloadGroups = buildCalculateGroupsPayload(burger.groups, selections);
  const calc = await api.calculateMeal([{ itemId: burger.id, servings: 1, groups: payloadGroups }]);

  // 300 (patty) + 15 (lettuce) + 160 (2x cheese) + 140 (2x sauce) = 615 kcal
  assert.equal(calc.items[0].nutrition.calories.amount, 615);
  assert.equal(calc.items[0].nutrition.calories.display, 620); // FDA rounding from API
  assert.ok(calc.items[0].allergens.contains.includes('milk'));
  assert.ok(!calc.items[0].allergens.contains.includes('gluten'));
  assert.ok(calc.items[0].allergens.fields.milk.sources.includes('American Cheese'));
  assert.ok(calc.items[0].ingredientStatements.some(s => s.includes('Iceberg Lettuce')));

  const nf = buildNutritionFactsModel(calc.items[0].nutrition);
  assert.equal(nf.calories, '620');
  assert.ok(nf.mainRows.some(r => r.key === 'protein' && r.value === '39g'));
  assert.ok(nf.vitaminRows.some(r => r.key === 'calcium' && r.value === '300mg'));

  // 6. Test divideEvenly salad calculation
  const salad = await api.getCatalogItem('102');
  const saladSelections = {
    '605': [
      { modifierId: '1009', quantity: 1, portionId: null },
      { modifierId: '1010', quantity: 1, portionId: null },
    ],
  };
  const saladCalc = await api.calculateMeal([{
    itemId: salad.id,
    servings: 1,
    groups: buildCalculateGroupsPayload(salad.groups, saladSelections),
  }]);
  // (60 + 40) / 2 = 50 kcal
  assert.equal(saladCalc.items[0].nutrition.calories.amount, 50);
  assert.equal(saladCalc.items[0].selections[0].divideEvenlyFactor, 0.5);

  // 7. Test hybrid fractional default (0.125 pizza slice) preserved without 400 error
  const pizza = await api.getCatalogItem('104');
  const pizzaDefaults = createDefaultSelectionsState(pizza.groups);
  const pizzaCalc = await api.calculateMeal([{
    itemId: pizza.id,
    servings: 2,
    groups: buildCalculateGroupsPayload(pizza.groups, pizzaDefaults),
  }]);
  // 2000 * 0.125 * 2 = 500 kcal
  assert.equal(pizzaCalc.items[0].nutrition.calories.amount, 500);

  // 8. Scraped-only item preserves price & allergens without inventing nutrition
  const chips = await api.getCatalogItem(scrapedOnly.items[0].id);
  assert.equal(chips.source, 'ttu-menu');
  assert.equal(chips.defaultNutrition, null);
  assert.equal(buildNutritionFactsModel(chips.defaultNutrition), null);
  assert.equal(chips.price, '$2.49');
  assert.equal(chips.ingredientStatement, 'Potatoes, Sunflower Oil, Sea Salt');
});

test('frontend API client gracefully detects 403 unauthorized catalog endpoints', async () => {
  const app = createFixtureApp({ authorized: false });
  const api = createDiningApi({
    baseUrl: 'http://127.0.0.1:3001',
    fetcher: createInProcessFetcher(app),
  });

  // Public dining endpoint still succeeds when catalog is unauthorized
  const dining = await api.getDining();
  assert.equal(dining.locations.length, 2);

  await assert.rejects(
    () => api.getCatalog(),
    err => err instanceof DiningApiError && isCatalogUnauthorizedError(err) && catalogErrorMessage(err).includes('unavailable'),
  );
  await assert.rejects(
    () => api.calculateMeal([{ itemId: '100' }]),
    err => isCatalogUnauthorizedError(err),
  );
});

test('meal-plan-store saves, summarizes, removes, and clears customized meals cleanly', () => {
  const date = '2026-11-28';
  clearPlannedMealsForDate(date);

  const addedBurger = addPlannedMeal({
    date,
    itemId: '100',
    name: 'Raider Classic Burger',
    locationName: 'Raider Exchange',
    stationName: 'Burgers & Sandwiches',
    servings: 1,
    priceCents: 899,
    priceLabel: '$8.99',
    customizationSummary: 'Beef Patty, Lettuce Wrap, American Cheese',
    nutritionSummary: { calories: 615, protein: 39, carbs: 19, fat: 40, fiber: 1, sodium: 1030, sugar: 0 },
    containsAllergens: [formatAllergenName('milk'), formatAllergenName('soy')],
  });

  const addedChips = addPlannedMeal({
    date,
    itemId: 'ttu-chips',
    name: 'Seasonal Kettle Chips',
    locationName: 'Raider Exchange',
    stationName: 'Sides',
    servings: 1,
    priceCents: 249,
    priceLabel: '$2.49',
    customizationSummary: '',
    nutritionSummary: null,
    containsAllergens: [],
  });

  const meals = getPlannedMealsForDate(date);
  assert.equal(meals.length, 2);

  const byMonth = getPlannedMealsByMonth(2026, 10); // November = 10
  assert.equal(byMonth.get(28).length, 2);

  const summary = summarizeDayMeals(meals);
  assert.equal(summary.totalPriceCents, 1148);
  assert.equal(summary.nutritionCount, 1);
  assert.equal(summary.missingNutritionCount, 1);
  assert.equal(summary.nutritionTotals.calories, 615);
  assert.deepEqual(summary.locations, ['Raider Exchange']);

  removePlannedMeal(addedBurger.id);
  assert.equal(getPlannedMealsForDate(date).length, 1);
  assert.equal(getPlannedMealsForDate(date)[0].id, addedChips.id);

  clearPlannedMealsForDate(date);
  assert.equal(getPlannedMealsForDate(date).length, 0);
});

test('dietary preferences are never categorized as allergens and incomplete allergen data is never labeled allergen-free', () => {
  // Nutritionix dietary preference keys excluded from allergens
  assert.equal(isDietaryPreferenceKey('meat'), true);
  assert.equal(isDietaryPreferenceKey('animalProducts'), true);
  assert.equal(isDietaryPreferenceKey('milk'), false);
  assert.equal(isDietaryPreferenceKey('peanuts'), false);

  // Scraped allergensText mixing Vegetarian / Vegan / Pork with real allergens
  const parsedVeg = parseScrapedAllergensAndDietary('Dairy, Vegetarian');
  assert.deepEqual(parsedVeg.allergens, ['Dairy']);
  assert.deepEqual(parsedVeg.dietaryLabels, ['Vegetarian']);

  const parsedVegan = parseScrapedAllergensAndDietary('Wheat, Soy, Vegan');
  assert.deepEqual(parsedVegan.allergens, ['Wheat', 'Soy']);
  assert.deepEqual(parsedVegan.dietaryLabels, ['Vegan']);

  const parsedPork = parseScrapedAllergensAndDietary('Pork, Egg, Dairy');
  assert.deepEqual(parsedPork.allergens, ['Egg', 'Dairy']);
  assert.deepEqual(parsedPork.ingredientNotes, ['Contains pork']);

  // Customizable item with empty defaultSelections (API returns all doesNotContain) must NOT be labeled allergen-free
  const emptyByo = {
    isCustomizable: true,
    defaultSelections: [],
    allergens: {
      contains: [],
      fields: {
        gluten: { status: 'doesNotContain', sources: [] },
        milk: { status: 'doesNotContain', sources: [] },
        meat: { status: 'doesNotContain', sources: [] },
      },
    },
  };
  const emptyAnalysis = analyzeItemAllergens(emptyByo, null);
  assert.equal(emptyAnalysis.completeness, 'unselected');
  assert.ok(emptyAnalysis.statusMessage.includes('Select ingredients'));

  // Item with unknown allergen status must be flagged incomplete
  const partialItem = {
    isCustomizable: false,
    defaultSelections: [],
    allergens: {
      contains: ['meat'],
      fields: {
        milk: { status: 'doesNotContain', sources: [] },
        sesame: { status: 'unknown', sources: [] },
        meat: { status: 'contains', sources: ['Beef Patty'] },
      },
    },
  };
  const partialAnalysis = analyzeItemAllergens(partialItem, null);
  assert.equal(partialAnalysis.reportedAllergens.length, 0); // meat is NOT an allergen
  assert.ok(partialAnalysis.ingredientNotes.some(n => n.includes('Contains meat')));
  assert.equal(partialAnalysis.completeness, 'incomplete');
  assert.ok(partialAnalysis.statusMessage.includes('Sesame'));

  // Scraped item with null allergens must report unavailable, never allergen-free
  const scrapedNoAllergens = analyzeItemAllergens({ allergens: null, allergensText: 'Vegetarian' }, null);
  assert.equal(scrapedNoAllergens.reportedAllergens.length, 0);
  assert.deepEqual(scrapedNoAllergens.dietaryLabels, ['Vegetarian']);
  assert.equal(scrapedNoAllergens.completeness, 'unavailable');
});

test('stations split cleanly, search prioritizes nutrition-backed items, and action labels match item capabilities', () => {
  const { diningStations, additionalSections } = splitLocationStations([
    { id: 's1', name: 'Grill', source: 'nutritionix', itemCount: 10 },
    { id: 's2', name: 'Salads', source: 'nutritionix', itemCount: 5 },
    { id: 's3', name: 'Side Items', source: 'ttu-menu', itemCount: 12 },
  ]);
  assert.equal(diningStations.length, 2);
  assert.equal(additionalSections.length, 1);

  const scrapedChip = { id: 'ttu-1', name: 'Apple Chips', isCustomizable: false, nutritionSummary: null };
  const addonSauce = { id: 'nix-addon', name: 'Side of Ranch Dressing', isCustomizable: false, nutritionSummary: { calories: 110 } };
  const staticFries = { id: 'nix-1', name: 'Zesty Fries', isCustomizable: false, nutritionSummary: { calories: 320 } };
  const customBurger = { id: 'nix-2', name: 'Classic Burger', isCustomizable: true, nutritionSummary: { calories: 550 } };

  assert.equal(hasNutritionInfo(scrapedChip), false);
  assert.equal(hasNutritionInfo(staticFries), true);
  assert.equal(isStandaloneAddon(addonSauce), true);
  assert.equal(isStandaloneAddon(customBurger), false);
  assert.equal(foodItemActionLabel(customBurger), 'Customize & Nutrition');
  assert.equal(foodItemActionLabel(staticFries), 'Nutrition Facts');
  assert.equal(foodItemActionLabel(scrapedChip), 'View Item Details');

  // Complete meals & nutrition-backed dishes come before standalone add-ons and items without nutrition
  const ranked = rankSearchItems([scrapedChip, addonSauce, staticFries, customBurger], '');
  assert.deepEqual(ranked.map(i => i.id), ['nix-2', 'nix-1', 'nix-addon', 'ttu-1']);

  // Direct food item, location menu, and catalog deep links
  assert.equal(
    foodItemLink('100', { locationId: 'raider-exchange', stationId: 'grill-1', from: 'menu' }),
    'food-item.html?item=100&location=raider-exchange&station=grill-1&from=menu',
  );
  assert.equal(
    locationMenuLink('the-market', { station: 'breakfast', q: 'eggs' }),
    'location-menu.html?location=the-market&station=breakfast&q=eggs',
  );
  assert.equal(
    foodCatalogLink({ location: 'the-market', q: 'burger' }),
    'location-menu.html?location=the-market&q=burger',
  );

  // Duplicate station names across sources merge into one unified dining station
  const merged = mergeLocationStations([
    { id: 'nix-pizza', name: 'Pizza', source: 'nutritionix', items: [{ id: '1', name: 'Cheese Pizza' }], itemCount: 1 },
    { id: 'ttu-pizza', name: 'Pizza', source: 'ttu-menu', items: [{ id: 'ttu-2', name: 'Pepperoni Slice' }], itemCount: 1 },
    { id: 'ttu-sides', name: 'Sides', source: 'ttu-menu', items: [{ id: 'ttu-3', name: 'Garlic Knots' }], itemCount: 1 },
  ]);
  assert.equal(merged.primaryStations.length, 1);
  assert.equal(merged.primaryStations[0].items.length, 2);
  assert.equal(merged.moreCategories.length, 1);

  // Partition separates complete meals from standalone add-ons
  const partitioned = partitionMealsAndAddons([scrapedChip, addonSauce, staticFries, customBurger]);
  assert.deepEqual(partitioned.meals.map(i => i.id), ['nix-2', 'nix-1', 'ttu-1']);
  assert.deepEqual(partitioned.addons.map(i => i.id), ['nix-addon']);
});
