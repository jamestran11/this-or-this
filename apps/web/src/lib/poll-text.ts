/** Shown for polls posted without a title whose options can't stand in for one. */
export const UNTITLED = "This or this?";

/**
 * A poll's question for titles, link previews and share text: its title, or for untitled polls
 * the option labels ("Toast or Pizza?"), or the generic question if some options are pictures only.
 */
export function pollHeadline(title: string | null, labels: ReadonlyArray<string | null>): string {
  if (title) return title;
  if (labels.length >= 2 && labels.every((l): l is string => !!l)) {
    return `${labels.slice(0, -1).join(", ")} or ${labels.at(-1)}?`;
  }
  return UNTITLED;
}
