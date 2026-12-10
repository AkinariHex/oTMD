// Last loaded dashboard data, kept for the session so coming back shows it at once while it refreshes.
// ponytail: in-memory only, gone on restart; persist to disk if a cold start should skip the skeletons too.
const cache = new Map<string, unknown>();

export const cached = <T>(key: string): T | undefined => cache.get(key) as T | undefined;

export const remember = <T>(key: string, value: T) => {
  cache.set(key, value);
};

// Called whenever the login screen opens, so another account never sees the previous one's data.
export const clearSessionCache = () => cache.clear();
