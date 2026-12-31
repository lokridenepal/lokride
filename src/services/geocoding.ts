const NOMINATIM_BASE =
  ((import.meta.env.VITE_NOMINATIM_URL as string | undefined)?.trim() || 'https://nominatim.openstreetmap.org').replace(/\/$/, '');

export function formatCoords(lat: number, lng: number): string {
  return `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
}

export async function reverseGeocode(lat: number, lng: number, signal?: AbortSignal): Promise<string> {
  try {
    const url = `${NOMINATIM_BASE}/reverse?format=jsonv2&lat=${encodeURIComponent(String(lat))}&lon=${encodeURIComponent(String(lng))}&zoom=17&addressdetails=1`;
    const res = await fetch(url, {
      signal,
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return formatCoords(lat, lng);
    const data = (await res.json()) as {
      name?: string;
      display_name?: string;
      address?: Record<string, string>;
    };
    const addr = data.address;
    if (addr) {
      const primary = data.name || addr.road || addr.neighbourhood || addr.suburb;
      const secondary = addr.city || addr.town || addr.village || addr.municipality || addr.county;
      if (primary && secondary && primary !== secondary) {
        return `${primary}, ${secondary}`;
      }
      if (primary) return primary;
    }
    if (data.display_name) {
      return data.display_name.split(',').slice(0, 3).join(',').trim();
    }
    return formatCoords(lat, lng);
  } catch {
    return formatCoords(lat, lng);
  }
}

export function buildExternalNavigationUrl(lat: number, lng: number): string {
  const latStr = Number(lat).toFixed(6);
  const lngStr = Number(lng).toFixed(6);
  return `https://www.openstreetmap.org/directions?to=${latStr}%2C${lngStr}`;
}
