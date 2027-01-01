import { Mic, Square, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Spinner } from '@/components/common/Spinner';
import { Button } from '@/components/ui/button';
import type { useVoiceRecorder } from '@/hooks/useVoiceRecorder';
import { cn } from '@/lib/utils';

/** The inline mic: record, then cancel/elapsed/stop, then a spinner while the take is processed.
    Only the controls — what happens to the recording belongs to whoever renders this. */
export function RecorderButton({
  recorder,
  busy,
  onStart,
  label,
  dimmed = false,
}: {
  recorder: ReturnType<typeof useVoiceRecorder>;
  /** The take is being processed. */
  busy: boolean;
  onStart: () => void;
  /** Accessible name of the mic itself. */
  label: string;
  /** Looks unavailable but still takes the press, so the caller can say why. */
  dimmed?: boolean;
}) {
  const { t } = useTranslation();

  if (busy) {
    return (
      <Button type="button" variant="ghost" size="icon" className="size-8 shrink-0" disabled>
        <Spinner className="size-4" />
      </Button>
    );
  }

  if (recorder.recording) {
    const seconds = Math.floor(recorder.elapsedMs / 1000);
    const mm = String(Math.floor(seconds / 60)).padStart(2, '0');
    const ss = String(seconds % 60).padStart(2, '0');
    return (
      <div className="flex items-center gap-1">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-8 shrink-0 text-muted-foreground"
          onClick={() => recorder.cancel()}
          aria-label={t('ai.cancelRecording')}
        >
          <X className="size-4" />
        </Button>
        <span className="font-mono text-xs tabular-nums text-destructive">
          {mm}:{ss}
        </span>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-8 shrink-0 animate-pulse text-destructive"
          onClick={() => recorder.stop()}
          aria-label={t('ai.stopRecording')}
        >
          <Square className="size-4 fill-current" />
        </Button>
      </div>
    );
  }

  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className={cn('size-8 shrink-0 text-muted-foreground', dimmed && 'opacity-50')}
      onClick={onStart}
      aria-label={label}
    >
      <Mic className="size-4" />
    </Button>
  );
}
