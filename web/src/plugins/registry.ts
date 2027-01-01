import {
  CircleCheckBig,
  Droplet,
  Lightbulb,
  NotebookPen,
  Wallet,
  Waypoints,
  type LucideIcon,
} from 'lucide-react';
import type { PluginModule, PluginSurface } from './types';

/**
 * The plugin catalogue — and the only plugin file the entry chunk is allowed to reach.
 *
 * ## The contract
 *
 * Plugins exist so a feature like the habit tracker can be added without a full-stack change. What
 * makes that worth having is that it costs nothing to anyone who doesn't use it, and *that* is not
 * a property of the idea — it is a property of five rules, all of which are easy to break by
 * accident and none of which fail loudly:
 *
 * 1. **This file holds no plugin code.** An id, an icon, a list of surfaces, and a thunk. Everything
 *    else lives behind the dynamic import.
 * 2. **The import path is a literal.** `import('./habits')`, never `` import(`./${id}`) `` — a
 *    template literal makes Rolldown emit a chunk for every directory under plugins/ and can merge
 *    them into one, which hands every visitor every plugin at once.
 * 3. **Slots check `enabled` before `surfaces`, and `surfaces` before `load()`.** A slot must be
 *    able to decide it has nothing to draw without fetching anything.
 * 4. **No plugin page goes in `pages/lazyPages.ts`.** AppLayout warms every entry of that map on
 *    idle, so a plugin registered there downloads for everyone, enabled or not.
 * 5. **No plugin-only dependency goes in `VENDOR_CHUNKS`** (web/vite.config.ts). Membership there is
 *    forced rather than inferred, so naming a plugin's library hoists it out of the plugin's chunk
 *    and in front of everybody's first paint. Leaving it unnamed is correct — Rolldown puts a
 *    package reached by one lazy route into that route's chunk.
 *
 * `registry.test.ts` enforces what can be enforced from inside the app; the bundle-budget check in
 * `scripts/checkBundle.ts` enforces the rest against real build output.
 *
 * ## Adding a plugin
 *
 * A folder under `plugins/<id>/` with an `index.ts` default-exporting a PluginModule, a
 * `locales/{en,es,it,ja,zh}.json`, a `locales/translation-context.json`, and one entry here.
 */

export interface PluginManifest {
  /** Matches PLUGIN_ID_REGEX. Also the i18n key prefix (`plugins.<id>.*`) and the folder name. */
  id: string;
  icon: LucideIcon;
  /**
   * Which slots this plugin fills, readable *without* loading it.
   *
   * This is the whole mechanism behind rule 3: a day-page slot can skip a plugin that has no day
   * widget for the price of an array lookup, instead of a network round-trip that ends in
   * `undefined`.
   */
  surfaces: readonly PluginSurface[];
  /**
   * Where this plugin's `day` widget sits among other plugins' — low to high, ties broken by
   * registration order. Purely a display concern, deliberately kept apart from position in `PLUGINS`
   * itself: that position also fixes the notification-id slice above, which the comment on
   * `pluginSlot` asks to keep append-only, so it must stay free to answer a different question
   * (arrival order) without the day page's preferred order dragging on it. Defaults to `0` — a
   * plugin that doesn't care sorts before one that asked to come later, after one that asked to
   * come earlier.
   */
  dayOrder?: number;
  /**
   * The colour a `calendar` surface's cells shade with, in place of the default violet every plugin
   * used to share. Declared here rather than reported through `PluginCalendarDay` because it is a
   * property of the *plugin*, not of a day — one fixed choice, not a per-cell field repeated across
   * a month of data — and because CalendarPage needs it to paint before (and even without) that
   * plugin's chunk ever loading, the same reason `icon` lives on the manifest rather than the module.
   *
   * Optional: a plugin with no calendar view, or one content with the shared violet, leaves it unset.
   */
  hue?: { light: string; dark: string };
  /**
   * Extra checkboxes the Markdown export dialog offers for this plugin's `ownExport` type, as
   * `{ <key>: <default> }`, passed back to `buildMerged`/`buildZip` as `PluginExportOptions`.
   *
   * On the manifest rather than the module for the reason `icon` and `hue` are: the dialog draws
   * these boxes before anyone presses Export, and rule 3 says a slot must know what to draw without
   * fetching a chunk to ask.
   *
   * Each key's label comes from the plugin's own locale bundle at
   * `plugins.<id>.exportOption.<key>`, the same way `plugins.<id>.exportHint` supplies the hint —
   * the dialog never spells out an option, only looks one up.
   */
  exportOptions?: Readonly<Record<string, boolean>>;
  /**
   * Whether this plugin's `export` section starts ticked in the Entries export, for a plugin that
   * declares that surface. Defaults to `false`.
   *
   * Every `export` plugin used to be appended unconditionally, which made an Entries export the sum
   * of everything the diary holds rather than the thing the user asked for — and for the more
   * personal plugins, it meant a file passed to an agent to summarise a month of entries also
   * carried a year of cycle data nobody had asked to share. So each one is now a checkbox, and this
   * is where its starting position is declared.
   *
   * On the manifest, like `exportOptions`, for the same reason: the dialog draws these boxes before
   * anyone presses Export, and rule 3 says a slot must know what to draw without fetching a chunk
   * to ask. `false` is the default a plugin gets by saying nothing, so the quiet failure mode is a
   * section left out rather than data included unasked.
   */
  entriesExportDefault?: boolean;
  /** Literal path. See rule 2. */
  load: () => Promise<{ default: PluginModule }>;
}

