import { auth } from './firebase';

let aiConsent = false;
/** Consent is per-tab memory only; restarting the page revokes it. */
export function setExternalAIConsent(consent: boolean) { aiConsent = consent; }
export function hasExternalAIConsent() { return aiConsent; }

export async function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  if (!path.startsWith('/api/') && path !== '/processor/chat') throw new Error('apiFetch only accepts local ChipScope API paths');
  const headers = new Headers(init.headers);
  const user = auth.currentUser;
  if (user) headers.set('Authorization', `Bearer ${await user.getIdToken()}`);
  if (aiConsent) headers.set('X-ChipScope-AI-Consent', 'true');
  return fetch(path, { ...init, headers, credentials: 'same-origin', redirect: 'error' });
}
