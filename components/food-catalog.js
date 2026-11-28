import {
  catalogErrorMessage,
  diningClient,
  diningInfoLink,
  foodCatalogLink,
  foodItemActionLabel,
  foodItemLink,
  formatAllergenName,
  formatCatalogPrice,
  formatDietaryFilterLabel,
  isCatalogNotFoundError,
  isCatalogUnauthorizedError,
  isDietaryPreferenceKey,
  parseScrapedAllergensAndDietary,
  rankSearchItems,
  splitLocationStations,
} from '../js/dining-data.js';

const PAGE_SIZE = 30;
const VIEW_STATE_KEY = 'dining-food-catalog-view-v1';
const VIEW_STATE_TTL_MS = 15 * 60 * 1000;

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

function cleanCampusWideTitle(name) {
  return String(name ?? '').replace(/^Campus Wide\s*-\s*/i, '').trim() || name;
}

function readStoredViewState(expectedFilterKey) {
  try {
    const raw = sessionStorage.getItem(VIEW_STATE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || parsed.filterKey !== expectedFilterKey) return null;
    if (!Number.isFinite(parsed.savedAt) || Date.now() - parsed.savedAt > VIEW_STATE_TTL_MS) return null;
    if (!Array.isArray(parsed.items)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeStoredViewState(payload) {
  try {
    sessionStorage.setItem(VIEW_STATE_KEY, JSON.stringify({ ...payload, savedAt: Date.now() }));
  } catch {
    // Ignore storage quota or private-mode errors.
  }
}

export default ({ props, state, resource, effect, onMount, onCleanup, refs }) => {
  const urlParams = new URLSearchParams(location.search);
  const isScopedInitial = props.scoped === 'true' || props.scoped === true || Boolean(props.locationid);
  const scopedLocationParam = urlParams.get('location') ?? '';

  // Initialize filters from URL params on food-catalog.html so shared URLs and Back navigation stay exact.
  const initialQuery = isScopedInitial ? '' : (urlParams.get('q') ?? '');
  const initialLocation = isScopedInitial ? '' : (urlParams.get('location') ?? '');
  const initialStation = isScopedInitial ? '' : (urlParams.get('station') ?? '');
  const initialExclude = isScopedInitial
    ? []
    : (urlParams.get('exclude') ?? '').split(',').map(s => s.trim()).filter(Boolean);

  state.searchInput = initialQuery;
  state.searchQuery = initialQuery.trim();
  state.selectedLocationId = initialLocation;
  state.selectedStationId = initialStation;
  state.nutritionOnly = !isScopedInitial && urlParams.get('nutrition') === '1';
  state.customizableOnly = !isScopedInitial && urlParams.get('customizable') === '1';
  state.pricedOnly = !isScopedInitial && urlParams.get('priced') === '1';
  state.excludedAllergens = initialExclude;
  state.sidebarOpen = typeof matchMedia === 'function' ? matchMedia('(min-width: 860px)').matches : true;

  // Incremental server-paginated feed state (never loads all 1,199 items at once)
  state.feedItems = [];
  state.feedTotal = null;
  state.feedLoading = false;
  state.feedHasMore = true;
  state.feedError = '';

  let searchTimer = null;
  let activeController = null;
  let feedSeq = 0;
  let activeFilterKey = '';
  let seenIds = new Set();
  let phase = 'nutritionix';
  let nixOffset = 0;
  let nixTotal = null;
  let ttuOffset = 0;
  let ttuTotal = null;
  let pendingScrollRestore = null;
  let sentinelObserver = null;

  const isScopedMode = () => props.scoped === 'true' || props.scoped === true || Boolean(props.locationid);
  const resolveScopedId = () => props.locationid || scopedLocationParam;

  const catalogResource = resource(
    () => true,
    (_, { signal }) => diningClient().getCatalog({ signal }),
    { initialValue: null, onError() {} },
  );

  const locationDetailResource = resource(
    () => (isScopedMode() ? resolveScopedId() || null : null),
    (locId, { signal }) => (locId ? diningClient().getCatalogLocation(locId, { signal }) : null),
    { initialValue: null, onError() {} },
  );

  function buildCurrentFilterKey() {
    const scoped = isScopedMode();
    return JSON.stringify({
      scoped,
      location: scoped ? resolveScopedId() : state.selectedLocationId,
      station: state.selectedStationId,
      q: state.searchQuery,
      nutritionOnly: state.nutritionOnly,
      customizableOnly: state.customizableOnly,
      pricedOnly: state.pricedOnly,
      excludedAllergens: [...state.excludedAllergens].sort(),
    });
  }

  function syncUrlFromState() {
    if (isScopedMode()) return;
    try {
      const next = new URL(location.href);
      const setOrDelete = (key, val) => {
        if (val) next.searchParams.set(key, val);
        else next.searchParams.delete(key);
      };
      setOrDelete('q', state.searchQuery);
      setOrDelete('location', state.selectedLocationId);
      setOrDelete('station', state.selectedStationId);
      setOrDelete('nutrition', state.nutritionOnly ? '1' : '');
      setOrDelete('customizable', state.customizableOnly ? '1' : '');
      setOrDelete('priced', state.pricedOnly ? '1' : '');
      setOrDelete('exclude', state.excludedAllergens.length ? state.excludedAllergens.join(',') : '');
      if (next.href !== location.href) {
        history.replaceState(null, '', next.href);
      }
    } catch {
      // Ignore history API restrictions.
    }
  }

  function saveSnapshot() {
    if (isScopedMode() || !activeFilterKey) return;
    writeStoredViewState({
      catalogUrl: location.href,
      filterKey: activeFilterKey,
      items: Plain.toRaw(state.feedItems),
      phase,
      nixOffset,
      nixTotal,
      ttuOffset,
      ttuTotal,
      feedTotal: state.feedTotal,
      feedHasMore: state.feedHasMore,
      scrollY: typeof window !== 'undefined' ? window.scrollY : 0,
    });
  }

  function abortInFlight() {
    if (activeController) {
      activeController.abort();
      activeController = null;
    }
  }

  function wantsNutritionOnlyPhase() {
    return Boolean(
      state.nutritionOnly ||
      state.customizableOnly ||
      state.excludedAllergens.length > 0,
    );
  }

  function updateFeedTotal() {
    if (wantsNutritionOnlyPhase()) {
      state.feedTotal = nixTotal;
    } else if (nixTotal !== null && ttuTotal !== null) {
      state.feedTotal = nixTotal + ttuTotal;
    } else if (nixTotal !== null) {
      state.feedTotal = nixTotal;
    }
  }

  function loadNextPage() {
    if (state.feedLoading || !state.feedHasMore) return;
    const scoped = isScopedMode();
    if (scoped) {
      const hasScopedFilter = Boolean(
        state.searchQuery ||
        state.nutritionOnly ||
        state.customizableOnly ||
        state.pricedOnly ||
        state.excludedAllergens.length > 0,
      );
      if (!hasScopedFilter) return;
    }

    const requestSeq = ++feedSeq;
    abortInFlight();
    const controller = new AbortController();
    activeController = controller;
    state.feedLoading = true;
    state.feedError = '';

    const activeLoc = scoped ? resolveScopedId() : state.selectedLocationId;
    const sharedParams = {
      location: activeLoc || undefined,
      station: state.selectedStationId || undefined,
      customizable: state.customizableOnly ? true : undefined,
      priced: state.pricedOnly ? true : undefined,
      q: state.searchQuery || undefined,
      excludeAllergens: state.excludedAllergens.length ? [...state.excludedAllergens] : undefined,
      limit: PAGE_SIZE,
    };

    const runFetch = async () => {
      const api = diningClient();
      const onlyNix = wantsNutritionOnlyPhase();

      // Phase 1: Nutritionix (nutrition-backed items first!)
      if (phase === 'nutritionix') {
        const res = await api.getCatalogItems(
          { ...sharedParams, source: 'nutritionix', offset: nixOffset },
          { signal: controller.signal },
        );
        if (requestSeq !== feedSeq) return;
        nixTotal = res.total;
        nixOffset += res.items.length;

        const batch = rankSearchItems(res.items, state.searchQuery);
        const fresh = [];
        for (const item of batch) {
          if (!seenIds.has(item.id)) {
            seenIds.add(item.id);
            fresh.push(item);
          }
        }
        if (fresh.length) {
          state.feedItems = [...state.feedItems, ...fresh];
        }

        const nixDone = res.items.length < PAGE_SIZE || nixOffset >= nixTotal;
        if (nixDone) {
          if (onlyNix) {
            state.feedHasMore = false;
            updateFeedTotal();
            state.feedLoading = false;
            return;
          }
          phase = 'ttu-menu';
          // If Phase 1 returned zero items (e.g., query only matches scraped items), immediately fetch first Phase 2 page.
          if (fresh.length === 0) {
            const res2 = await api.getCatalogItems(
              { ...sharedParams, source: 'ttu-menu', offset: ttuOffset },
              { signal: controller.signal },
            );
            if (requestSeq !== feedSeq) return;
            ttuTotal = res2.total;
            ttuOffset += res2.items.length;
            const batch2 = rankSearchItems(res2.items, state.searchQuery);
            const fresh2 = [];
            for (const item of batch2) {
              if (!seenIds.has(item.id)) {
                seenIds.add(item.id);
                fresh2.push(item);
              }
            }
            if (fresh2.length) {
              state.feedItems = [...state.feedItems, ...fresh2];
            }
            state.feedHasMore = res2.items.length === PAGE_SIZE && ttuOffset < ttuTotal;
            updateFeedTotal();
            state.feedLoading = false;
            return;
          }
        }

        state.feedHasMore = !nixDone || !onlyNix;
        updateFeedTotal();
        state.feedLoading = false;
        return;
      }

      // Phase 2: Additional TTU menu items (loaded only after nutrition-backed items)
      const res2 = await api.getCatalogItems(
        { ...sharedParams, source: 'ttu-menu', offset: ttuOffset },
        { signal: controller.signal },
      );
      if (requestSeq !== feedSeq) return;
      ttuTotal = res2.total;
      ttuOffset += res2.items.length;

      const batch2 = rankSearchItems(res2.items, state.searchQuery);
      const fresh2 = [];
      for (const item of batch2) {
        if (!seenIds.has(item.id)) {
          seenIds.add(item.id);
          fresh2.push(item);
        }
      }
      if (fresh2.length) {
        state.feedItems = [...state.feedItems, ...fresh2];
      }
      state.feedHasMore = res2.items.length === PAGE_SIZE && ttuOffset < ttuTotal;
      updateFeedTotal();
      state.feedLoading = false;
    };

    runFetch().catch(error => {
      if (error?.name === 'AbortError' || requestSeq !== feedSeq) return;
      state.feedLoading = false;
      state.feedError = catalogErrorMessage(error, 'Could not load campus food items.');
    });
  }

  function resetAndLoadFeed(allowRestore = false) {
    const nextKey = buildCurrentFilterKey();
    if (nextKey === activeFilterKey && state.feedItems.length > 0 && !state.feedError) return;

    abortInFlight();
    feedSeq++;
    activeFilterKey = nextKey;
    syncUrlFromState();

    // Restore exact items & scroll position when returning from food-item.html
    if (allowRestore && !isScopedMode()) {
      const saved = readStoredViewState(nextKey);
      if (saved) {
        state.feedItems = saved.items;
        seenIds = new Set(saved.items.map(i => i.id));
        phase = saved.phase || 'nutritionix';
        nixOffset = Number.isInteger(saved.nixOffset) ? saved.nixOffset : saved.items.length;
        nixTotal = saved.nixTotal ?? null;
        ttuOffset = Number.isInteger(saved.ttuOffset) ? saved.ttuOffset : 0;
        ttuTotal = saved.ttuTotal ?? null;
        state.feedTotal = saved.feedTotal ?? null;
        state.feedHasMore = Boolean(saved.feedHasMore);
        state.feedLoading = false;
        state.feedError = '';
        pendingScrollRestore = Number.isFinite(saved.scrollY) ? saved.scrollY : null;
        if (pendingScrollRestore !== null) {
          Plain.nextTick().then(() => {
            if (pendingScrollRestore !== null) {
              window.scrollTo(0, pendingScrollRestore);
              pendingScrollRestore = null;
            }
          });
        }
        return;
      }
    }

    state.feedItems = [];
    seenIds = new Set();
    phase = 'nutritionix';
    nixOffset = 0;
    nixTotal = null;
    ttuOffset = 0;
    ttuTotal = null;
    state.feedTotal = null;
    state.feedHasMore = true;
    state.feedLoading = false;
    state.feedError = '';

    loadNextPage();
  }

  // React to catalog availability & filter changes (synchronous effect)
  let firstLoad = true;
  effect(() => {
    const available = isScopedMode()
      ? Boolean(locationDetailResource.value)
      : Boolean(catalogResource.value);
    if (!available) return;

    // Read reactive dependencies explicitly so Plain tracks every filter change
    const _deps = [
      state.searchQuery,
      state.selectedLocationId,
      state.selectedStationId,
      state.nutritionOnly,
      state.customizableOnly,
      state.pricedOnly,
      state.excludedAllergens.join(','),
    ];
    void _deps;

    const shouldRestore = firstLoad;
    firstLoad = false;
    resetAndLoadFeed(shouldRestore);
  });

  // Observe load sentinel whenever it mounts in the DOM
  effect(() => {
    const sentinel = refs.loadSentinel;
    if (sentinelObserver) {
      sentinelObserver.disconnect();
      sentinelObserver = null;
    }
    if (!sentinel || typeof IntersectionObserver === 'undefined') return;
    sentinelObserver = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        loadNextPage();
      }
    }, { rootMargin: '280px 0px' });
    sentinelObserver.observe(sentinel);
  });

  onMount(() => {
    const onPageHide = () => saveSnapshot();
    const onDocClick = (event) => {
      const pop = refs.filterPopover;
      if (pop?.open && !pop.contains(event.target)) {
        pop.open = false;
      }
    };
    const onKeyDown = (event) => {
      if (event.key === 'Escape' && refs.filterPopover?.open) {
        refs.filterPopover.open = false;
        refs.filterPopover.querySelector('summary')?.focus();
      }
    };
    window.addEventListener('pagehide', onPageHide);
    document.addEventListener('click', onDocClick);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
      document.removeEventListener('click', onDocClick);
      document.removeEventListener('keydown', onKeyDown);
    };
  });

  onCleanup(() => {
    clearTimeout(searchTimer);
    abortInFlight();
    if (sentinelObserver) {
      sentinelObserver.disconnect();
      sentinelObserver = null;
    }
  });

  function formatRow(item, locationNameById, linkContext) {
    const priceText = formatCatalogPrice(item);
    const locationsLine = Array.isArray(item.locations) && item.locations.length
      ? item.locations.map(id => locationNameById.get(id) ?? id).join(' · ')
      : '';
    return {
      id: item.id,
      name: item.name,
      isCustomizable: Boolean(item.isCustomizable),
      hasPrice: priceText !== 'Price not listed',
      priceText,
      metaLine: formatItemMetaLine(item),
      allergenSummary: formatItemAllergenSummary(item),
      locationsLine,
      actionLabel: foodItemActionLabel(item),
      href: foodItemLink(item.id, linkContext),
    };
  }

  return {
    props: {
      scoped: { type: 'string', default: '' },
      locationid: { type: 'string', default: '' },
    },
    state: {
      catalogResource,
      locationDetailResource,
    },
    computed: {
      isScoped() {
        return isScopedMode();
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
      activeLocationLabel() {
        return this.selectedLocationName || 'All Locations';
      },
      searchPlaceholder() {
        return this.selectedLocationName
          ? `Search dishes at ${this.selectedLocationName}…`
          : 'Search burgers, salads, coffee, or campus dishes…';
      },
      fullCatalogHref() {
        const detail = this.locationDetailResource.value;
        return detail?.id ? foodCatalogLink({ location: detail.id }) : 'food-catalog.html';
      },
      physicalLocations() {
        return (this.catalogResource.value?.locations ?? [])
          .filter(loc => loc.scope !== 'campus-wide')
          .map(loc => {
            const { diningStations, additionalSections } = splitLocationStations(loc.stations);
            const count = diningStations.length;
            return {
              id: loc.id,
              name: loc.name,
              diningLocationIds: loc.diningLocationIds ?? [],
              stationCountLabel: count === 1 ? '1 station' : `${count} stations`,
              diningStations,
              additionalSections,
            };
          });
      },
      campusWideLocations() {
        return (this.catalogResource.value?.locations ?? [])
          .filter(loc => loc.scope === 'campus-wide')
          .map(loc => {
            const { diningStations } = splitLocationStations(loc.stations);
            return {
              id: loc.id,
              displayName: cleanCampusWideTitle(loc.name),
              itemCount: loc.itemCount,
              diningStations,
            };
          });
      },
      selectedLocationHoursHref() {
        if (this.isScoped || !this.selectedLocationId) return '';
        const loc = (this.catalogResource.value?.locations ?? []).find(l => l.id === this.selectedLocationId);
        const diningId = loc?.diningLocationIds?.[0];
        return diningId ? diningInfoLink(diningId) : '';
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
      activeFilterCount() {
        return (
          (this.nutritionOnly ? 1 : 0) +
          (this.customizableOnly ? 1 : 0) +
          (this.pricedOnly ? 1 : 0) +
          this.excludedAllergens.length
        );
      },
      activeChips() {
        const chips = [];
        if (!this.isScoped && this.selectedLocationId) {
          chips.push({
            id: `loc-${this.selectedLocationId}`,
            kind: 'location',
            value: this.selectedLocationId,
            label: this.selectedLocationName || this.selectedLocationId,
          });
        }
        if (this.selectedStationId) {
          const allLocs = this.catalogResource.value?.locations ?? [];
          let stName = this.selectedStationId;
          for (const loc of allLocs) {
            const found = (loc.stations ?? []).find(s => s.id === this.selectedStationId);
            if (found) {
              stName = found.name;
              break;
            }
          }
          chips.push({ id: `st-${this.selectedStationId}`, kind: 'station', value: this.selectedStationId, label: stName });
        }
        if (this.nutritionOnly) chips.push({ id: 'opt-nutrition', kind: 'nutritionOnly', value: '', label: 'With nutrition info' });
        if (this.customizableOnly) chips.push({ id: 'opt-custom', kind: 'customizableOnly', value: '', label: 'Customizable' });
        if (this.pricedOnly) chips.push({ id: 'opt-priced', kind: 'pricedOnly', value: '', label: 'With listed prices' });
        for (const key of this.excludedAllergens) {
          const label = isDietaryPreferenceKey(key)
            ? formatDietaryFilterLabel(key)
            : `Avoid ${formatAllergenName(key)}`;
          chips.push({ id: `ex-${key}`, kind: 'exclude', value: key, label });
        }
        return chips;
      },
      isScopedSearchActive() {
        return this.isScoped && Boolean(
          this.searchQuery ||
          this.nutritionOnly ||
          this.customizableOnly ||
          this.pricedOnly ||
          this.excludedAllergens.length > 0,
        );
      },
      feedRows() {
        const map = this.locationNameById;
        const linkContext = this.isScoped
          ? {
              locationId: this.locationDetailResource.value?.id ?? '',
              from: 'location',
              diningId: resolveScopedId(),
            }
          : {
              locationId: this.selectedLocationId,
              from: 'catalog',
            };
        return this.feedItems.map(item => formatRow(item, map, linkContext));
      },
      resultsStatusLine() {
        if (this.feedLoading && this.feedRows.length === 0) {
          return 'Loading food items…';
        }
        const count = this.feedRows.length;
        if (count === 0) return 'No matching food items.';
        const scopeLabel = this.selectedLocationName ? ` at ${this.selectedLocationName}` : '';
        if (this.feedHasMore) {
          return `Showing ${count} items${scopeLabel} · Meals with Nutrition Facts shown first`;
        }
        return count === 1
          ? `1 item${scopeLabel}`
          : `${count} items${scopeLabel}`;
      },
      scopedDirectRows() {
        const detail = this.locationDetailResource.value;
        if (!detail || !Array.isArray(detail.directItems)) return [];
        const map = this.locationNameById;
        const ctx = { locationId: detail.id, from: 'location', diningId: resolveScopedId() };
        return rankSearchItems(detail.directItems).map(item => formatRow(item, map, ctx));
      },
      scopedDiningStations() {
        const detail = this.locationDetailResource.value;
        if (!detail || !Array.isArray(detail.stations)) return [];
        const { diningStations } = splitLocationStations(detail.stations);
        const map = this.locationNameById;
        const ctx = { locationId: detail.id, from: 'location', diningId: resolveScopedId() };
        return diningStations.map((station, index) => ({
          id: station.id,
          name: station.name,
          description: station.description,
          itemCount: station.itemCount,
          defaultOpen: index < 2,
          items: rankSearchItems(station.items ?? []).map(item => formatRow(item, map, ctx)),
        }));
      },
      scopedAdditionalSections() {
        const detail = this.locationDetailResource.value;
        if (!detail || !Array.isArray(detail.stations)) return [];
        const { additionalSections } = splitLocationStations(detail.stations);
        const map = this.locationNameById;
        const ctx = { locationId: detail.id, from: 'location', diningId: resolveScopedId() };
        return additionalSections.map(section => ({
          id: section.id,
          name: section.name,
          itemCount: section.itemCount,
          items: rankSearchItems(section.items ?? []).map(item => formatRow(item, map, ctx)),
        }));
      },
    },
    actions: {
      onSearchInput(event) {
        this.searchInput = event.target.value;
        clearTimeout(searchTimer);
        searchTimer = setTimeout(() => {
          this.searchQuery = this.searchInput.trim();
        }, 200);
      },
      onFilterChange() {
        // Reactive effect handles abort + reset automatically.
      },
      selectLocation(locationId) {
        this.selectedLocationId = locationId;
        this.selectedStationId = '';
      },
      selectStation(stationId) {
        this.selectedStationId = stationId;
      },
      removeChip(kind, value) {
        if (kind === 'location') {
          this.selectedLocationId = '';
          this.selectedStationId = '';
        } else if (kind === 'station') {
          this.selectedStationId = '';
        } else if (kind === 'nutritionOnly') {
          this.nutritionOnly = false;
        } else if (kind === 'customizableOnly') {
          this.customizableOnly = false;
        } else if (kind === 'pricedOnly') {
          this.pricedOnly = false;
        } else if (kind === 'exclude') {
          this.excludedAllergens = this.excludedAllergens.filter(item => item !== value);
        }
      },
      clearAllFilters() {
        clearTimeout(searchTimer);
        this.searchInput = '';
        this.searchQuery = '';
        if (!this.isScoped) this.selectedLocationId = '';
        this.selectedStationId = '';
        this.nutritionOnly = false;
        this.customizableOnly = false;
        this.pricedOnly = false;
        this.excludedAllergens = [];
      },
      loadMore() {
        loadNextPage();
      },
      retryFeed() {
        this.feedError = '';
        loadNextPage();
      },
      retryCatalog() {
        catalogResource.retry();
        if (this.isScoped) locationDetailResource.retry();
      },
      rememberViewState() {
        saveSnapshot();
      },
    },
  };
};
