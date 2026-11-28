# Dining API browser client

Import `createDiningApi` from [dining-api.js](dining-api.js). Pass the deployed Worker URL (or an authorized local Node API base URL) before `/api/dining`. The client has no dependencies and can be imported into Plain component modules.

## Public dining endpoints

| Method | Returns |
| --- | --- |
| `getHealth(options)` | API process status |
| `getDining(options)` | Dining dataset with locations, menus, weekly and dated schedules, and current availability |
| `getLocation(id, options)` | One location by the ID from `getDining()` |
| `getNutrition(options)` | Nutrition documents and published Nutritionix link |
| `getFreshPlateNutrition(options)` | Fresh Plate daily nutrition document |
| `getCoverage(options)` | Coverage counts and source issues by location |

## Structured food catalog & calculation endpoints (authorization required)

These endpoints require an authorized API instance (`DINING_NUTRITION_AUTHORIZED=true` and dataset configuration on the API server). Unauthorized API deployments return HTTP `403`, which throws `DiningApiError` with `status === 403`.

| Method | Endpoint | Returns |
| --- | --- | --- |
| `getCatalog(options)` | `GET /api/catalog` | Catalog overview with locations, stations, summary counts, and tracked allergen keys |
| `getCatalogLocation(locationId, options)` | `GET /api/catalog/locations/:locationId` | Location detail resolved by catalog slug, Nutritionix `tagId`, or TTU `diningLocationId`, with `directItems` and `stations` |
| `getCatalogItems(params, options)` | `GET /api/catalog/items` | Paginated item directory (`total`, `limit`, `offset`, `items`) supporting `location`, `station`, `source`, `customizable`, `priced`, `q`, `excludeAllergens`, `limit`, and `offset` |
| `getCatalogItem(itemId, options)` | `GET /api/catalog/items/:itemId` | Full item detail with `defaultNutrition`, `allergens`, `placements`, `defaultSelections`, and customization `groups` |
| `calculateMeal(items, options)` | `POST /api/catalog/calculate` | On-demand FDA Nutrition Facts, serving weight, active selections (with `divideEvenlyFactor`), combined `totals`, and allergen attribution for 1–30 items |
| `getCatalogCoverage(options)` | `GET /api/catalog/coverage` | Aggregate and per-location food catalog coverage counts |

All methods return promises containing the API's JSON responses. Each accepts an optional `{ signal }`. HTTP failures and unexpected responses throw `DiningApiError` with `status`, `url`, and optional `apiMessage` properties. Fetch network and cancellation errors retain their original types. See the endpoint schemas in `ttu-dining-api/README.md` for full field details.

## Local authorized API testing

[dining-data.js](dining-data.js) defaults to the public HTTPS deployment. When running the frontend from `localhost` or `127.0.0.1`, you can point the browser session at an authorized local API instance by opening any page with `?api=http://127.0.0.1:3001` (saved in `sessionStorage` for the current tab; `?api=default` resets to the public endpoint). No private credentials or datasets are stored in the frontend.

## Plain component example

In a sibling component module such as `components/dining-info.js`, import the client helpers using a relative path and pass the resource's cancellation signal:

```js
import { diningResource } from '../js/dining-data.js';

export default ({ resource }) => {
  const diningData = diningResource(resource);

  return { state: { diningData } };
};
```

In templates, guard `diningData.value` before reading its properties. Use `diningData.pending` and `diningData.error` for loading and error feedback. Distinguish `403` (unauthorized catalog) and `404` (unlinked national chain) from transient errors so existing `/api/dining` hours and menus remain usable.
