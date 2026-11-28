import { diningAvailability, diningInfoLink, diningResource, locationMenuLink, nutrientFields } from '../js/dining-data.js?v=menu-nutrition-1';

const weekdayFormat = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' });

function formatTime12Hour(time) {
  if (typeof time !== 'string') return '';
  const trimmed = time.trim();
  const match = trimmed.match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return trimmed;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (!Number.isInteger(hours) || !Number.isInteger(minutes) || hours < 0 || hours > 24 || minutes < 0 || minutes > 59) {
    return trimmed;
  }
  if (hours === 24 && minutes !== 0) return trimmed;
  const normalizedHour = hours === 24 ? 0 : hours;
  const period = normalizedHour >= 12 ? 'PM' : 'AM';
  const hour12 = normalizedHour % 12 || 12;
  return `${hour12}:${String(minutes).padStart(2, '0')} ${period}`;
}

function hoursLabel(intervals) {
  if (!intervals) return 'Unavailable';
  if (!intervals.length) return 'Closed';
  return intervals.map(({ type, open, close }) =>
    `${type === 'regular' ? '' : `${type}: `}${formatTime12Hour(open)}–${formatTime12Hour(close)}`).join(' · ');
}

export default ({ resource }) => {
  const locationId = new URLSearchParams(location.search).get('location');
  const dining = diningResource(resource);

  return {
    props: { view: { type: 'string', default: 'directory' } },
    state: { dining, descriptionExpanded: false, search: '', buildingFilter: '', openOnly: false },
    computed: {
      locations() {
        return (this.dining.value?.locations ?? []).map(location => {
          const { id, name, building } = location;
          return {
            id, name, building, href: diningInfoLink(id),
            image: location.images?.[0],
            status: diningAvailability(location),
          };
        });
      },
      buildings() {
        return [...new Set(this.locations.map(row => row.building).filter(Boolean))]
          .sort((a, b) => a.localeCompare(b));
      },
      filteredLocations() {
        const search = this.search.trim().toLocaleLowerCase();
        return this.locations.filter(row =>
          (!this.buildingFilter || row.building === this.buildingFilter) &&
          (!this.openOnly || row.status.state === 'open') &&
          `${row.name} ${row.building ?? ''}`.toLocaleLowerCase().includes(search));
      },
      selected() {
        const location = this.dining.value?.locations.find(item => item.id === locationId);
        if (!location) return null;

        const description = location.description?.trim() ?? '';
        const previewLimit = 180;
        const preview = description.length > previewLimit
          ? description.slice(0, previewLimit).replace(/\s+\S*$/, '')
          : description;
        const maps = new URL('https://www.google.com/maps/search/');
        maps.searchParams.set('api', '1');
        const mapQuery = [location.name, location.building, 'Texas Tech University, Lubbock, TX']
          .filter(Boolean).join(', ');
        maps.searchParams.set('query', mapQuery);
        const mapEmbed = new URL('https://www.google.com/maps');
        mapEmbed.searchParams.set('q', mapQuery);
        mapEmbed.searchParams.set('output', 'embed');

        const scheduleDate = location.availability?.date;
        const exceptions = location.exceptions ?? [];
        const today = exceptions.find(record => record.date === scheduleDate);

        return {
          ...location,
          today: today ? { ...today, label: hoursLabel(today.hours) } : null,
          description,
          descriptionPreview: preview,
          hasMoreDescription: preview.length < description.length,
          mapsUrl: maps.href,
          mapEmbedUrl: mapEmbed.href,
          menuHref: locationMenuLink(location.id),
          status: diningAvailability(location),
          image: location.images?.[0],
          menus: location.menus?.map(menu => ({
            ...menu,
            items: menu.items.map(item => ({
              ...item,
              nutritionSummary: nutrientFields.flatMap(([field, label, unit]) => {
                const value = item.menuNutrition?.[field];
                return Number.isFinite(value) ? [`${label} ${value} ${unit}`] : [];
              }).join(' · '),
              links: item.nutritionMatches?.map((match, index) => ({
                key: `${match.url}#${match.itemId}`,
                label: match.rotation ?? (item.nutritionMatches.length === 1 ? 'Nutrition' : `Nutrition record ${index + 1}`),
                href: `index.html?nutrition=${encodeURIComponent(`${match.url}#${match.itemId}`)}#campus-menu-nutrition`,
              })) ?? [],
            })),
          })),
          weeklyHours: Object.entries(location.hours ?? {}).map(([day, intervals]) => ({
            day: day[0].toUpperCase() + day.slice(1),
            label: hoursLabel(intervals),
          })),
          upcomingHours: (location.exceptions ?? []).filter(record => record.date >= location.availability?.date)
            .sort((a, b) => a.date.localeCompare(b.date))
            .map(record => ({
              ...record,
              // Separate the schedule reason from the published hours heading.
              title: record.title?.replace(/([a-z\d])\s*(Dining Hours)\s*$/i, '$1 | $2'),
              isToday: record.date === location.availability?.date,
              label: hoursLabel(record.hours),
              formattedDate: weekdayFormat.format(new Date(`${record.date}T00:00:00Z`)),
            })),
        };
      },
    },
    actions: {
      clearFilters() {
        this.search = '';
        this.buildingFilter = '';
        this.openOnly = false;
      },
      hideFailedImage(event) {
        event.target.hidden = true;
      },
      toggleDescription() {
        this.descriptionExpanded = !this.descriptionExpanded;
      },
      retry() {
        dining.retry();
      },
    },
  };
};
