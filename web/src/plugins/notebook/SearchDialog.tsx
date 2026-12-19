import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Command,
  CommandDialog,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import type { MatchSegment } from '@/lib/tokens';
import { DocumentIcon } from './DocumentIcon';
import { useDocumentIcons } from './icons';
import { indexDocuments, searchDocuments } from './search';
import { useAllDocuments } from './useNotebook';

/** Jump to any document by its title or its text. See search.ts for what matches and in what order. */
export function SearchDialog({
  onOpenChange,
  onSelect,
}: {
  onOpenChange: (open: boolean) => void;
  onSelect: (documentId: string) => void;
}) {
  const { t } = useTranslation();
  const documents = useAllDocuments();
  const icons = useDocumentIcons();
  const [query, setQuery] = useState('');
  const index = useMemo(() => indexDocuments(documents), [documents]);
  // Not deferred: cmdk selects the first item as the query changes, so the list has to be in step.
  const results = useMemo(() => searchDocuments(index, query), [index, query]);

  return (
    <CommandDialog
      open
      onOpenChange={onOpenChange}
      title={t('plugins.notebook.search')}
      description={t('plugins.notebook.searchDescription')}
      // Near the top on a phone, where the keyboard takes the bottom half.
      className="top-[8%] sm:top-[15%] sm:max-w-lg"
    >
      <Command shouldFilter={false} label={t('plugins.notebook.search')}>
        <CommandInput
          value={query}
          onValueChange={setQuery}
          placeholder={t('plugins.notebook.search')}
        />
        <CommandList className="mt-1 max-h-[min(24rem,45dvh)]">
          {results.map(({ doc, title, snippet }) => {
            const icon = icons.get(doc.id);
            return (
              <CommandItem key={doc.id} value={doc.id} onSelect={() => onSelect(doc.id)}>
                {icon && <DocumentIcon icon={icon} className="size-4 text-muted-foreground" />}
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">
                    {title.length ? <Segments of={title} /> : t('plugins.notebook.untitled')}
                  </span>
                  {snippet.length > 0 && (
                    <span className="mt-0.5 line-clamp-2 text-xs break-words text-muted-foreground">
                      <Segments of={snippet} />
                    </span>
                  )}
                </span>
              </CommandItem>
            );
          })}
        </CommandList>
        {results.length === 0 && query.trim() && (
          <p role="status" className="px-4 py-6 text-center text-sm text-muted-foreground">
            {t('plugins.notebook.searchEmpty', { query: query.trim() })}
          </p>
        )}
      </Command>
    </CommandDialog>
  );
}

const Segments = ({ of }: { of: MatchSegment[] }) =>
  of.map((segment, i) =>
    segment.matched ? (
      <mark key={i} className="rounded-sm bg-primary/15 text-foreground">
        {segment.text}
      </mark>
    ) : (
      segment.text
    ),
  );
