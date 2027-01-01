import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { useSettings } from '@/api/hooks';
import { RecorderButton } from '@/components/ai/RecorderButton';
import { useSyncStatus } from '@/db/useSyncStatus';
import { useVoiceRecorder } from '@/hooks/useVoiceRecorder';
import { ApiError } from '@/lib/apiClient';
import { useSession } from '@/lib/authClient';
import { notifyError } from '@/lib/notify';
import { transcribeAudio } from '@/lib/transcribe';

/**
 * A mic that hands back the words as they were said — the composer's recorder without the step
 * that turns a transcript into entries. Shown under the same conditions as the composer's: a Groq
 * key to transcribe with, and a server that can be reached.
 */
export function VoiceTextButton({ onText }: { onText: (text: string) => void }) {
  const { t } = useTranslation();
  const { data: settings } = useSettings();
  const { data: session } = useSession();
  const { blocker } = useSyncStatus();
  const [transcribing, setTranscribing] = useState(false);

  const fail = (err: unknown) =>
    notifyError(t(err instanceof ApiError ? err.code : 'errors.unknown'));

  const transcribe = async (blob: Blob | null) => {
    if (!blob) return;
    setTranscribing(true);
    try {
      const text = await transcribeAudio(blob);
      if (text) onText(text);
      else notifyError(t('plugins.takeaway.nothingHeard'));
    } catch (err) {
      fail(err);
    } finally {
      setTranscribing(false);
    }
  };
  const recorder = useVoiceRecorder({ onStop: (blob) => void transcribe(blob) });

  // Losing the connection hides the mic, but not a recording already under way.
  const available = !!settings?.hasGroqKey && !blocker;
  if (!available && !recorder.recording && !transcribing) return null;

  const signedIn = !!session?.user;
  return (
    <RecorderButton
      recorder={recorder}
      busy={transcribing}
      onStart={() => {
        if (signedIn) recorder.start().catch(fail);
        else toast.info(t('ai.signInRequiredForVoice'));
      }}
      label={t('plugins.takeaway.record')}
      dimmed={!signedIn}
    />
  );
}
