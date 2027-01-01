import { MAX_CONTENT_LENGTH, type PluginRecordDto } from '@diary/shared';

/* One row per day, `{ text }`. A day with nothing to say has no row: clearing the box deletes it. */

export const PLUGIN_ID = 'takeaway';

/** An entry's own limit. Fits a plugin row (MAX_PLUGIN_DATA_BYTES) even if every character of it
    has to be escaped in the JSON. */
export const TAKEAWAY_MAX = MAX_CONTENT_LENGTH;

export const takeawayData = (text: string) => ({ text });

/** The day's text, or '' for anything that isn't one — the server never inspects `data`. */
export function parseTakeaway(record: PluginRecordDto | undefined): string {
  const text = record?.data.text;
  return typeof text === 'string' ? text.trim() : '';
}

/** Spoken text after whatever is already in the box, cut to the limit. */
export function appendSpoken(text: string, spoken: string): { text: string; cut: boolean } {
  const joined = [text.trim(), spoken.trim()].filter(Boolean).join(' ');
  return { text: joined.slice(0, TAKEAWAY_MAX), cut: joined.length > TAKEAWAY_MAX };
}
