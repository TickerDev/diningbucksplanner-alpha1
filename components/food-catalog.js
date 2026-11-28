import {
  catalogErrorMessage,
  diningAvailability,
  diningClient,
  diningInfoLink,
  diningResource,
  foodItemActionLabel,
  formatAllergenName,
  formatCatalogPrice,
  formatDietaryFilterLabel,
  hasNutritionInfo,
  isCatalogNotFoundError,
  isCatalogUnauthorizedError,
  isDietaryPreferenceKey,
  parseScrapedAllergensAndDietary,
  rankSearchItems,
  splitLocationStations,
} from '../js/dining-data.js';

const PAGE_SIZE = 24;
const SEARCH_FETCH_LIMIT = 200;

function formatItemMetaLine(item) {
  const parts = [];
  const ns = item.nutritionSummary;
  if (ns && Object.values(ns).some(v => Number.isFinite(v))) {
    if (Number.isFinite(ns.calories)) parts.push(`${Math.round(ns.calories)} cal`);
    if (Number.isFinite(ns.protein)) parts.push(`${Math.round(ns.protein)}g protein`);
    if (Number.isFinite(ns.carbs)) parts.push(`${Math.round(ns.carbs)}g carbs`);
    if (Number.isFinite(ns.fat)) parts.push(`${Math.round(ns.fat)}g fat`);
  } else {
    parts.push('Nutrition info not listed');
  }

  if (item.isCustomizable) {
    parts.push('Customizable');
  }

  // Include dietary labels extracted cleanly (never shown under allergens)
  const parsed = parseScrapedAllergensAndDietary(item.allergensText ?? '', item.dietary ?? null);
  for (const label of parsed.dietaryLabels) {
    parts.push(label);
  }
  return parts.join(' · ');
}

function formatItemAllergenSummary(item) {
  if (Array.isArray(item.containsAllergens) && item.containsAllergens.length) {
    const trueAllergens = item.containsAllergens.filter(key => !isDietaryPreferenceKey(key));
    if (!trueAllergens.length) return '';
    const names = trueAllergens.slice(0, 5).map(formatAllergenName);
    const extra = trueAllergens.length > 5 ? ` +${trueAllergens.length - 5}` : '';
    return `Contains: ${names.join(', ')}${extra}`;
  }
  if (typeof item.allergensText === 'string' && item.allergensText.trim()) {
    const parsed = parseScrapedAllergensAndDietary(item.allergensText, item.dietary ?? null);
    if (parsed.allergens.length) {
      return `Menu note — Contains: ${parsed.allergens.join(', ')}`;
    }
  }
  return '';
}

function toMenuRow(item, locationNameById) {
  const priceText = formatCatalogPrice(item);
  const locationsLine = Array.isArray(item.locations) && item.locations.length
    ? item.locations.map(id => locationNameById.get(id) ?? id).join(' · ')
    : '';
  return {
    id: item.id,
    name: item.name,
    hasPrice: priceText !== 'Price not listed',
    priceText,
    metaLine: formatItemMetaLine(item),
    allergenSummary: formatItemAllergenSummary(item),
    locationsLine,
    actionLabel: foodItemActionLabel(item),
  };
}

function cleanCampusWideTitle(name) {
  return String(name ?? '').replace(/^Campus Wide\s*-\s*/i, '').trim() || name;
}

