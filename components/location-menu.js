import {
  catalogErrorMessage,
  diningAvailability,
  diningClient,
  diningInfoLink,
  diningResource,
  foodItemLink,
  formatCatalogPrice,
  isCatalogNotFoundError,
  isCatalogUnauthorizedError,
  mergeLocationStations,
  parseScrapedAllergensAndDietary,
  partitionMealsAndAddons,
  rankSearchItems,
} from '../js/dining-data.js';

const MENU_STATE_KEY = 'dining-location-menu-view-v1';
const MENU_STATE_TTL_MS = 15 * 60 * 1000;
const SEARCH_PAGE_SIZE = 30;

function cleanLocationTitle(name) {
  return String(name ?? '').replace(/^Campus Wide\s*-\s*/i, '').trim() || name;
}

function conciseNutritionMeta(item) {
  const parts = [];
  const ns = item.nutritionSummary;
  if (ns && Object.values(ns).some(v => Number.isFinite(v))) {
    if (Number.isFinite(ns.calories)) parts.push(`${Math.round(ns.calories)} cal`);
    if (Number.isFinite(ns.protein)) parts.push(`${Math.round(ns.protein)}g protein`);
    if (Number.isFinite(ns.carbs)) parts.push(`${Math.round(ns.carbs)}g carbs`);
    if (Number.isFinite(ns.fat)) parts.push(`${Math.round(ns.fat)}g fat`);
  }
  const parsed = parseScrapedAllergensAndDietary(item.allergensText ?? '', item.dietary ?? null);
  for (const label of parsed.dietaryLabels) {
    parts.push(label);
  }
  return parts.join(' · ');
}

function toMenuRow(item, locationId, stationId) {
  const priceText = formatCatalogPrice(item);
  return {
    id: item.id,
    name: item.name,
    isCustomizable: Boolean(item.isCustomizable),
    hasPrice: priceText !== 'Price not listed',
    priceText,
    metaLine: conciseNutritionMeta(item),
    href: foodItemLink(item.id, {
      locationId,
      stationId,
      from: 'menu',
    }),
  };
}

function saveMenuState(payload) {
  try {
    sessionStorage.setItem(MENU_STATE_KEY, JSON.stringify({ ...payload, savedAt: Date.now() }));
  } catch {
    // Ignore storage errors.
  }
}

function readSavedScroll(expectedLocationId, expectedStationId, expectedQuery) {
  try {
    const raw = sessionStorage.getItem(MENU_STATE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || Date.now() - parsed.savedAt > MENU_STATE_TTL_MS) return null;
    if (parsed.locationId !== expectedLocationId) return null;
    if ((parsed.stationId ?? '') !== (expectedStationId ?? '')) return null;
    if ((parsed.query ?? '') !== (expectedQuery ?? '')) return null;
    return Number.isFinite(parsed.scrollY) ? parsed.scrollY : null;
  } catch {
    return null;
  }
}

