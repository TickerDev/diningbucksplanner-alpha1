import {
  catalogErrorMessage,
  diningClient,
  formatAllergenName,
  formatCatalogPrice,
  getDiningApiBaseUrl,
  isCatalogNotFoundError,
  isCatalogUnauthorizedError,
  isLocalApiOverride,
} from '../js/dining-data.js';

const PAGE_LIMIT = 48;

function formatSummaryLine(item) {
  const ns = item.nutritionSummary;
  if (!ns) return 'Nutrition unavailable (TTU menu item)';
  const parts = [];
  if (Number.isFinite(ns.calories)) parts.push(`${Math.round(ns.calories)} cal`);
  if (Number.isFinite(ns.protein)) parts.push(`${Math.round(ns.protein)}g protein`);
  if (Number.isFinite(ns.carbs)) parts.push(`${Math.round(ns.carbs)}g carbs`);
  if (Number.isFinite(ns.fat)) parts.push(`${Math.round(ns.fat)}g fat`);
  return parts.length ? parts.join(' · ') : 'Nutrition unavailable';
}

function formatAllergenLine(item) {
  if (Array.isArray(item.containsAllergens) && item.containsAllergens.length) {
    const names = item.containsAllergens.slice(0, 5).map(formatAllergenName);
    const extra = item.containsAllergens.length > 5 ? ` +${item.containsAllergens.length - 5}` : '';
    return `Allergens: ${names.join(', ')}${extra}`;
  }
  if (typeof item.allergensText === 'string' && item.allergensText.trim()) {
    return `Allergens: ${item.allergensText.trim()}`;
  }
  return '';
}

function toItemCard(item, locationNameById) {
  const locationsLine = Array.isArray(item.locations) && item.locations.length
    ? item.locations.map(id => locationNameById.get(id) ?? id).join(' · ')
    : '';
  return {
    id: item.id,
    name: item.name,
    isCustomizable: Boolean(item.isCustomizable),
    sourceVariant: item.source === 'nutritionix' ? 'nutritionix' : 'scraped',
    sourceLabel: item.source === 'nutritionix' ? 'Nutritionix' : 'TTU Menu',
    priceText: formatCatalogPrice(item),
    nutritionLine: formatSummaryLine(item),
    allergenLine: formatAllergenLine(item),
    locationsLine,
  };
}