export const PLUGINS: readonly PluginManifest[] = [
  {
    id: 'habits',
    icon: CircleCheckBig,
    surfaces: [
      'day',
      'page',
      'settings',
      'notifications',
      'export',
      'calendar',
      'widget',
      'onboarding',
    ],
    /* The violet every plugin used to share, now stated rather than inherited. Same values as
       PLUGIN_HEATMAP_RGB in pages/CalendarPage — deliberately repeated rather than imported, since
       this file is reachable from the entry chunk and importing a page module here would drag the
       calendar page in front of everyone's first paint (rule 1). With a second and a third plugin
       declaring hues, leaving one to fall through to the default made habits' colour the only one
       that would change if the default were ever retuned for something else. */
    hue: { light: '124, 58, 237', dark: '196, 165, 255' },
    /* On by default, like the takeaway and unlike the other export plugins. What a habit log is
       *for* is reading it against the days it describes — it answers "what was I doing that week",
       which is the same question the entries beside it answer. The period tracker and expenses are
       records kept for their own sake, and get asked for. */
    entriesExportDefault: true,
    load: () => import('./habits'),
  },
  {
    id: 'period-tracker',
    icon: Droplet,
    surfaces: ['day', 'page', 'settings', 'notifications', 'export', 'calendar', 'onboarding'],
    // Above habits' day widget: a period warrants the more prominent slot.
    dayOrder: -1,
    // A reddish hue distinct from habits' violet, so the two plugins' tabs don't read as the same
    // kind of thing shaded two different amounts. Brighter in dark mode for the same reason the
    // entries heatmap's own five colours are, further down this file's CalendarPage counterpart.
    hue: { light: '220, 38, 38', dark: '248, 113, 113' },
    /* Off, and stated rather than left to the default. This is the most personal thing the app
       records and an Entries export is a file that gets handed to someone else's model; it goes in
       when it is asked for by name. */
    entriesExportDefault: false,
    load: () => import('./period-tracker'),
  },
  {
    id: 'notebook',
    icon: NotebookPen,
    // `ownExport`, not `export`: that surface is a strict contract with an `exportMarkdown` member
    // (see registry.surfaces.test.tsx) specifically meaning "contributes a section to the
    // *Entries* export" — not what the notebook does any more, since a tree of Markdown doesn't
    // flatten into another document's headings the way day-scoped plugin data does. `ownExport`
    // (see PluginModule.exportOwn) is how MarkdownExportDialog.tsx discovers a plugin's own export
    // type generically, off this array and this plugin's `load()`, without the dialog ever naming
    // "notebook" itself.
    surfaces: ['day', 'page', 'settings', 'ownExport', 'calendar', 'onboarding'],
    // Below both of the others: habits and a period are about the day being looked at, and the
    // notebook's card is a prompt and a set of links rather than something to record.
    dayOrder: 1,
    /* Green, and specifically the green of a contribution graph — the calendar view shades by
       characters written per day, so it is the one plugin view that genuinely is one. Tailwind's
       green-600/green-400, matching the light/dark split the period tracker's red uses. */
    hue: { light: '22, 163, 74', dark: '74, 222, 128' },
    /* Off by default: the export existed for a long time without history, a document written in for
       two years narrates into far more text than the document itself, and what most exports are for
       is the prose as it stands. Someone who wants how a thought moved asks for it. */
    exportOptions: { history: false },
    load: () => import('./notebook'),
  },
  {
    id: 'expenses',
    icon: Wallet,
    surfaces: ['day', 'page', 'settings', 'export', 'calendar', 'onboarding'],
    // After habits and the period tracker, before the notebook: something recorded about the day,
    // like them, rather than a prompt to write.
    dayOrder: 0.5,
    /* A warm orange (Tailwind's orange-600/orange-400, the same light/dark split the others use),
       distinct from habits' violet, the period tracker's red and the notebook's green. Deliberately
       not red, which would read as "overspent", nor green, as "saved": a day's shading on this
       calendar is how much was spent, not whether it should have been. The page's own charts are
       gray — see charts.tsx — so this is the plugin's only colour. */
    hue: { light: '234, 88, 12', dark: '251, 146, 60' },
    /* Off: a line-by-line ledger is long, rarely says anything about the day it sits under, and is
       read on its own page against its own charts rather than beside an entry. */
    entriesExportDefault: false,
    load: () => import('./expenses'),
  },
  {
    id: 'social-graph',
    icon: Waypoints,
    /* `peoplePage`, not `page`: this is a view *of* the People list — who knows whom, who belongs
       together — so it is a button on that page rather than a sidebar entry beside it. No `day`
       surface either: nothing about it is about a day. `person` puts each profile's groups and
       closest connections under their contact details. `talkingPoints` lets a profile's
       Talking Points also pick up entries about the people they know. `ownExport`: a graph is
       not day-scoped, so it is its own export type (Markdown, plus CSVs for graph tools). */
    surfaces: ['peoplePage', 'person', 'talkingPoints', 'ownExport', 'onboarding'],
    // `me` starts as the plugin's data says (exportOwn.defaultOptions); off until that answers.
    exportOptions: { me: false, notes: false, skipIsolated: true },
    load: () => import('./social-graph'),
  },
  {
    id: 'takeaway',
    icon: Lightbulb,
    // One box per day and nothing else to look at, so no page, settings or calendar.
    surfaces: ['day', 'export'],
    // Last: it is the thought that closes the day.
    dayOrder: 2,
    // On: it is the user's own words about the day, which is what an Entries export is.
    entriesExportDefault: true,
    load: () => import('./takeaway'),
  },
];

export const findPlugin = (id: string): PluginManifest | undefined =>
  PLUGINS.find((plugin) => plugin.id === id);

/**
 * Each plugin's slice of the notification id space, fixed by its position here.
 *
 * Position rather than a hash of the id, because the reconcile needs the *reverse* lookup: when a
 * plugin's chunk fails to load, its already-armed reminders must be left alone rather than swept,
 * and recognising them means turning an id back into a plugin with the chunk unavailable. A
 * contiguous slice makes that a range check. See lib/notificationIds.
 *
 * The consequence to know: reordering this array reassigns slices. That is harmless — the reconcile
 * cancels ids it did not just schedule, so the next pass re-arms everything at its new id — but it
 * is not free of effect, so append rather than insert.
 */
export const pluginSlot = (id: string): number => PLUGINS.findIndex((plugin) => plugin.id === id);