export default ({ state, resource, effect, onMount, onCleanup, refs }) => {
  const urlParams = new URLSearchParams(location.search);
  const requestedLocationId = urlParams.get('location') ?? '';
  const initialStationId = urlParams.get('station') ?? '';
  const initialQuery = urlParams.get('q') ?? '';

  state.selectedStationId = initialStationId;
  state.searchInput = initialQuery;
  state.searchQuery = initialQuery.trim();
  state.stationNavOpen = typeof matchMedia === 'function' ? matchMedia('(min-width: 860px)').matches : true;

  // Internal progressive search state (server-paginated, never loads all records at once)
  state.searchItems = [];
  state.searchLoading = false;
  state.searchHasMore = true;
  state.searchError = '';

  let searchTimer = null;
  let searchController = null;
  let searchSeq = 0;
  let seenIds = new Set();
  let searchPhase = 'nutritionix';
  let nixOffset = 0;
  let nixTotal = null;
  let ttuOffset = 0;
  let ttuTotal = null;
  let activeSearchKey = '';
  let sentinelObserver = null;
  let scrollRestored = false;

  const dining = diningResource(resource);
  const locationResource = resource(
    () => requestedLocationId || null,
    (id, { signal }) => (id ? diningClient().getCatalogLocation(id, { signal }) : null),
    { initialValue: null, onError() {} },
  );

  function syncUrl() {
    try {
      const next = new URL(location.href);
      if (state.selectedStationId) next.searchParams.set('station', state.selectedStationId);
      else next.searchParams.delete('station');
      if (state.searchQuery) next.searchParams.set('q', state.searchQuery);
      else next.searchParams.delete('q');
      if (next.href !== location.href) {
        history.replaceState(null, '', next.href);
      }
    } catch {
      // Ignore history API errors.
    }
  }

  function snapshotState() {
    const detail = locationResource.value;
    saveMenuState({
      menuUrl: location.href,
      locationId: detail?.id || requestedLocationId,
      locationName: detail ? cleanLocationTitle(detail.name) : '',
      stationId: state.selectedStationId,
      query: state.searchQuery,
      scrollY: typeof window !== 'undefined' ? window.scrollY : 0,
    });
  }

  function abortSearch() {
    if (searchController) {
      searchController.abort();
      searchController = null;
    }
  }

  function loadNextSearchPage() {
    const detail = locationResource.value;
    if (!detail || !state.searchQuery || state.searchLoading || !state.searchHasMore) return;

    const seq = ++searchSeq;
    abortSearch();
    const controller = new AbortController();
    searchController = controller;
    state.searchLoading = true;
    state.searchError = '';

    const baseParams = {
      location: detail.id,
      q: state.searchQuery,
      limit: SEARCH_PAGE_SIZE,
    };

    const run = async () => {
      const api = diningClient();
      if (searchPhase === 'nutritionix') {
        const res = await api.getCatalogItems(
          { ...baseParams, source: 'nutritionix', offset: nixOffset },
          { signal: controller.signal },
        );
        if (seq !== searchSeq) return;
        nixTotal = res.total;
        nixOffset += res.items.length;

        const fresh = [];
        for (const item of rankSearchItems(res.items, state.searchQuery)) {
          if (!seenIds.has(item.id)) {
            seenIds.add(item.id);
            fresh.push(item);
          }
        }
        if (fresh.length) state.searchItems = [...state.searchItems, ...fresh];

        const nixDone = res.items.length < SEARCH_PAGE_SIZE || nixOffset >= nixTotal;
        if (nixDone) {
          searchPhase = 'ttu-menu';
          if (fresh.length === 0) {
            const res2 = await api.getCatalogItems(
              { ...baseParams, source: 'ttu-menu', offset: ttuOffset },
              { signal: controller.signal },
            );
            if (seq !== searchSeq) return;
            ttuTotal = res2.total;
            ttuOffset += res2.items.length;
            const fresh2 = [];
            for (const item of rankSearchItems(res2.items, state.searchQuery)) {
              if (!seenIds.has(item.id)) {
                seenIds.add(item.id);
                fresh2.push(item);
              }
            }
            if (fresh2.length) state.searchItems = [...state.searchItems, ...fresh2];
            state.searchHasMore = res2.items.length === SEARCH_PAGE_SIZE && ttuOffset < ttuTotal;
            state.searchLoading = false;
            return;
          }
        }

        state.searchHasMore = true;
        state.searchLoading = false;
        return;
      }

      const res2 = await api.getCatalogItems(
        { ...baseParams, source: 'ttu-menu', offset: ttuOffset },
        { signal: controller.signal },
      );
      if (seq !== searchSeq) return;
      ttuTotal = res2.total;
      ttuOffset += res2.items.length;

      const fresh2 = [];
      for (const item of rankSearchItems(res2.items, state.searchQuery)) {
        if (!seenIds.has(item.id)) {
          seenIds.add(item.id);
          fresh2.push(item);
        }
      }
      if (fresh2.length) state.searchItems = [...state.searchItems, ...fresh2];
      state.searchHasMore = res2.items.length === SEARCH_PAGE_SIZE && ttuOffset < ttuTotal;
      state.searchLoading = false;
    };

    run().catch(error => {
      if (error?.name === 'AbortError' || seq !== searchSeq) return;
      state.searchLoading = false;
      state.searchError = catalogErrorMessage(error, 'Could not search this menu.');
    });
  }

  // Update page title and restore scroll position once location loads
  effect(() => {
    const detail = locationResource.value;
    if (!detail) return;
    document.title = `${cleanLocationTitle(detail.name)} Menu | Your Dining Bucks Planner`;

    if (!scrollRestored) {
      scrollRestored = true;
      const savedY = readSavedScroll(detail.id, state.selectedStationId, state.searchQuery)
        ?? readSavedScroll(requestedLocationId, state.selectedStationId, state.searchQuery);
      if (savedY !== null && savedY > 0) {
        Plain.nextTick().then(() => {
          window.scrollTo(0, savedY);
        });
      }
    }
  });

  // React to station or in-location search query changes
  effect(() => {
    const detail = locationResource.value;
    const st = state.selectedStationId;
    const q = state.searchQuery;
    if (!detail) return;
    syncUrl();

    if (!q) {
      abortSearch();
      activeSearchKey = '';
      state.searchItems = [];
      state.searchLoading = false;
      state.searchHasMore = false;
      state.searchError = '';
      return;
    }

    const nextKey = `${detail.id}::${st}::${q}`;
    if (nextKey === activeSearchKey) return;
    activeSearchKey = nextKey;

    abortSearch();
    searchSeq++;
    seenIds = new Set();
    searchPhase = 'nutritionix';
    nixOffset = 0;
    nixTotal = null;
    ttuOffset = 0;
    ttuTotal = null;
    state.searchItems = [];
    state.searchHasMore = true;
    state.searchLoading = false;
    state.searchError = '';

    loadNextSearchPage();
  });

  // Observe search sentinel for progressive loading
  effect(() => {
    const sentinel = refs.searchSentinel;
    if (sentinelObserver) {
      sentinelObserver.disconnect();
      sentinelObserver = null;
    }
    if (!sentinel || typeof IntersectionObserver === 'undefined') return;
    sentinelObserver = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        loadNextSearchPage();
      }
    }, { rootMargin: '240px 0px' });
    sentinelObserver.observe(sentinel);
  });

  onMount(() => {
    const onPageHide = () => snapshotState();
    window.addEventListener('pagehide', onPageHide);
    return () => window.removeEventListener('pagehide', onPageHide);
  });

  onCleanup(() => {
    clearTimeout(searchTimer);
    abortSearch();
    if (sentinelObserver) {
      sentinelObserver.disconnect();
      sentinelObserver = null;
    }
  });

  return {
    state: {
      requestedLocationId,
      dining,
      locationResource,
    },
    computed: {
      isInitialLoading() {
        return Boolean(this.requestedLocationId) && this.locationResource.initialPending && !this.locationResource.value;
      },
      isUnauthorized() {
        return isCatalogUnauthorizedError(this.locationResource.error);
      },
      isNotFound() {
        return isCatalogNotFoundError(this.locationResource.error);
      },
      isGeneralError() {
        return Boolean(this.locationResource.error) && !this.isUnauthorized && !this.isNotFound;
      },
      primaryErrorMessage() {
        return catalogErrorMessage(this.locationResource.error, 'This location menu could not be loaded.');
      },
      locationDetail() {
        return this.locationResource.value ?? null;
      },
      displayTitle() {
        return this.locationDetail ? cleanLocationTitle(this.locationDetail.name) : '';
      },
      matchedDiningVenue() {
        const detail = this.locationDetail;
        if (!detail) return null;
        const locations = this.dining.value?.locations ?? [];
        for (const id of detail.diningLocationIds ?? []) {
          const found = locations.find(l => l.id === id);
          if (found) return found;
        }
        return null;
      },
      venuePhoto() {
        return this.matchedDiningVenue?.images?.[0] ?? null;
      },
      venueBuilding() {
        return this.locationDetail?.building || this.matchedDiningVenue?.building || '';
      },
      venueStatus() {
        return this.matchedDiningVenue ? diningAvailability(this.matchedDiningVenue) : null;
      },
      venueHoursHref() {
        return this.matchedDiningVenue?.id ? diningInfoLink(this.matchedDiningVenue.id) : '';
      },
      venueDescription() {
        const text = (this.locationDetail?.description || this.matchedDiningVenue?.description || '').trim();
        if (!text) return '';
        if (text.length <= 240) return text;
        return `${text.slice(0, 240).replace(/\s+\S*$/, '')}…`;
      },
      mergedStations() {
        const detail = this.locationDetail;
        if (!detail) return { primaryStations: [], moreCategories: [] };
        return mergeLocationStations(detail.stations);
      },
      primaryStations() {
        return this.mergedStations.primaryStations;
      },
      moreCategories() {
        return this.mergedStations.moreCategories;
      },
      hasStationNav() {
        return this.primaryStations.length + this.moreCategories.length > 1;
      },
      moreCategorySelected() {
        return this.moreCategories.some(cat => cat.id === this.selectedStationId);
      },
      activeStationName() {
        if (!this.selectedStationId) return 'All Stations';
        const all = [...this.primaryStations, ...this.moreCategories];
        return all.find(s => s.id === this.selectedStationId)?.name ?? 'All Stations';
      },
      isSearchActive() {
        return Boolean(this.searchQuery);
      },
      searchStatusLine() {
        if (this.searchLoading && this.searchItems.length === 0) return `Searching ${this.displayTitle}…`;
        const total = this.searchItems.length;
        if (total === 0) return `No items matching "${this.searchQuery}".`;
        return total === 1
          ? `1 item matching "${this.searchQuery}"`
          : `${total} items matching "${this.searchQuery}"`;
      },
      searchPartition() {
        const locId = this.locationDetail?.id ?? this.requestedLocationId;
        const { meals, addons } = partitionMealsAndAddons(this.searchItems, this.searchQuery);
        return {
          meals: meals.map(item => toMenuRow(item, locId, this.selectedStationId)),
          addons: addons.map(item => toMenuRow(item, locId, this.selectedStationId)),
        };
      },
      searchMeals() {
        return this.searchPartition.meals;
      },
      searchAddons() {
        return this.searchPartition.addons;
      },
      visibleMenuSections() {
        const detail = this.locationDetail;
        if (!detail) return [];
        const locId = detail.id;
        const allStations = [...this.primaryStations, ...this.moreCategories];

        const formatSection = (id, name, description, rawItems) => {
          const { meals, addons } = partitionMealsAndAddons(rawItems);
          return {
            id,
            name,
            description,
            meals: meals.map(item => toMenuRow(item, locId, id)),
            addons: addons.map(item => toMenuRow(item, locId, id)),
          };
        };

        if (this.selectedStationId) {
          const chosen = allStations.find(s => s.id === this.selectedStationId);
          if (!chosen) return [];
          return [formatSection(chosen.id, chosen.name, chosen.description, chosen.items)];
        }

        const sections = [];
        if (Array.isArray(detail.directItems) && detail.directItems.length) {
          sections.push(formatSection('featured', 'Featured Offerings', null, detail.directItems));
        }
        for (const st of this.primaryStations) {
          if (st.items.length) {
            sections.push(formatSection(st.id, st.name, st.description, st.items));
          }
        }
        // When viewing All Stations, also preserve non-duplicate categories cleanly below primary stations.
        for (const cat of this.moreCategories) {
          if (cat.items.length) {
            sections.push(formatSection(cat.id, cat.name, cat.description, cat.items));
          }
        }
        return sections;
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
      clearSearch() {
        clearTimeout(searchTimer);
        this.searchInput = '';
        this.searchQuery = '';
      },
      selectStation(stationId) {
        this.selectedStationId = stationId;
        this.clearSearch();
      },
      loadMoreSearch() {
        loadNextSearchPage();
      },
      retrySearch() {
        this.searchError = '';
        loadNextSearchPage();
      },
      hideFailedImage(event) {
        event.target.hidden = true;
      },
      retry() {
        locationResource.retry();
      },
      rememberMenuState() {
        snapshotState();
      },
    },
  };
};
