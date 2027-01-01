import 'fake-indexeddb/auto';
import { pluginDataSchema } from '@diary/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '@/db/db';
import { putPluginRecord } from '@/db/pluginRecords';
import i18n from '@/i18n';
import { defaultEntriesExportSelection } from '@/plugins/markdown';
import en from './locales/en.json';
import { exportTakeawayDayLines } from './markdown';
import { appendSpoken, PLUGIN_ID, TAKEAWAY_MAX, takeawayData } from './model';

const write = (dateKey: string, text: string) =>
  putPluginRecord(PLUGIN_ID, 'record', dateKey, takeawayData(text));

const exported = async (from: string | null = null, to: string | null = null) =>
  (await exportTakeawayDayLines({ from, to })).days;

beforeEach(async () => {
  i18n.addResourceBundle('en', 'translation', { plugins: { takeaway: en } }, true, true);
  await i18n.changeLanguage('en');
  await db.pluginRecords.clear();
  await db.outbox.clear();
});

describe('the Entries export', () => {
  it('puts a line under each day that has one', async () => {
    await write('2026-08-05', 'Rest counts');
    expect(await exported()).toEqual(new Map([['2026-08-05', ['Takeaway: Rest counts']]]));
  });

  it('is ticked in the export dialog from the start', () => {
    expect(defaultEntriesExportSelection(new Set([PLUGIN_ID]))).toEqual({ takeaway: true });
  });

  it('keeps it to one line, so it cannot pass for a heading or an entry', async () => {
    await write('2026-08-05', 'First\n\n# Second\n- third');
    expect((await exported()).get('2026-08-05')).toEqual(['Takeaway: First # Second - third']);
  });

  it('stays inside the range', async () => {
    await write('2026-08-04', 'Before');
    await write('2026-08-05', 'In');
    await write('2026-08-06', 'After');
    expect([...(await exported('2026-08-05', '2026-08-05')).keys()]).toEqual(['2026-08-05']);
  });
});

describe('the length limit', () => {
  it('cuts a transcript that does not fit, and says so', () => {
    expect(appendSpoken('Typed. ', ' Spoken. ')).toEqual({ text: 'Typed. Spoken.', cut: false });
    const long = appendSpoken('Typed.', 'x'.repeat(TAKEAWAY_MAX));
    expect(long.text).toHaveLength(TAKEAWAY_MAX);
    expect(long.cut).toBe(true);
  });

  it('always fits in a plugin row, even when every character needs escaping', () => {
    expect(pluginDataSchema.safeParse(takeawayData('"'.repeat(TAKEAWAY_MAX))).success).toBe(true);
  });
});
