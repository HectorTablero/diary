import { Lightbulb, Lock, LockOpen } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { HintTooltip } from '@/components/common/HintTooltip';
import { Button } from '@/components/ui/button';
import { ContextMenu } from '@/components/ui/context-menu';
import { DropdownMenuItem } from '@/components/ui/dropdown-menu';
import { Textarea } from '@/components/ui/textarea';
import { todayKey } from '@/lib/dates';
import { TAKEAWAY_MAX } from './model';
import { useTakeaway } from './useTakeaway';
import { VoiceTextButton } from './VoiceTextButton';

/**
 * The closing-thought box on the day page. Shown by the same rule as the expenses card:
 *
 *   - **today**, always, open for writing;
 *   - a **past** day, its text behind the padlock — or, with nothing written, one quiet button that
 *     opens the box already unlocked;
 *   - a **future** day, never.
 */
export function TakeawayDayWidget({ dateKey }: { dateKey: string }) {
  if (dateKey > todayKey()) return null;
  // Keyed, so the lock and the text in the box can never carry over from one day to another.
  return <TakeawayDay key={dateKey} dateKey={dateKey} />;
}

function TakeawayDay({ dateKey }: { dateKey: string }) {
  const { t } = useTranslation();
  const { text, ready, setText, addSpoken } = useTakeaway(dateKey);
  const [unlocked, setUnlocked] = useState(false);
  const isPast = dateKey < todayKey();
  const locked = isPast && !unlocked;
  const titleId = `takeaway-day-title-${dateKey}`;

  if (!ready) return null;

  if (locked && !text.trim()) {
    return (
      <Button
        variant="ghost"
        size="sm"
        className="gap-1.5 text-xs text-muted-foreground"
        onClick={() => setUnlocked(true)}
      >
        <Lightbulb className="size-3.5" aria-hidden />
        {t('plugins.takeaway.addForgotten')}
      </Button>
    );
  }

  return (
    <ContextMenu
      disabled={!locked}
      menu={
        <DropdownMenuItem onClick={() => setUnlocked(true)}>
          <LockOpen className="size-3.5" /> {t('plugins.takeaway.unlock')}
        </DropdownMenuItem>
      }
    >
      <section className="rounded-xl border bg-card p-4 shadow-xs" aria-labelledby={titleId}>
        <div className="flex items-center gap-2">
          <Lightbulb className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          <h2 id={titleId} className="flex-1 text-sm font-medium">
            {t('plugins.takeaway.title')}
          </h2>
          {isPast && <DayLockButton locked={locked} onToggle={() => setUnlocked(locked)} />}
        </div>

        {locked ? (
          <p className="mt-2 text-sm break-words whitespace-pre-wrap">{text}</p>
        ) : (
          <div className="mt-3 flex items-end gap-3.5">
            <Textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              maxLength={TAKEAWAY_MAX}
              rows={1}
              className="min-h-9 min-w-0 flex-1 resize-none"
              placeholder={t('plugins.takeaway.placeholder')}
              aria-labelledby={titleId}
              // On a past day the box only exists because it was just asked for.
              autoFocus={isPast}
            />
            {/* As tall as the box is with one line in it, so the mic centres on that line and stays by
                the last one as the box grows. The margin centres it under the padlock, which is a
                smaller button; the gap matches what that leaves between the mic and the card's edge. */}
            <div className="-mr-0.5 flex h-10.5 shrink-0 items-center empty:hidden md:h-9.5">
              <VoiceTextButton onText={addSpoken} />
            </div>
          </div>
        )}
      </section>
    </ContextMenu>
  );
}

/** Own copy of the padlock, as in the other plugins — none reaches into another's internals. */
function DayLockButton({ locked, onToggle }: { locked: boolean; onToggle: () => void }) {
  const { t } = useTranslation();
  return (
    <HintTooltip
      content={t(locked ? 'plugins.takeaway.dayLockedPast' : 'plugins.takeaway.dayUnlockedHint')}
    >
      <Button
        variant="ghost"
        size="icon"
        className="size-7 shrink-0 text-muted-foreground"
        aria-label={t(locked ? 'plugins.takeaway.unlock' : 'plugins.takeaway.lock')}
        onClick={onToggle}
      >
        {locked ? <Lock className="size-3.5" /> : <LockOpen className="size-3.5" />}
      </Button>
    </HintTooltip>
  );
}
