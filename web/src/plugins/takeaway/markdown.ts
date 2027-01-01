import { db } from '@/db/db';
import i18n from '@/i18n';
import { inExportRange } from '@/plugins/markdown';
import type { PluginDayContribution, PluginExportRange } from '@/plugins/types';
import { parseTakeaway, PLUGIN_ID } from './model';

/**
 * One `Takeaway: …` line under each day that has one, after that day's entries.
 *
 * On a single line whatever was typed, so a line break or a leading `#` can't pass for part of the
 * document around it. No `note` for the preamble: the label says all there is to say.
 */
export async function exportTakeawayDayLines(
  range: PluginExportRange,
): Promise<PluginDayContribution> {
  const rows = await db.pluginRecords
    .where('[pluginId+scope]')
    .equals([PLUGIN_ID, 'record'])
    .toArray();

  const days = new Map<string, readonly string[]>();
  for (const row of rows) {
    const text = parseTakeaway(row).replace(/\s+/g, ' ');
    if (!text || !inExportRange(row.dateKey, range)) continue;
    days.set(row.dateKey, [`${i18n.t('plugins.takeaway.title')}: ${text}`]);
  }
  return { days };
}
