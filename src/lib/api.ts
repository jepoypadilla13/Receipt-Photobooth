import { AppSettings } from './settings';

function authHeaders(token: string): Record<string, string> {
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export async function uploadPhoto(
  photoUri: string,
  serverUrl: string,
  serverToken: string
): Promise<{ id: string; escpos: string; photoUrl: string }> {
  const form = new FormData();
  const filename = photoUri.split('/').pop() ?? 'photo.jpg';
  form.append('photo', { uri: photoUri, name: filename, type: 'image/jpeg' } as any);

  const res = await fetch(`${serverUrl}/api/photos/upload`, {
    method: 'POST',
    headers: authHeaders(serverToken),
    body: form,
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Upload failed: ${res.status} ${text}`);
  }

  return res.json();
}

export async function fetchSettings(
  serverUrl: string,
  serverToken: string
): Promise<Partial<AppSettings>> {
  const res = await fetch(`${serverUrl}/api/settings`, {
    headers: authHeaders(serverToken),
  });
  if (!res.ok) throw new Error(`Fetch settings failed: ${res.status}`);
  return res.json();
}

export async function pushSettings(
  serverUrl: string,
  serverToken: string,
  settings: AppSettings
): Promise<void> {
  const res = await fetch(`${serverUrl}/api/settings`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', ...authHeaders(serverToken) },
    body: JSON.stringify(settings),
  });
  if (!res.ok) throw new Error(`Push settings failed: ${res.status}`);
}
