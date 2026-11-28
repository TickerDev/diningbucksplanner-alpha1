import {
  catalogErrorMessage,
  diningAvailability,
  diningClient,
  diningResource,
  isCatalogUnauthorizedError,
  locationMenuLink,
  mergeLocationStations,
} from '../js/dining-data.js';

function cleanCampusWideTitle(name) {
  return String(name ?? '').replace(/^Campus Wide\s*-\s*/i, '').trim() || name;
}

function summarizeDescription(text, maxLen = 135) {
  const clean = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen).replace(/\s+\S*$/, '')}…`;
}

export default ({ state, resource }) => {
  state.locationQuery = '';

  const dining = diningResource(resource);
  const catalogResource = resource(
    () => true,
    (_, { signal }) => diningClient().getCatalog({ signal }),
    { initialValue: null, onError() {} },
  );

  return {
    state: {
      dining,
      catalogResource,
    },
    computed: {
      isInitialLoading() {
        return this.catalogResource.initialPending && !this.catalogResource.value;
      },
      isUnauthorized() {
        return isCatalogUnauthorizedError(this.catalogResource.error);
      },
      isGeneralError() {
        return Boolean(this.catalogResource.error) && !this.isUnauthorized;
      },
      primaryErrorMessage() {
        return catalogErrorMessage(this.catalogResource.error, 'Campus menus could not be loaded right now.');
      },
      catalogAvailable() {
        return !this.isUnauthorized && !this.isGeneralError && Boolean(this.catalogResource.value);
      },
      diningById() {
        const map = new Map();
        for (const loc of this.dining.value?.locations ?? []) {
          map.set(loc.id, loc);
        }
        return map;
      },
      physicalLocations() {
        const diningMap = this.diningById;
        return (this.catalogResource.value?.locations ?? [])
          .filter(loc => loc.scope !== 'campus-wide')
          .map(loc => {
            const matchedDining = (loc.diningLocationIds ?? [])
              .map(id => diningMap.get(id))
              .find(Boolean) ?? null;
            const { primaryStations } = mergeLocationStations(loc.stations);
            const count = primaryStations.length;
            const stationSummary = count > 0
              ? (count === 1 ? '1 dining station' : `${count} dining stations`)
              : 'View full menu';
            const rawDesc = loc.description || matchedDining?.description || '';
            return {
              id: loc.id,
              name: loc.name,
              building: loc.building || matchedDining?.building || '',
              descriptionPreview: summarizeDescription(rawDesc),
              image: matchedDining?.images?.[0] ?? null,
              status: matchedDining ? diningAvailability(matchedDining) : null,
              stationSummary,
              href: locationMenuLink(loc.id),
              searchBlob: `${loc.name} ${loc.building ?? ''} ${matchedDining?.building ?? ''} ${rawDesc}`.toLowerCase(),
            };
          });
      },
      campusWideLocations() {
        return (this.catalogResource.value?.locations ?? [])
          .filter(loc => loc.scope === 'campus-wide')
          .map(loc => {
            const displayName = cleanCampusWideTitle(loc.name);
            const desc = summarizeDescription(loc.description, 100);
            return {
              id: loc.id,
              displayName,
              descriptionPreview: desc,
              href: locationMenuLink(loc.id),
              searchBlob: `${loc.name} ${displayName} ${loc.description ?? ''}`.toLowerCase(),
            };
          });
      },
      filteredPhysicalLocations() {
        const q = this.locationQuery.trim().toLowerCase();
        if (!q) return this.physicalLocations;
        return this.physicalLocations.filter(loc => loc.searchBlob.includes(q));
      },
      filteredCampusWide() {
        const q = this.locationQuery.trim().toLowerCase();
        if (!q) return this.campusWideLocations;
        return this.campusWideLocations.filter(loc => loc.searchBlob.includes(q));
      },
      noSearchMatches() {
        return Boolean(this.locationQuery.trim()) &&
          this.filteredPhysicalLocations.length === 0 &&
          this.filteredCampusWide.length === 0;
      },
    },
    actions: {
      clearSearch() {
        this.locationQuery = '';
      },
      hideFailedImage(event) {
        event.target.hidden = true;
      },
      retry() {
        catalogResource.retry();
      },
    },
  };
};
