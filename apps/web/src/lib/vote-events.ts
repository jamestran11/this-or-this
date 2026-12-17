/**
 * A browser event fired after the viewer casts a new vote, so other parts of the page (the
 * header's "votes today" count) can update without a reload.
 */
export const VOTED_EVENT = "this-or-this:voted";

export function announceVote() {
  window.dispatchEvent(new Event(VOTED_EVENT));
}
