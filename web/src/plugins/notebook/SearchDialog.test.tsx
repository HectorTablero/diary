import 'fake-indexeddb/auto';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it } from 'vitest';
import { db } from '@/db/db';
import { createPluginDocument } from '@/db/pluginDocuments';
import i18n from '@/i18n';
import { renderWithProviders } from '@/test/renderWithProviders';
import en from './locales/en.json';
import NotebookPage from './NotebookPage';

beforeEach(async () => {
  i18n.addResourceBundle('en', 'translation', { plugins: { notebook: en } }, true, true);
  await db.pluginDocuments.clear();
  await db.outbox.clear();
});

it('opens the best match with Enter, however deep it is', async () => {
  const create = (parentId: string, title: string, body: string) =>
    createPluginDocument('notebook', { parentId, title, body, sortKey: 'a0' });
  const parent = await create('', 'Travel', 'A trip to 北京.');
  const nested = await create(parent.id, '北京', 'Food');
  const user = userEvent.setup();
  const { router } = renderWithProviders(<NotebookPage />, { toaster: false });

  await user.click(await screen.findByRole('button', { name: en.search }));
  await user.type(await screen.findByRole('combobox'), 'beijing');
  await waitFor(() => expect(screen.getAllByRole('option')).toHaveLength(2));
  await user.keyboard('{Enter}');

  await waitFor(() => expect(router.state.location.search).toBe(`?doc=${nested.id}`));
  // With the document loaded, so this can't pass just by looking too early.
  expect(await screen.findByDisplayValue('Food')).toBeInTheDocument();
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});

it('says so when nothing matches', async () => {
  const user = userEvent.setup();
  renderWithProviders(<NotebookPage />, { toaster: false });
  await user.click(await screen.findByRole('button', { name: en.search }));
  await user.type(await screen.findByRole('combobox'), 'zzz');
  expect(await screen.findByRole('status')).toHaveTextContent('Nothing matches “zzz”.');
});
