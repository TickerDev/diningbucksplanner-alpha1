/**
 * HTTP or response-format error from the TTU Dining API.
 * Network and cancellation errors from fetch retain their original types.
 */
export class DiningApiError extends Error {
  constructor(message, { status, url, apiMessage = null, cause } = {}) {
    super(message, { cause });
    this.name = 'DiningApiError';
    this.status = status;
    this.url = url;
    this.apiMessage = apiMessage;
  }
}

function encodePathSegment(value, label) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new TypeError(`Provide a non-empty ${label} returned by the dining API.`);
  }
  return encodeURIComponent(value.trim());
}

/**
 * Create a browser client for a deployed or local TTU Dining API.
 * Pass the API origin or an absolute deployment base URL before /api/dining.
 */
export function createDiningApi({ baseUrl, fetcher = globalThis.fetch.bind(globalThis) } = {}) {
  const base = new URL(baseUrl);
  if (!['https:', 'http:'].includes(base.protocol) || base.username || base.password || base.search || base.hash) {
    throw new TypeError('Use an HTTP(S) dining API base URL without credentials, a query, or a fragment.');
  }
  base.pathname = base.pathname.replace(/\/+$/, '') + '/';

  async function request(path, { method = 'GET', body, signal } = {}, validate) {
    const url = new URL(path, base).href;
    const headers = { Accept: 'application/json' };
    const init = {
      method,
      headers,
      credentials: 'omit',
      signal,
    };
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }

    const response = await fetcher(url, init);
    const details = { status: response.status, url };

    if (!response.ok) {
      let apiMessage = null;
      try {
        const errorBody = await response.json();
        if (typeof errorBody?.error === 'string' && errorBody.error.trim()) {
          apiMessage = errorBody.error.trim();
        }
      } catch {
        // Ignore non-JSON error payloads.
      }
      const message = apiMessage
        ? `Dining API request failed (HTTP ${response.status}): ${apiMessage}`
        : `Dining API request failed (HTTP ${response.status}).`;
      throw new DiningApiError(message, { ...details, apiMessage });
    }

    let data;
    try {
      data = await response.json();
    } catch (error) {
      if (signal?.aborted || error.name === 'AbortError') throw error;
      throw new DiningApiError('Dining API returned invalid JSON.', { ...details, cause: error });
    }
    if (!validate(data)) throw new DiningApiError('Dining API returned an unexpected response.', details);
    return data;
  }

  return {
    getHealth: options => request('health', options, data => data?.status === 'ok'),
    getDining: options => request('api/dining', options, data => Array.isArray(data?.locations)),
    getLocation(id, options) {
      if (typeof id !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)) {
        throw new TypeError('Use a location ID returned by the dining API.');
      }
      return request(`api/dining/${id}`, options, data => data?.id === id);
    },
    getCoverage: options => request('api/dining/coverage', options, data => Array.isArray(data?.locations)),
    getNutrition: options => request('api/dining/nutrition', options, data => Array.isArray(data?.documents)),
    getFreshPlateNutrition: options => request('api/dining/nutrition/fresh-plate', options, data => Array.isArray(data?.items)),

    // Structured food catalog and calculation endpoints (authorization-gated).
    getCatalog: options =>
      request('api/catalog', options, data => Array.isArray(data?.locations) && data?.summary && typeof data.summary === 'object'),

    getCatalogLocation(locationId, options) {
      const encoded = encodePathSegment(locationId, 'catalog location ID');
      return request(
        `api/catalog/locations/${encoded}`,
        options,
        data => typeof data?.id === 'string' && Array.isArray(data?.stations) && Array.isArray(data?.directItems),
      );
    },

    getCatalogItems(params = {}, options = {}) {
      const search = new URLSearchParams();
      if (typeof params.location === 'string' && params.location.trim()) {
        search.set('location', params.location.trim());
      }
      if (typeof params.station === 'string' && params.station.trim()) {
        search.set('station', params.station.trim());
      }
      if (params.source === 'nutritionix' || params.source === 'ttu-menu') {
        search.set('source', params.source);
      }
      if (typeof params.customizable === 'boolean') {
        search.set('customizable', String(params.customizable));
      }
      if (typeof params.priced === 'boolean') {
        search.set('priced', String(params.priced));
      }
      if (typeof params.q === 'string' && params.q.trim()) {
        search.set('q', params.q.trim());
      }
      const excluded = Array.isArray(params.excludeAllergens)
        ? params.excludeAllergens.map(v => String(v).trim()).filter(Boolean)
        : (typeof params.excludeAllergens === 'string' && params.excludeAllergens.trim()
            ? params.excludeAllergens.split(',').map(v => v.trim()).filter(Boolean)
            : []);
      if (excluded.length) {
        search.set('excludeAllergens', excluded.join(','));
      }
      if (Number.isInteger(params.limit) && params.limit >= 1 && params.limit <= 200) {
        search.set('limit', String(params.limit));
      }
      if (Number.isInteger(params.offset) && params.offset >= 0) {
        search.set('offset', String(params.offset));
      }
      const query = search.toString();
      const path = query ? `api/catalog/items?${query}` : 'api/catalog/items';
      return request(
        path,
        options,
        data => Array.isArray(data?.items) && Number.isInteger(data?.total) && Number.isInteger(data?.limit),
      );
    },

    getCatalogItem(itemId, options) {
      const encoded = encodePathSegment(itemId, 'catalog item ID');
      return request(
        `api/catalog/items/${encoded}`,
        options,
        data => typeof data?.id === 'string' && typeof data?.name === 'string' && Array.isArray(data?.groups),
      );
    },

    calculateMeal(items, options = {}) {
      if (!Array.isArray(items) || items.length < 1 || items.length > 30) {
        throw new TypeError('Provide between 1 and 30 meal configurations to calculate.');
      }
      return request(
        'api/catalog/calculate',
        { ...options, method: 'POST', body: { items } },
        data => Array.isArray(data?.items) && data?.totals && typeof data.totals === 'object',
      );
    },

    getCatalogCoverage: options =>
      request(
        'api/catalog/coverage',
        options,
        data => data?.summary && typeof data.summary === 'object' && Array.isArray(data?.locations),
      ),
  };
}
