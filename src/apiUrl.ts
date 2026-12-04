import { APP_BASE_PATH } from '../basePath';

/** Prefix an API path with the public base so requests stay on this app. */
export function apiUrl(path: string): string {
  const suffix = path.startsWith('/') ? path : `/${path}`;
  return `${APP_BASE_PATH}${suffix}`;
}
