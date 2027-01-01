import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Button } from '@/components/ui/button';
import { db } from '@/db/db';
import { putPluginRecord } from '@/db/pluginRecords';
import i18n from '@/i18n';
import { renderWithProviders } from '@/test/renderWithProviders';
import { seed } from '@/test/seed';
import en from './locales/en.json';
import { takeawayData } from './model';

/* Today is open, the past is locked until deliberately opened, the future isn't there — the
   expenses card's rule — plus what a box that saves itself has to get right: nothing typed or said
   may be lost to a sync, a lock or a move to another day. */

const TODAY = '2026-08-10';
const PAST = '2026-08-05';
const FUTURE = '2026-08-15';

vi.mock('@/lib/authClient', () => ({ useSession: () => ({ data: { user: { name: 'Ana' } } }) }));

/** Stands in for a pull: `sync.applied()` is what another device's change arriving looks like. */
const sync = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  return { listeners, applied: () => listeners.forEach((listener) => listener()) };
});
vi.mock('@/db/sync', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/db/sync')>()),
  kick: () => {},
  onSyncApplied: (listener: () => void) => {
    sync.listeners.add(listener);
    return () => sync.listeners.delete(listener);
  },
}));

// jsdom has no microphone: recording is instant, and the transcript is whatever a test resolves.
vi.mock('@/hooks/useVoiceRecorder', () => ({
  useVoiceRecorder: ({ onStop }: { onStop: (blob: Blob | null) => void }) => ({
    recording: false,
    elapsedMs: 0,
    start: async () => onStop(new Blob(['audio'])),
    stop: () => {},
    cancel: () => {},
  }),
}));
const voice = vi.hoisted(() => ({ transcript: Promise.resolve('') as Promise<string> }));
vi.mock('@/lib/transcribe', () => ({ transcribeAudio: () => voice.transcript }));

const { TakeawayDayWidget } = await import('./TakeawayDayWidget');

const write = (dateKey: string, text: string) =>
  putPluginRecord('takeaway', 'record', dateKey, takeawayData(text));

const stored = async (dateKey: string) =>
  (await db.pluginRecords.where('[pluginId+dateKey]').equals(['takeaway', dateKey]).toArray()).map(
    (row) => row.data.text,
  );

const box = () => screen.findByRole('textbox', { name: 'Takeaway' });

/** The widget as the day page uses it: one mount, whose `dateKey` moves. */
function Navigator({ from, to }: { from: string; to: string }) {
  const [day, setDay] = useState(from);
  return (
    <>
      <Button onClick={() => setDay(day === from ? to : from)}>other day</Button>
      <TakeawayDayWidget dateKey={day} />
    </>
  );
}

beforeEach(async () => {
  i18n.addResourceBundle('en', 'translation', { plugins: { takeaway: en } }, true, true);
  await seed({});
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(`${TODAY}T12:00:00.000Z`) });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('which days show it', () => {
  it('saves what is typed on today, in one row', async () => {
    const user = userEvent.setup();
    renderWithProviders(<TakeawayDayWidget dateKey={TODAY} />);

    await user.type(await box(), 'Ask for help sooner');
    await waitFor(async () => expect(await stored(TODAY)).toEqual(['Ask for help sooner']));
    await user.type(await box(), '.');
    await waitFor(async () => expect(await stored(TODAY)).toEqual(['Ask for help sooner.']));
    expect(screen.queryByRole('button', { name: 'Lock this day' })).not.toBeInTheDocument();
  });

  it('locks a past day until asked', async () => {
    const user = userEvent.setup();
    await write(PAST, 'Rest counts');
    renderWithProviders(<TakeawayDayWidget dateKey={PAST} />);

    expect(await screen.findByText('Rest counts')).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Unlock this day' }));
    expect(await box()).toHaveValue('Rest counts');
  });

  it('offers a quiet button on an empty past day, which opens the box unlocked', async () => {
    const user = userEvent.setup();
    renderWithProviders(<TakeawayDayWidget dateKey={PAST} />);

    await user.click(
      await screen.findByRole('button', { name: 'Add a closing thought for this day' }),
    );
    await user.type(await box(), 'Late, but true');
    await waitFor(async () => expect(await stored(PAST)).toEqual(['Late, but true']));
  });

  it('shows nothing on a future day, even one that has text', async () => {
    await write(FUTURE, 'Not yet');
    renderWithProviders(<TakeawayDayWidget dateKey={FUTURE} />);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByText('Not yet')).not.toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });
});

