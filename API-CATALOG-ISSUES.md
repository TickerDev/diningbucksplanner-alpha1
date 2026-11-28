# Food Catalog API Data-Model Issues (Handoff for API Agent)

During the frontend UX refinement on `feature/food-catalog`, we audited live responses from `GET /api/catalog`, `GET /api/catalog/items`, and `GET /api/catalog/items/:itemId` against `ttu-dining-api/lib/food-catalog.mjs` and `ttu-dining-api/lib/nutrition-calculator.mjs`. Per task instructions, no API code was modified; the frontend applies safe presentation workarounds while documenting the underlying data-model issues below.

---

## 1. Inflated Station Counts and Mixed Station vs. Scraped Menu Section Hierarchy

- **Observed behavior (`ttu-dining-api/lib/food-catalog.mjs:508-608`, `:661`)**:
  - Unmatched scraped TTU menu items are grouped by `scrapedItem.section || scrapedItem.category` and appended directly into `targetLoc.stations[]` alongside Nutritionix dining stations, and `stationCount` sums both together (`184` total = `67` dining stations + `117` scraped menu sections).
  - Examples from live `GET /api/catalog`:
    - **The Market**: reports `stationCount: 37` (`10` actual dining stations + `27` scraped menu sections such as `Side Items`, `Brewed Coffee`, `Traditional`).
    - **The Commons**: reports `stationCount: 25` (`8` dining stations + `17` scraped sections).
    - **Ol' Red's**: reports `stationCount: 25` (`9` dining stations + `16` scraped sections, including a generic section titled `"Item"`).
    - **Fresh Plate**: reports `stationCount: 9` (`3` dining stations + `6` weekday tables: `Monday Menu`–`Friday Menu`, `Breakfast Served Daily Monday - Friday`).
  - Four locations emit **duplicate station names** across sources:
    - Student Union Building: `Boar's Head Deli`
    - Ol' Red's: `Breakfast`
    - Ghost Rider @ Murray Hall: `Pinsa Pizza`
    - Burkhart Cafe: `Pizza`
- **Recommended API fix**:
  - Separate physical dining stations from scraped menu sections (e.g., expose `stations` vs. `menuSections`, or include explicit `kind: "station" | "menu-section"` and `diningStationCount` vs. `menuSectionCount`), and avoid emitting duplicate station headings when a scraped section matches an existing dining station.

---

## 2. Dietary Preferences Categorized as Allergens (`meat` and `animalProducts`)

- **Observed behavior (`ttu-dining-api/lib/nutrition-calculator.mjs:26-32`, `:162-169`)**:
  - `GET /api/catalog` returns `availableAllergens: ["gluten", "milk", "eggs", "fish", "shellfish", "treeNuts", "peanuts", "wheat", "soy", "meat", "animalProducts", "sesame"]`.
  - `meat` and `animalProducts` are dietary attributes (non-vegetarian / non-vegan), not food allergens, yet they appear in `availableAllergens`, `allergens.contains`, and `allergens.fields`.
- **Recommended API fix**:
  - Separate `meat` and `animalProducts` into a dietary/ingredient-preference object or filter parameter (e.g., `dietaryAttributes` / `excludeDietary`) rather than mixing them into `availableAllergens` and `allergens.contains`.

---

## 3. Scraped `allergensText` Mixes Dietary Labels and Meat Indicators With Allergens

- **Observed behavior (`ttu-dining-api/lib/food-catalog.mjs:577`)**:
  - Live `GET /api/catalog/items?source=ttu-menu` returns values in `allergensText` such as:
    - `"Vegetarian"`
    - `"Dairy, Vegetarian"`
    - `"Wheat, Soy, Vegan"`
    - `"Pork"`, `"Beef, Pork, Dairy"`, `"Beef, Soy"`
  - Naive rendering of `allergensText` under an "Allergens" heading incorrectly labels `"Vegetarian"` and `"Vegan"` as allergens.
- **Recommended API fix**:
  - Parse and normalize scraped TTU menu allergen/dietary columns during collection so dietary flags (`Vegetarian`, `Vegan`, `Gluten-Free`, `Halal`, `Kosher`) populate `dietary` only and are stripped from `allergensText`, and meat indicators (`Pork`, `Beef`) are not represented as allergens.

---

## 4. Customizable Items With Empty `defaultSelections` Return `doesNotContain` for Every Allergen

- **Observed behavior (`ttu-dining-api/lib/nutrition-calculator.mjs:193-197`)**:
  - In `aggregateAllergens(components, trackedFields)`, the branch `else if (components.length === 0 || !hasUnknown)` sets `status = "doesNotContain"` for every allergen when `components.length === 0`.
  - On live `GET /api/catalog/items/:itemId`, build-your-own items with `defaultSelections: []` — such as `Build Your Own 6" Sub or Wrap (Sneed)` (`988249`), `Acai Bowl` (`409011`), `Baked Treats` (`485933`), and `Bread & Dessert Station` (`1133356`) — return `contains: []` and `status: "doesNotContain"` for all 12 fields (`gluten`, `milk`, `wheat`, `peanuts`, etc.).
  - Those items also pass `GET /api/catalog/items?excludeAllergens=gluten,milk` even though no ingredients have been selected yet.
- **Recommended API fix**:
  - When `components.length === 0` on a customizable item (or any item with no evaluated ingredient records), set allergen field statuses to `"unknown"` (or include a top-level `complete: false` / `status: "unselected"` flag) instead of `"doesNotContain"`, and ensure `excludeAllergens` does not treat unconfigured/unknown items as verified safe.

---

## 5. General Food Search (`GET /api/catalog/items?q=...`) Sorts Purely Alphabetically

- **Observed behavior (`ttu-dining-api/lib/food-catalog.mjs:757`)**:
  - `listItems()` sorts strictly by `a.name.localeCompare(b.name)`, interleaving scraped-only items that lack nutritional data alongside full nutrition-backed items across paginated responses.
- **Recommended API fix**:
  - Add relevance / nutrition-first ordering (or a `sort=relevance` default when `q` is provided) that prioritizes items with nutritional information and closer name matches ahead of items without nutritional information.
