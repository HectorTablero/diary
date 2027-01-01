import type { PluginModule } from '../types';
import { exportTakeawayDayLines } from './markdown';
import { parseTakeaway } from './model';
import { TakeawayDayWidget } from './TakeawayDayWidget';

/* A thought to close the day with, typed or spoken. Two surfaces, matching ../registry: the
   box on the day page and a line under each day of the Entries export. */

const takeaway: PluginModule = {
  DayWidget: TakeawayDayWidget,
  exportDayLines: exportTakeawayDayLines,
  describeRecord: (record) => parseTakeaway(record) || record.dateKey,
};

export default takeaway;
