import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { deletePluginRecord, getDayRecord, putPluginRecord } from '@/db/pluginRecords';
import { onSyncApplied } from '@/db/sync';
import { notifyError } from '@/lib/notify';
import { captureError } from '@/lib/telemetry';
import { appendSpoken, parseTakeaway, PLUGIN_ID, takeawayData } from './model';

/** Every write kicks a sync, so typing must not be one per keystroke. Same as the notebook. */
const SAVE_DEBOUNCE_MS = 800;

/* Reads and writes take turns, across every mounted card. A write looks for the day's row before
   creating it, so two at once could each create one; and a read during a write would put the old
   text back in the box. */
let queue: Promise<unknown> = Promise.resolve();
function enqueue<T>(work: () => Promise<T>): Promise<T> {
  const result = queue.then(work);
  queue = result.catch(() => undefined);
  return result;
}

const read = async (dateKey: string) => parseTakeaway(await getDayRecord(PLUGIN_ID, dateKey));

async function write(dateKey: string, text: string): Promise<void> {
  const trimmed = text.trim();
  if (trimmed) {
    await putPluginRecord(PLUGIN_ID, 'record', dateKey, takeawayData(trimmed));
    return;
  }
  const existing = await getDayRecord(PLUGIN_ID, dateKey);
  if (existing) await deletePluginRecord(existing.id);
}

/** Cards to refresh when a transcript lands on a day whose own card has gone — see `addSpoken`. */
const listeners = new Set<() => void>();

export interface TakeawayState {
  text: string;
  /** False until the day's row has been read. */
  ready: boolean;
  setText: (text: string) => void;
  /** Adds a transcript after what is already there. */
  addSpoken: (spoken: string) => void;
}

/** One day's takeaway, saved as it is typed. `dateKey` must not change while mounted: the widget
    is keyed by it. */
export function useTakeaway(dateKey: string): TakeawayState {
  const { t } = useTranslation();
  const [text, setTextState] = useState<string | null>(null);
  /** What is in the box, for callers that outlive the render they were created in. */
  const latest = useRef('');
  /** Counts edits, so a read can tell that the box moved on while it was under way. */
  const edits = useRef(0);
  const dirty = useRef(false);
  const mounted = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const report = useCallback(
    (error: unknown) => {
      captureError(error, { scope: 'plugin.takeaway.write' });
      notifyError(t('plugins.takeaway.saveFailed'));
    },
    [t],
  );

  const flush = useCallback(() => {
    clearTimeout(timer.current);
    if (!dirty.current) return;
    dirty.current = false;
    const value = latest.current;
    enqueue(() => write(dateKey, value)).catch((error) => {
      // Still unsaved: keeps a reload from replacing it, and the next flush tries again.
      dirty.current = true;
      report(error);
    });
  }, [dateKey, report]);

  const load = useCallback(async () => {
    const before = edits.current;
    const stored = await enqueue(() => read(dateKey));
    // Typed since, or typed and not saved yet: the box is newer than the row.
    if (!mounted.current || dirty.current || edits.current !== before) return;
    /* What is stored is trimmed. If that is the only difference, leave the box alone, or the sync
       that follows a save would eat the space just typed before the next word. */
    if (latest.current.trim() !== stored) latest.current = stored;
    setTextState(latest.current);
  }, [dateKey]);

  useEffect(() => {
    mounted.current = true;
    const reload = () =>
      void load().catch((error) => captureError(error, { scope: 'plugin.takeaway.read' }));
    reload();
    listeners.add(reload);
    const unsubscribe = onSyncApplied(reload);
    window.addEventListener('pagehide', flush);
    return () => {
      mounted.current = false;
      listeners.delete(reload);
      unsubscribe();
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, [load, flush]);

  const setText = useCallback(
    (value: string) => {
      edits.current++;
      dirty.current = true;
      latest.current = value;
      setTextState(value);
      clearTimeout(timer.current);
      timer.current = setTimeout(flush, SAVE_DEBOUNCE_MS);
    },
    [flush],
  );

  const addSpoken = useCallback(
    (spoken: string) => {
      const warnIfCut = (cut: boolean) => {
        if (cut) notifyError(t('plugins.takeaway.cutOff'));
      };
      if (mounted.current) {
        const next = appendSpoken(latest.current, spoken);
        setText(next.text);
        warnIfCut(next.cut);
        return;
      }
      /* The user moved to another day while this was being transcribed. It still belongs to the day
         it was said on, so it goes straight onto that row. */
      enqueue(async () => {
        const next = appendSpoken(await read(dateKey), spoken);
        await write(dateKey, next.text);
        warnIfCut(next.cut);
      }).then(() => listeners.forEach((reload) => reload()), report);
    },
    [dateKey, setText, report, t],
  );

  return { text: text ?? '', ready: text !== null, setText, addSpoken };
}
