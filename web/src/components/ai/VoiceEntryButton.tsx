import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { useVoiceToSuggestions } from '@/hooks/useVoiceToSuggestions';
import { RecorderButton } from './RecorderButton';
import { SuggestionReviewDialog } from './SuggestionReviewDialog';
import { TranscriptFailureDialog } from './TranscriptFailureDialog';

/** Mic button in the entry composer: records a take and hands the resulting suggestions to the
    review dialog (see useVoiceToSuggestions for the pipeline itself). Always top-level — the
    sub-entry flavour lives in VoiceSubEntryDialog, reached from an entry's ⋯ menu. `disabled`
    covers the "no live session" case: the suggestions call always needs a real authenticated
    request. */
export function VoiceEntryButton({
  dateKey,
  disabled = false,
}: {
  dateKey: string;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const { phase, recorder, start, suggestions, clearSuggestions, failure, clearFailure } =
    useVoiceToSuggestions({
      dateKey,
    });

  const startRecording = () => {
    if (disabled) {
      toast.info(t('ai.signInRequiredForVoice'));
      return;
    }
    void start();
  };

  return (
    <>
      <RecorderButton
        recorder={recorder}
        busy={phase !== 'idle'}
        onStart={startRecording}
        label={t('ai.record')}
        dimmed={disabled}
      />
      <SuggestionReviewDialog
        open={suggestions !== null}
        entries={suggestions ?? []}
        dateKey={dateKey}
        onOpenChange={(open) => {
          if (!open) clearSuggestions();
        }}
      />
      <TranscriptFailureDialog failure={failure} onClose={clearFailure} />
    </>
  );
}
