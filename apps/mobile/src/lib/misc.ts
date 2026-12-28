import type { Href } from 'expo-router';

/** Coerces an expo-router route param (string | string[] | undefined) to a single string. */
export function firstParam(value: string | string[] | undefined | null): string {
  if (Array.isArray(value)) return value[0] ?? '';
  return value ?? '';
}

/** Shallow text extraction for arbitrary API error payloads. */
export function shortId(id: string | null | undefined): string {
  if (!id) return '';
  return id.length > 8 ? `${id.slice(0, 8)}…` : id;
}

/** Normalises a user-entered URL for Linking.openURL. */
export function externalUrl(url: string | null | undefined): string | null {
  const trimmed = (url ?? '').trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

export function asHref(path: string): Href {
  return path as Href;
}