export default ({ props, state, resource, onCleanup }) => {
  const urlParams = new URLSearchParams(location.search);
  const scopedLocationParam = urlParams.get('location') ?? '';
  const initialItemParam = urlParams.get('item') ?? '';

  state.searchInput = '';
  state.searchQuery = '';
  state.selectedLocationId = '';
  state.selectedStationId = '';
  state.nutritionOnly = false;
  state.customizableOnly = false;
  state.pricedOnly = false;
  state.excludedAllergens = [];
  state.pageIndex = 0;
  state.selectedItemId = initialItemParam;

  let searchTimer = null;
  onCleanup(() => {
    clearTimeout(searchTimer);
  });

  const isScopedMode = () => props.scoped === 'true' || props.scoped === true || Boolean(props.locationid);
  const resolveScopedId = () => props.locationid || scopedLocationParam;

  // Fetch campus dining metadata so location cards reuse existing TTU venue photography and live status.
  const dining = diningResource(resource);

  // Catalog overview (locations, stations, available allergen/dietary keys)
  const catalogResource = resource(
    () => true,
    (_, { signal }) => diningClient().getCatalog({ signal }),
    { initialValue: null, onError() {} },
  );

  // Selected location detail (stations & items)
  const locationDetailResource = resource(
    () => {
      if (isScopedMode()) return resolveScopedId() || null;
      return state.selectedLocationId || null;
    },
    (locId, { signal }) => (locId ? diningClient().getCatalogLocation(locId, { signal }) : null),
    { initialValue: null, onError() {} },
  );

  // Ranked search/filter resource: fetches nutrition-backed items first, then additional menu items
  // so general food search always prioritizes items with nutritional information.
  const searchResource = resource(
    () => {
      const scoped = isScopedMode();
      const loc = scoped ? resolveScopedId() : state.selectedLocationId;
      const hasFilters = Boolean(
        state.searchQuery ||
        state.selectedStationId ||
        state.nutritionOnly ||
        state.customizableOnly ||
        state.pricedOnly ||
        state.excludedAllergens.length > 0,
      );

      if (!hasFilters) return null;

      return JSON.stringify({
        location: loc || undefined,
        station: state.selectedStationId || undefined,
        nutritionOnly: state.nutritionOnly,
        customizable: state.customizableOnly ? true : undefined,
        priced: state.pricedOnly ? true : undefined,
        q: state.searchQuery || undefined,
        excludeAllergens: state.excludedAllergens.length ? state.excludedAllergens : undefined,
      });
    },
    async (serialized, { signal }) => {
      if (!serialized) return null;
      const query = JSON.parse(serialized);
      const api = diningClient();
      const sharedParams = {
        location: query.location,
        station: query.station,
        customizable: query.customizable,
        priced: query.priced,
        q: query.q,
        excludeAllergens: query.excludeAllergens,
        limit: SEARCH_FETCH_LIMIT,
        offset: 0,
      };

      const wantsOnlyNutrition = Boolean(query.nutritionOnly || query.customizable || query.excludeAllergens?.length);
      if (wantsOnlyNutrition) {
        const nix = await api.getCatalogItems({ ...sharedParams, source: 'nutritionix' }, { signal });
        const ranked = rankSearchItems(nix.items.filter(hasNutritionInfo), query.q);
        return {
          items: ranked,
          total: nix.total,
          truncated: nix.total > nix.items.length,
        };
      }

      const [nix, ttu] = await Promise.all([
        api.getCatalogItems({ ...sharedParams, source: 'nutritionix' }, { signal }),
        api.getCatalogItems({ ...sharedParams, source: 'ttu-menu' }, { signal }),
      ]);

      const combined = rankSearchItems([...nix.items, ...ttu.items], query.q);
      return {
        items: combined,
        total: nix.total + ttu.total,
        truncated: nix.total > nix.items.length || ttu.total > ttu.items.length,
      };
    },
    { initialValue: null, onError() {} },
  );

  return {
    props: {
      scoped: { type: 'string', default: '' },
      locationid: { type: 'string', default: '' },
    },
    state: {
      dining,
      catalogResource,
      locationDetailResource,
      searchResource,
    },
    computed: {
      isScoped() {
        return isScopedMode();
      },
      effectiveLocationId() {
        return this.isScoped ? resolveScopedId() : this.selectedLocationId;
      },
      sectionHeading() {
        return this.isScoped ? 'Menu & Nutrition Calculator' : 'Explore Campus Menus & Nutrition';
      },
      sectionSubtitle() {
        return this.isScoped
          ? 'Browse dining stations, check FDA Nutrition Facts, customize ingredients, and add meals to your Planner.'
          : 'Pick a dining hall to browse by station, or search across campus for menus, Nutrition Facts, and customizable meals.';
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
      diningById() {
        const map = new Map();
        for (const loc of this.dining.value?.locations ?? []) {
          map.set(loc.id, loc);
        }
        return map;
      },
      locationNameById() {
        const map = new Map();
        for (const loc of this.catalogResource.value?.locations ?? []) {
          map.set(loc.id, loc.name);
        }
        return map;
      },
      selectedLocationName() {
        if (this.isScoped) return this.locationDetailResource.value?.name ?? '';
        return this.locationNameById.get(this.selectedLocationId) ?? '';
      },
      physicalLocationCards() {
        const diningMap = this.diningById;
        return (this.catalogResource.value?.locations ?? [])
          .filter(loc => loc.scope !== 'campus-wide')
          .map(loc => {
            const matchedDining = (loc.diningLocationIds ?? [])
              .map(id => diningMap.get(id))
              .find(Boolean) ?? null;
            const { diningStations } = splitLocationStations(loc.stations);
            const stationCount = diningStations.length;
            const stationLabel = stationCount === 1 ? '1 dining station' : `${stationCount} dining stations`;
            return {
              id: loc.id,
              name: loc.name,
              building: loc.building || matchedDining?.building || '',
              image: matchedDining?.images?.[0] ?? null,
              status: matchedDining ? diningAvailability(matchedDining) : null,
              stationSummary: stationCount > 0 ? `${stationLabel} · ${loc.itemCount} items` : `${loc.itemCount} menu items`,
            };
          });
      },
      campusWideCards() {
        return (this.catalogResource.value?.locations ?? [])
          .filter(loc => loc.scope === 'campus-wide')
          .map(loc => ({
            id: loc.id,
            displayName: cleanCampusWideTitle(loc.name),
            stationSummary: `${loc.itemCount} items`,
          }));
      },
      selectedLocationMeta() {
        const detail = this.activeLocationDetail;
        if (!detail) return null;
        const diningMap = this.diningById;
        return (detail.diningLocationIds ?? []).map(id => diningMap.get(id)).find(Boolean) ?? null;
      },
      selectedLocationPhoto() {
        return this.selectedLocationMeta?.images?.[0] ?? null;
      },
      selectedLocationHoursHref() {
        const id = this.selectedLocationMeta?.id;
        return id ? diningInfoLink(id) : '';
      },
      selectedLocationSummaryLine() {
        const detail = this.activeLocationDetail;
        if (!detail) return '';
        const { diningStations, additionalSections } = splitLocationStations(detail.stations);
        const parts = [];
        if (detail.building) parts.push(detail.building);
        if (diningStations.length) {
          parts.push(diningStations.length === 1 ? '1 dining station' : `${diningStations.length} dining stations`);
        }
        if (additionalSections.length) {
          parts.push(
            additionalSections.length === 1
              ? '1 additional menu section'
              : `${additionalSections.length} additional menu sections`,
          );
        }
        return parts.join(' · ');
      },
      activeStationsSource() {
        if (this.isScoped) return this.locationDetailResource.value?.stations ?? [];
        const loc = (this.catalogResource.value?.locations ?? []).find(l => l.id === this.selectedLocationId);
        return loc?.stations ?? [];
      },
      showStationPicker() {
        return Boolean(this.effectiveLocationId) && this.activeStationsSource.length > 0;
      },
      diningStationOptions() {
        const { diningStations } = splitLocationStations(this.activeStationsSource);
        return diningStations.map(st => ({
          id: st.id,
          optionLabel: `${st.name} (${st.itemCount})`,
        }));
      },
      additionalSectionOptions() {
        const { additionalSections } = splitLocationStations(this.activeStationsSource);
        return additionalSections.map(st => ({
          id: st.id,
          optionLabel: `${st.name} (${st.itemCount})`,
        }));
      },
      trueAllergenOptions() {
        const list = this.catalogResource.value?.availableAllergens ?? [];
        return list
          .filter(key => !isDietaryPreferenceKey(key))
          .map(key => ({ key, label: formatAllergenName(key) }));
      },
      dietaryFilterOptions() {
        const list = this.catalogResource.value?.availableAllergens ?? [];
        return list
          .filter(isDietaryPreferenceKey)
          .map(key => ({ key, label: formatDietaryFilterLabel(key) }));
      },
      hasActiveFilters() {
        return Boolean(
          this.searchQuery ||
          this.selectedStationId ||
          this.nutritionOnly ||
          this.customizableOnly ||
          this.pricedOnly ||
          this.excludedAllergens.length > 0,
        );
      },
      isSearchMode() {
        return this.hasActiveFilters;
      },
      isStationBrowseMode() {
        return !this.hasActiveFilters && Boolean(this.effectiveLocationId);
      },
      isLocationDirectoryMode() {
        return !this.hasActiveFilters && !this.effectiveLocationId;
      },
      activeLocationDetail() {
        return this.locationDetailResource.value ?? null;
      },
      directItemRows() {
        const detail = this.activeLocationDetail;
        if (!detail || !Array.isArray(detail.directItems)) return [];
        const map = this.locationNameById;
        return detail.directItems.map(item => toMenuRow(item, map));
      },
      diningStationViews() {
        const detail = this.activeLocationDetail;
        if (!detail || !Array.isArray(detail.stations)) return [];
        const { diningStations } = splitLocationStations(detail.stations);
        const map = this.locationNameById;
        return diningStations.map((station, index) => ({
          id: station.id,
          name: station.name,
          description: station.description,
          itemCount: station.itemCount,
          defaultOpen: index < 2,
          items: (station.items ?? []).map(item => toMenuRow(item, map)),
        }));
      },
      additionalSectionViews() {
        const detail = this.activeLocationDetail;
        if (!detail || !Array.isArray(detail.stations)) return [];
        const { additionalSections } = splitLocationStations(detail.stations);
        const map = this.locationNameById;
        return additionalSections.map(section => ({
          id: section.id,
          name: section.name,
          itemCount: section.itemCount,
          items: (section.items ?? []).map(item => toMenuRow(item, map)),
        }));
      },
      locationErrorMessage() {
        return catalogErrorMessage(this.locationDetailResource.error, 'Could not load menu items for this location.');
      },
      itemsErrorMessage() {
        return catalogErrorMessage(this.searchResource.error, 'Could not search campus menus.');
      },
      allRankedSearchRows() {
        const items = this.searchResource.value?.items ?? [];
        const map = this.locationNameById;
        return items.map(item => toMenuRow(item, map));
      },
      pagedSearchRows() {
        const start = this.pageIndex * PAGE_SIZE;
        return this.allRankedSearchRows.slice(start, start + PAGE_SIZE);
      },
      searchResultsSummary() {
        const data = this.searchResource.value;
        if (!data) return this.searchResource.pending ? 'Searching campus menus…' : '';
        const count = data.items.length;
        if (count === 0) return 'No matching items found.';
        const start = this.pageIndex * PAGE_SIZE + 1;
        const end = Math.min(start + PAGE_SIZE - 1, count);
        const suffix = data.truncated ? ` (showing top ${count} of ${data.total} — narrow your search for more)` : '';
        return `Showing ${start}–${end} of ${count} matching items, with nutrition-backed items first${suffix}.`;
      },
      showPagination() {
        return this.allRankedSearchRows.length > PAGE_SIZE;
      },
      canPrevPage() {
        return this.pageIndex > 0;
      },
      canNextPage() {
        return (this.pageIndex + 1) * PAGE_SIZE < this.allRankedSearchRows.length;
      },
      pageLabel() {
        const totalPages = Math.max(1, Math.ceil(this.allRankedSearchRows.length / PAGE_SIZE));
        return `Page ${this.pageIndex + 1} of ${totalPages}`;
      },
    },
    actions: {
      onSearchInput(event) {
        this.searchInput = event.target.value;
        clearTimeout(searchTimer);
        searchTimer = setTimeout(() => {
          this.searchQuery = this.searchInput.trim();
          this.pageIndex = 0;
        }, 200);
      },
      pickLocation(locationId) {
        this.selectedLocationId = locationId;
        this.selectedStationId = '';
        this.pageIndex = 0;
      },
      clearLocation() {
        this.selectedLocationId = '';
        this.selectedStationId = '';
        this.pageIndex = 0;
      },
      resetPage() {
        this.pageIndex = 0;
      },
      clearFilters() {
        clearTimeout(searchTimer);
        this.searchInput = '';
        this.searchQuery = '';
        this.selectedStationId = '';
        this.nutritionOnly = false;
        this.customizableOnly = false;
        this.pricedOnly = false;
        this.excludedAllergens = [];
        this.pageIndex = 0;
      },
      hideFailedImage(event) {
        event.target.hidden = true;
      },
      selectItem(itemId) {
        this.selectedItemId = itemId;
      },
      closeItem() {
        this.selectedItemId = '';
      },
      onMealAdded() {},
      prevPage() {
        if (this.pageIndex > 0) this.pageIndex -= 1;
      },
      nextPage() {
        if ((this.pageIndex + 1) * PAGE_SIZE < this.allRankedSearchRows.length) {
          this.pageIndex += 1;
        }
      },
      retryCatalog() {
        catalogResource.retry();
        if (this.isScoped) locationDetailResource.retry();
      },
      retryLocation() {
        locationDetailResource.retry();
      },
      retryItems() {
        searchResource.retry();
      },
    },
  };
};
