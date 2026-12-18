/**
 * Shared cached & in-flight-deduplicated client fetch for /api/subcategories-settings
 * so Header and CategoryCards do not fire duplicate requests on page load.
 */

export interface SubcategoriesSettingsResponse {
  hidden_ids?: string[];
  hidden_categories?: string[];
  auto_hide_empty?: boolean;
  visible_subcategories_by_category?: Record<string, string[]>;
}

const CLIENT_TTL_MS = 5 * 60 * 1000;
let cachedData: SubcategoriesSettingsResponse | null = null;
let cachedAt = 0;
let inflightPromise: Promise<SubcategoriesSettingsResponse | null> | null = null;

export function fetchSubcategoriesSettingsCached(): Promise<SubcategoriesSettingsResponse | null> {
  if (cachedData && Date.now() - cachedAt < CLIENT_TTL_MS) {
    return Promise.resolve(cachedData);
  }
  if (inflightPromise) {
    return inflightPromise;
  }

  inflightPromise = fetch("/api/subcategories-settings")
    .then((res) => (res.ok ? res.json() : null))
    .then((data) => {
      if (data) {
        cachedData = data;
        cachedAt = Date.now();
      }
      return data;
    })
    .catch(() => null)
    .finally(() => {
      inflightPromise = null;
    });

  return inflightPromise;
}