describe('saving', () => {
  it('removes the row when the box is cleared', async () => {
    const user = userEvent.setup();
    await write(TODAY, 'Scrap this');
    renderWithProviders(<TakeawayDayWidget dateKey={TODAY} />);

    await waitFor(async () => expect(await box()).toHaveValue('Scrap this'));
    await user.clear(await box());
    await waitFor(async () => expect(await stored(TODAY)).toEqual([]));
  });

  it('keeps what was typed a moment before moving to another day, on its own day', async () => {
    const user = userEvent.setup();
    renderWithProviders(<Navigator from={TODAY} to={PAST} />);

    await user.type(await box(), 'Just in time');
    await user.click(screen.getByRole('button', { name: 'other day' }));

    expect(
      await screen.findByRole('button', { name: 'Add a closing thought for this day' }),
    ).toBeInTheDocument();
    await waitFor(async () => expect(await stored(TODAY)).toEqual(['Just in time']));
    expect(await stored(PAST)).toEqual([]);
  });

  it('shows what another device wrote, but never over unsaved typing', async () => {
    const user = userEvent.setup();
    renderWithProviders(<TakeawayDayWidget dateKey={TODAY} />);
    await box();

    await write(TODAY, 'From the phone');
    act(() => sync.applied());
    await waitFor(async () => expect(await box()).toHaveValue('From the phone'));

    await user.type(await box(), ' and here');
    act(() => sync.applied());
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(await box()).toHaveValue('From the phone and here');
    await waitFor(async () => expect(await stored(TODAY)).toEqual(['From the phone and here']));
  });

  it('leaves a trailing space alone when a sync follows the save', async () => {
    const user = userEvent.setup();
    renderWithProviders(<TakeawayDayWidget dateKey={TODAY} />);

    await user.type(await box(), 'Slow ');
    await waitFor(async () => expect(await stored(TODAY)).toEqual(['Slow']));
    act(() => sync.applied());
    await new Promise((resolve) => setTimeout(resolve, 50));
    await user.type(await box(), 'down');
    expect(await box()).toHaveValue('Slow down');
  });
});

describe('by voice', () => {
  it('has no mic without a transcription key', async () => {
    renderWithProviders(<TakeawayDayWidget dateKey={TODAY} />);
    await box();
    expect(screen.queryByRole('button', { name: 'Say a closing thought' })).not.toBeInTheDocument();
  });

  it('adds what was said after what is already there', async () => {
    const user = userEvent.setup();
    await seed({ settings: { hasGroqKey: true } });
    await write(TODAY, 'Typed.');
    voice.transcript = Promise.resolve('Then spoken.');
    renderWithProviders(<TakeawayDayWidget dateKey={TODAY} />);

    await user.click(await screen.findByRole('button', { name: 'Say a closing thought' }));
    await waitFor(async () => expect(await box()).toHaveValue('Typed. Then spoken.'));
    await waitFor(async () => expect(await stored(TODAY)).toEqual(['Typed. Then spoken.']));
  });

  it('files a transcript under the day it was said on, after moving to another', async () => {
    const user = userEvent.setup();
    await seed({ settings: { hasGroqKey: true } });
    let finish = (_text: string) => {};
    voice.transcript = new Promise((resolve) => (finish = resolve));
    renderWithProviders(<Navigator from={TODAY} to={PAST} />);

    await user.click(await screen.findByRole('button', { name: 'Say a closing thought' }));
    await user.click(screen.getByRole('button', { name: 'other day' }));
    await screen.findByRole('button', { name: 'Add a closing thought for this day' });
    await act(async () => finish('Said before leaving'));

    await waitFor(async () => expect(await stored(TODAY)).toEqual(['Said before leaving']));
    expect(await stored(PAST)).toEqual([]);
  });

  it('says so when nothing was heard', async () => {
    const user = userEvent.setup();
    await seed({ settings: { hasGroqKey: true } });
    voice.transcript = Promise.resolve('');
    renderWithProviders(<TakeawayDayWidget dateKey={TODAY} />);

    await user.click(await screen.findByRole('button', { name: 'Say a closing thought' }));
    expect(await screen.findByText('Nothing was heard in that recording.')).toBeInTheDocument();
  });
});
