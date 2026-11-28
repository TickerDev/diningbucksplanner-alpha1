import { diningAvailability, diningClient, diningInfoLink, diningResource, formatPrice, lowestListedPrice } from '../js/dining-data.js';

const nutrients = [
  ['calories', 'Calories', 'kcal'],
  ['protein', 'Protein', 'g'],
  ['carbs', 'Carbohydrates', 'g'],
  ['fat', 'Fat', 'g'],
  ['fiber', 'Fiber', 'g'],
  ['sodium', 'Sodium', 'mg'],
  ['sugar', 'Sugar', 'g'],
];

const firstFeaturedLocation = '23-at-sneed-sneed-hall';
const rotationInterval = 7000;

export default ({ resource, state, refs, onMount }) => {
  state.sortColumn = 'name';
  state.sortDirection = 'ascending';
  state.nutritionId = new URLSearchParams(location.search).get('nutrition') ?? '';
  state.nutritionLocation = null;
  state.nutritionRequested = Boolean(state.nutritionId) || location.hash === '#campus-menu-nutrition';
  state.featureIndex = 0;
  state.loadedFeatureId = null;
  state.featureDirection = '';
  state.rotationPaused = false;
  state.reducedMotion = false;
  onMount(() => {
    let nutritionObserver;
    if (!state.nutritionRequested && refs.nutritionSection) {
      nutritionObserver = new IntersectionObserver(entries => {
        if (!entries.some(entry => entry.isIntersecting)) return;
        state.nutritionRequested = true;
        nutritionObserver.disconnect();
      }, { rootMargin: '320px 0px' });
      nutritionObserver.observe(refs.nutritionSection);
    }

    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    const syncMotion = () => { state.reducedMotion = motion.matches; };
    syncMotion();
    motion.addEventListener('change', syncMotion);
    const timer = setInterval(() => {
      const carousel = refs.carousel;
      if (!carousel || document.hidden || state.rotationPaused || state.reducedMotion ||
          carousel.matches(':hover, :focus-within')) return;
      state.featureDirection = 'forward';
      state.featureIndex++;
    }, rotationInterval);
    return () => {
      nutritionObserver?.disconnect();
      clearInterval(timer);
      motion.removeEventListener('change', syncMotion);
    };
  });
  const dining = diningResource(resource);
  const nutrition = resource(
    () => state.nutritionRequested,
    (requested, { signal }) => requested ? diningClient().getNutrition({ signal }) : null,
    { initialValue: null, onError() {} },
  );

  return {
    state: { dining, nutrition },
    computed: {
      featuredLocations() {
        return (this.dining.value?.locations ?? [])
          .filter(location => location.images?.[0])
          .sort((a, b) => Number(b.id === firstFeaturedLocation) - Number(a.id === firstFeaturedLocation))
          .map(location => ({
            id: location.id, name: location.name, building: location.building, image: location.images[0],
            href: diningInfoLink(location.id),
          }));
      },
      activeFeatureIndex() {
        const count = this.featuredLocations.length;
        return count ? this.featureIndex % count : 0;
      },
      visibleFeature() {
        const locations = this.featuredLocations;
        return locations.length ? [locations[this.activeFeatureIndex]] : [];
      },
      nextFeatureImage() {
        const locations = this.featuredLocations;
        const index = this.activeFeatureIndex;
        const active = locations[index];
        if (locations.length < 2 || active.id !== this.loadedFeatureId ||
            this.rotationPaused || this.reducedMotion || navigator.connection?.saveData) return null;

        const next = locations[(index + 1) % locations.length];
        return next.image === active.image ? null : next.image;
      },
      rows() {
        const direction = this.sortDirection === 'ascending' ? 1 : -1;
        return (this.dining.value?.locations ?? []).map(location => {
          const cents = lowestListedPrice(location);
          return {
            id: location.id, name: location.name, building: location.building,
            status: diningAvailability(location), cents,
            price: cents === null ? 'Unavailable' : formatPrice(cents),
            href: diningInfoLink(location.id),
          };
        }).sort((a, b) => {
          if (this.sortColumn === 'price') {
            if (a.cents === null && b.cents !== null) return 1;
            if (a.cents !== null && b.cents === null) return -1;
            if (a.cents !== null && a.cents !== b.cents) return (a.cents - b.cents) * direction;
          }
          return (a.name.localeCompare(b.name) || (a.building ?? '').localeCompare(b.building ?? '')) *
            (this.sortColumn === 'name' ? direction : 1);
        });
      },
      nutritionOptions() {
        return (this.nutrition.value?.documents ?? []).flatMap(document => document.items.map(item => ({
          ...item, sourceUrl: document.url, key: `${document.url}#${item.id}`, label: `${item.name} — ${document.title}`,
        })));
      },
      nutritionGroups() {
        if (!this.dining.value && !this.dining.error) return [];
        const options = this.nutritionOptions;
        const assigned = new Set();
        const groups = (this.dining.value?.locations ?? []).flatMap(location => {
          const sources = new Set(location.nutritionSources?.map(source => source.url));
          const matches = new Set((location.menus ?? []).flatMap(menu =>
            menu.items.flatMap(item => (item.nutritionMatches ?? []).map(match => `${match.url}#${match.itemId}`))));
          const items = options.filter(item => sources.has(item.sourceUrl) || matches.has(item.key));
          if (!items.length) return [];
          items.forEach(item => assigned.add(item.key));
          return [{ id: location.id, label: location.building ? `${location.name} — ${location.building}` : location.name, items }];
        });
        const other = options.filter(item => !assigned.has(item.key));
        if (other.length) groups.push({ id: '__other', label: 'Other published nutrition', items: other });
        return groups;
      },
      activeNutritionLocation() {
        if (this.nutritionLocation !== null) return this.nutritionLocation;
        return this.nutritionGroups.find(group => group.items.some(item => item.key === this.nutritionId))?.id ?? '';
      },
      locationNutritionOptions() {
        return this.nutritionGroups.find(group => group.id === this.activeNutritionLocation)?.items ?? [];
      },
      nutritionItem() {
        return this.locationNutritionOptions.find(item => item.key === this.nutritionId) ?? null;
      },
      nutrientRows() {
        const item = this.nutritionItem;
        if (!item) return [];
        return nutrients.map(([key, label, unit]) => ({
          key, label, amount: item.nutrition[key] == null ? 'Unavailable' : `${item.nutrition[key]} ${unit}`,
        }));
      },
    },
    actions: {
      moveFeature(offset) {
        const count = this.featuredLocations.length;
        if (count <= 1) return;
        this.featureDirection = offset < 0 ? 'backward' : 'forward';
        this.featureIndex = (this.activeFeatureIndex + offset + count) % count;
      },
      goToFeature(index) {
        if (index === this.activeFeatureIndex) return;
        this.featureDirection = index < this.activeFeatureIndex ? 'backward' : 'forward';
        this.featureIndex = index;
      },
      toggleRotation() {
        this.rotationPaused = !this.rotationPaused;
      },
      markFeatureLoaded(id) {
        this.loadedFeatureId = id;
      },
      hideFeatureImage(event) {
        event.target.hidden = true;
      },
      chooseNutritionLocation(event) {
        this.nutritionLocation = event.target.value;
        this.nutritionId = '';
      },
      sort(column) {
        this.sortDirection = this.sortColumn === column && this.sortDirection === 'ascending' ? 'descending' : 'ascending';
        this.sortColumn = column;
      },
      retryDining() {
        dining.retry();
      },
      retryNutrition() {
        nutrition.retry();
      },
    },
  };
};
