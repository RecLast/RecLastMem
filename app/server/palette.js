export const PALETTE = ['blue', 'green', 'orange', 'red', 'violet', 'teal', 'pink', 'slate'];
export const DEFAULT_COLOR = 'slate';

export function normaliseColor(value, fallback = DEFAULT_COLOR) {
  return PALETTE.includes(String(value ?? '').toLowerCase())
    ? String(value).toLowerCase()
    : fallback;
}