export default ({ props, state, resource, onCleanup }) => {
  const urlParams = new URLSearchParams(location.search);
  const scopedLocationParam = urlParams.get('location') ?? '';
  const initialItemParam = urlParams.get('item') ?? '';

  state.searchInput = '';
  state.searchQuery = '';
  state.selectedLocationId = '';
  state.selectedStationId = '';
  state.sourceFilter = '';
  state.customizableOnly = false;
  state.pricedOnly = false;
  state.excludedAllergens = [];
  state.offset = 0;
  state.selectedItemId = initialItemParam;
  state.lastAddedNotice = '';

  let searchTimer = null;
  onCleanup(() => {
    clearTimeout(searchTimer);
  });

  const isScopedMode = () => props.scoped === 'true' || props.scoped === true || Boolean(props.locationid);
  const resolveScopedId = () => props.locationid || scopedLocationParam;

  // Overview resource (loads locations, stations, availableAllergens, and summary counts)
  const catalogResource = resource(
    () => true,
    (_, { signal }) => diningClient().getCatalog({ signal }),
    { initialValue: null, onError() {} },
  );

  // Coverage report (only in directory mode for aggregate metrics)
  const coverageResource = resource(
    () => !isScopedMode(),
    (shouldLoad, { signal }) => (shouldLoad ? diningClient().getCatalogCoverage({ signal }) : null),
    { initialValue: null, onError() {} },
  );

  // Location detail resource (used when browsing a single location by stations)
  const locationDetailResource = resource(
    () => {
      if (isScopedMode()) return resolveScopedId() || null;
      return state.selectedLocationId || null;
    },
    (locId, { signal }) => (locId ? diningClient().getCatalogLocation(locId, { signal }) : null),
    { initialValue: null, onError() {} },
  );

  // Filtered / searched items resource (used whenever search, filters, station, or all-locations view is active)
  const itemsResource = resource(
    () => {
      const scoped = isScopedMode();
      const loc = scoped ? resolveScopedId() : state.selectedLocationId;
      const hasFilters = Boolean(
        state.searchQuery ||
        state.selectedStationId ||
        state.sourceFilter ||
        state.customizableOnly ||
        state.pricedOnly ||
        state.excludedAllergens.length > 0,
      );

      // In station browse mode (a specific location with no filters), locationDetailResource owns the listing.
      if (loc && !hasFilters) return null;

      return JSON.stringify({
        location: loc || undefined,
        station: state.selectedStationId || undefined,
        source: state.sourceFilter || undefined,
        customizable: state.customizableOnly ? true : undefined,
        priced: state.pricedOnly ? true : undefined,
        q: state.searchQuery || undefined,
        excludeAllergens: state.excludedAllergens.length ? state.excludedAllergens : undefined,
        limit: PAGE_LIMIT,
        offset: state.offset,
      });
    },
    (serialized, { signal }) => {
      if (!serialized) return null;
      return diningClient().getCatalogItems(JSON.parse(serialized), { signal });
    },
    { initialValue: null, onError() {} },
  );

  return {
    props: {
      scoped: { type: 'string', default: '' },
      locationid: { type: 'string', default: '' },
    },
    state: {
      catalogResource,
      coverageResource,
      locationDetailResource,
      itemsResource,
      apiBaseUrl: getDiningApiBaseUrl(),
      usingLocalApi: isLocalApiOverride(),
    },
    computed: {
      isScoped() {
        return isScopedMode();
      },
      effectiveLocationId() {
        return this.isScoped ? resolveScopedId() : this.selectedLocationId;
      },
      sectionHeading() {
        return this.isScoped ? 'Food Catalog & Nutrition Calculator' : 'Structured Food Catalog & Nutrition Calculator';
      },
      sectionSubtitle() {
        return this.isScoped
          ? 'Browse all cataloged stations, customizable meals, Nutrition Facts, ingredients, allergens, and available prices independently of daily rotation.'
          : 'Browse and customize foods across Texas Tech dining locations and stations independently of daily availability, with live FDA Nutrition Facts and allergen attribution.';
      },
      primaryError() {
        if (this.isScoped) {
          return this.locationDetailResource.error || this.catalogResource.error;
        }
        return this.catalogResource.error;
      },
      isUnauthorized() {
        return isCatalogUnauthorizedError(this.primaryError);
      },
      isScopedNotFound() {
        return this.isScoped && isCatalogNotFoundError(this.locationDetailResource.error);
      },
      isGeneralError() {
        return Boolean(this.primaryError) && !this.isUnauthorized && !this.isScopedNotFound;
      },
      primaryErrorMessage() {
        return catalogErrorMessage(this.primaryError);
      },
      isInitialLoading() {
        if (this.isScoped) {
          return this.locationDetailResource.initialPending && !this.locationDetailResource.value;
        }
        return this.catalogResource.initialPending && !this.catalogResource.value;
      },
      catalogAvailable() {
        if (this.isUnauthorized || this.isScopedNotFound || this.isGeneralError) return false;
        if (this.isScoped) return Boolean(this.locationDetailResource.value);
        return Boolean(this.catalogResource.value);
      },
      coverageStats() {
        if (this.isScoped) return [];
        const summary = this.coverageResource.value?.summary ?? this.catalogResource.value?.summary;
        if (!summary) return [];
        return [
          { label: 'Catalog locations', value: String(summary.locations ?? 0) },
          { label: 'Stations & sections', value: String(summary.stations ?? 0) },
          { label: 'Unique food items', value: String(summary.uniqueFoodItems ?? 0) },
          { label: 'Customizable meals', value: String(summary.customizableMeals ?? 0) },
          { label: 'Priced items', value: String(summary.totalPricedCatalogItems ?? 0) },
        ];
      },
      locationNameById() {
        const map = new Map();
        for (const loc of this.catalogResource.value?.locations ?? []) {
          map.set(loc.id, loc.name);
        }
        return map;
      },
      locationOptions() {
        return (this.catalogResource.value?.locations ?? []).map(loc => {
          const scopeTag = loc.scope === 'campus-wide' ? 'Campus-wide · ' : '';
          return {
            id: loc.id,
            name: loc.name,
            optionLabel: `${loc.name} (${loc.itemCount} items)`,
            summaryLine: `${scopeTag}${loc.stationCount} stations · ${loc.itemCount} items`,
          };
        });
      },
      stationOptions() {
        if (this.isScoped) {
          return (this.locationDetailResource.value?.stations ?? []).map(st => ({
            id: st.id,
            optionLabel: `${st.name} (${st.itemCount})`,
          }));
        }
        const loc = (this.catalogResource.value?.locations ?? []).find(l => l.id === this.selectedLocationId);
        if (!loc) return [];
        return (loc.stations ?? []).map(st => ({
          id: st.id,
          optionLabel: `${st.name} (${st.itemCount})`,
        }));
      },
      allergenFilterOptions() {
        const list = this.catalogResource.value?.availableAllergens ?? [];
        const excludedSet = new Set(this.excludedAllergens);
        return list.map(key => ({
          key,
          label: formatAllergenName(key),
          excluded: excludedSet.has(key),
        }));
      },
      hasActiveFilters() {
        return Boolean(
          this.searchQuery ||
          this.selectedStationId ||
          this.sourceFilter ||
          this.customizableOnly ||
          this.pricedOnly ||
          this.excludedAllergens.length > 0,
        );
      },
      isStationBrowseMode() {
        return Boolean(this.effectiveLocationId) && !this.hasActiveFilters;
      },
      activeLocationDetail() {
        const detail = this.locationDetailResource.value;
        if (!detail) return null;
        return detail;
      },
      directItemCards() {
        const detail = this.activeLocationDetail;
        if (!detail || !Array.isArray(detail.directItems)) return [];
        const map = this.locationNameById;
        return detail.directItems.map(item => toItemCard(item, map));
      },
      stationViews() {
        const detail = this.activeLocationDetail;
        if (!detail || !Array.isArray(detail.stations)) return [];
        const map = this.locationNameById;
        return detail.stations.map((station, index) => ({
          id: station.id,
          name: station.name,
          description: station.description,
          sourceVariant: station.source === 'nutritionix' ? 'nutritionix' : 'scraped',
          sourceLabel: station.source === 'nutritionix' ? 'Nutritionix station' : 'TTU menu section',
          itemCount: station.itemCount,
          defaultOpen: index < 2,
          items: (station.items ?? []).map(item => toItemCard(item, map)),
        }));
      },
      locationErrorMessage() {
        return catalogErrorMessage(this.locationDetailResource.error, 'Could not load catalog items for this location.');
      },
      itemsErrorMessage() {
        return catalogErrorMessage(this.itemsResource.error, 'Could not search the food catalog.');
      },
      searchItemCards() {
        const items = this.itemsResource.value?.items ?? [];
        const map = this.locationNameById;
        return items.map(item => toItemCard(item, map));
      },
      searchResultsSummary() {
        const data = this.itemsResource.value;
        if (!data) return this.itemsResource.pending ? 'Searching catalog…' : '';
        if (data.total === 0) return '0 food items found';
        const start = data.offset + 1;
        const end = Math.min(data.offset + data.items.length, data.total);
        return `Showing ${start}–${end} of ${data.total} cataloged items`;
      },
      showPagination() {
        const total = this.itemsResource.value?.total ?? 0;
        return total > PAGE_LIMIT;
      },
      canPrevPage() {
        return this.offset > 0;
      },
      canNextPage() {
        const total = this.itemsResource.value?.total ?? 0;
        return this.offset + PAGE_LIMIT < total;
      },
      pageLabel() {
        const total = this.itemsResource.value?.total ?? 0;
        const currentPage = Math.floor(this.offset / PAGE_LIMIT) + 1;
        const totalPages = Math.max(1, Math.ceil(total / PAGE_LIMIT));
        return `Page ${currentPage} of ${totalPages}`;
      },
    },
    actions: {
      onSearchInput(event) {
        this.searchInput = event.target.value;
        clearTimeout(searchTimer);
        searchTimer = setTimeout(() => {
          this.searchQuery = this.searchInput.trim();
          this.offset = 0;
        }, 200);
      },
      onLocationChange() {
        this.selectedStationId = '';
        this.offset = 0;
      },
      pickLocation(locationId) {
        this.selectedLocationId = locationId;
        this.selectedStationId = '';
        this.offset = 0;
      },
      resetPage() {
        this.offset = 0;
      },
      clearFilters() {
        clearTimeout(searchTimer);
        this.searchInput = '';
        this.searchQuery = '';
        this.selectedStationId = '';
        this.sourceFilter = '';
        this.customizableOnly = false;
        this.pricedOnly = false;
        this.excludedAllergens = [];
        this.offset = 0;
      },
      selectItem(itemId) {
        this.selectedItemId = itemId;
      },
      closeItem() {
        this.selectedItemId = '';
      },
      onMealAdded(event) {
        const meal = event?.detail;
        if (meal?.name) {
          this.lastAddedNotice = `Added ${meal.name} for ${meal.date}.`;
        }
      },
      prevPage() {
        this.offset = Math.max(0, this.offset - PAGE_LIMIT);
      },
      nextPage() {
        const total = this.itemsResource.value?.total ?? 0;
        if (this.offset + PAGE_LIMIT < total) {
          this.offset += PAGE_LIMIT;
        }
      },
      retryCatalog() {
        catalogResource.retry();
        if (this.isScoped) locationDetailResource.retry();
        else coverageResource.retry();
      },
      retryLocation() {
        locationDetailResource.retry();
      },
      retryItems() {
        itemsResource.retry();
      },
    },
  };
};
