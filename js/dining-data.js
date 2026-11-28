import { createDiningApi } from './dining-api.js';

// Public HTTPS base URL for the separately deployed dining API.
const diningApiBaseUrl = 'https://ttudiningapiunofficial.dorelboim.com';

export function diningClient() {
  return createDiningApi({ baseUrl: diningApiBaseUrl });
}

export function diningResource(resource, load = (api, signal) => api.getDining({ signal })) {
  return resource(() => true, async (_, { signal }) => {
    // Prepare the local view during prerendering, then request fresh data on activation.
    if (document.prerendering) {
      await new Promise((resolve) => {
        function resume() {
          document.removeEventListener('prerenderingchange', resume);
          signal.removeEventListener('abort', resume);
          resolve();
        }
        document.addEventListener('prerenderingchange', resume, { once: true });
        signal.addEventListener('abort', resume, { once: true });
      });
    }
    signal.throwIfAborted();
    return load(diningClient(), signal);
  }, {
    initialValue: null,
    onError() {},
  });
}

export const nutrientFields = [
  ['calories', 'Calories', 'kcal'],
  ['protein', 'Protein', 'g'],
  ['carbs', 'Carbohydrates', 'g'],
  ['fat', 'Fat', 'g'],
  ['fiber', 'Fiber', 'g'],
  ['sodium', 'Sodium', 'mg'],
  ['sugar', 'Sugar', 'g'],
];

const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
export const formatPrice = cents => dollars.format(cents / 100);

export function pricedItems(location) {
  return (location.menus ?? []).flatMap(menu => menu.items).filter(item =>
    Number.isSafeInteger(item.priceCents) && item.priceCents >= 0 && !item.priceUnit);
}

export function availabilityLabel(location) {
  const availability = location.availability;
  if (availability?.open === true) return 'Scheduled open';
  if (availability?.open !== false) return 'Hours unconfirmed';

  if (availability.basis === 'holiday') {
    const exception = location.exceptions?.find(record => record.date === availability.date);
    if (exception?.hours?.length === 0) return 'Closed for the holiday';
    return 'Scheduled closed (holiday hours)';
  }
  return 'Scheduled closed';
}

export function diningInfoLink(id) {
  return `dining-info.html?location=${encodeURIComponent(id)}`;
}
