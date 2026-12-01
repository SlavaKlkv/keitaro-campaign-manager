const ACTOR_STORAGE_KEY = "kt_studio_actor";

const AUTH_STORAGE_KEY = "kt_studio_basic_auth";

const PROFILE_STORAGE_KEY = "kt_studio_profile";

export let unauthorizedHandler: (() => void) | null = null;

export function setUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

export function getStoredProfile(): string {
  try {
    return window.localStorage.getItem(PROFILE_STORAGE_KEY) || "";
  } catch {
    return "";
  }
}

export function setStoredProfile(profileId: string): void {
  try {
    if (profileId.trim()) {
      window.localStorage.setItem(PROFILE_STORAGE_KEY, profileId.trim());
    } else {
      window.localStorage.removeItem(PROFILE_STORAGE_KEY);
    }
  } catch {
    /* ignore storage error */
  }
}

export function getStoredActor(): string {
  try {
    return window.localStorage.getItem(ACTOR_STORAGE_KEY) || "";
  } catch {
    return "";
  }
}

export function setStoredActor(actor: string): void {
  try {
    if (actor.trim()) {
      window.localStorage.setItem(ACTOR_STORAGE_KEY, actor.trim());
    } else {
      window.localStorage.removeItem(ACTOR_STORAGE_KEY);
    }
  } catch {
    /* ignore storage error */
  }
}

export function setBasicAuthCredentials(
  username: string,
  password: string,
): void {
  try {
    const bytes = new TextEncoder().encode(`${username}:${password}`);
    const binary = Array.from(bytes, (b) => String.fromCharCode(b)).join("");
    const token = btoa(binary);
    window.sessionStorage.setItem(AUTH_STORAGE_KEY, token);
  } catch {
    /* ignore storage error */
  }
}

export function clearBasicAuthCredentials(): void {
  try {
    window.sessionStorage.removeItem(AUTH_STORAGE_KEY);
  } catch {
    /* ignore storage error */
  }
}

export function buildRuntimeHeaders(): Record<string, string> {
  const headers: Record<string, string> = {};
  const actor = getStoredActor();
  if (actor) {
    headers["X-Actor"] = actor;
  }
  const profileId = getStoredProfile();
  if (profileId) {
    headers["X-Keitaro-Profile"] = profileId;
  }
  try {
    const authToken = window.sessionStorage.getItem(AUTH_STORAGE_KEY);
    if (authToken) {
      headers.Authorization = `Basic ${authToken}`;
    }
  } catch {
    /* ignore */
  }
  return headers;
}
