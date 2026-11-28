import { useCallback, useEffect, useRef } from "react";
import type { Snapshot } from "../../application/model.js";
import type { Client } from "../../client/contracts.js";
import { useVoiceInput, type UseVoiceInputResult } from "../composer/use-voice-input.js";
import { projectMessageClipboardText } from "../conversation/content.js";
import { useSpeechPlayback } from "../conversation/speech-playback.js";

/**
 * Coordinates composer voice dictation and optional auto-speak-after-voice-input.
 * Binds each recording to the draft key active when recording starts so switching
 * conversations while transcribing never pastes text into another session.
 */
export function useVoiceAndSpeech({
  client,
  snapshot,
  draftKey,
  onAppendTranscript,
}: {
  readonly client: Client;
  readonly snapshot: Snapshot | undefined;
  readonly draftKey: string;
  readonly onAppendTranscript: (targetDraftKey: string, text: string) => void;
}): {
  readonly voiceInput: UseVoiceInputResult;
  readonly markVoiceSubmit: (conversation: Snapshot["conversation"]) => void;
} {
  const speech = useSpeechPlayback();
  const voiceAuthoredDraftRef = useRef<string | undefined>(undefined);
  const recordingDraftKeyRef = useRef<string | undefined>(undefined);
  const pendingAutoSpeakRef = useRef<
    { readonly sessionId?: string; readonly previousRowId?: string } | undefined
  >(undefined);

  const draftKeyRef = useRef(draftKey);
  draftKeyRef.current = draftKey;
  const onAppendRef = useRef(onAppendTranscript);
  onAppendRef.current = onAppendTranscript;

  const voiceLanguage =
    typeof document === "undefined" ? undefined : document.documentElement.lang || undefined;

  const rawVoiceInput = useVoiceInput({
    client,
    ...(voiceLanguage === undefined ? {} : { language: voiceLanguage }),
    onTranscript: (text) => {
      const originKey = recordingDraftKeyRef.current ?? draftKeyRef.current;
      recordingDraftKeyRef.current = undefined;
      voiceAuthoredDraftRef.current = originKey;
      onAppendRef.current(originKey, text);
    },
  });

  const startVoice = useCallback(async () => {
    recordingDraftKeyRef.current = draftKeyRef.current;
    await rawVoiceInput.start();
  }, [rawVoiceInput.start]);

  const cancelVoice = useCallback(() => {
    recordingDraftKeyRef.current = undefined;
    rawVoiceInput.cancel();
  }, [rawVoiceInput.cancel]);

  useEffect(() => {
    if (rawVoiceInput.state === "recording") {
      speech?.stop();
    }
  }, [rawVoiceInput.state, speech]);

  const observedConversation = snapshot?.conversation;
  useEffect(() => {
    const pending = pendingAutoSpeakRef.current;
    if (
      pending === undefined ||
      !speech?.autoSpeakAfterVoiceInput ||
      observedConversation === undefined
    ) {
      return;
    }
    if (pending.sessionId !== undefined && observedConversation.sessionId !== pending.sessionId) {
      pendingAutoSpeakRef.current = undefined;
      return;
    }
    if (["running", "queued", "waiting", "cancel_requested"].includes(observedConversation.state)) {
      return;
    }
    const lastCompletedAssistant = [...observedConversation.historyRows]
      .reverse()
      .find(
        (row) =>
          row.role === "assistant" &&
          (row.status === "completed" || row.status === "succeeded"),
      );
    if (lastCompletedAssistant === undefined || lastCompletedAssistant.id === pending.previousRowId) {
      return;
    }
    const text = projectMessageClipboardText(lastCompletedAssistant);
    pendingAutoSpeakRef.current = undefined;
    if (text && text.trim().length > 0) {
      speech.speak(lastCompletedAssistant.id, text);
    }
  }, [
    observedConversation?.sessionId,
    observedConversation?.state,
    observedConversation?.historyRows,
    speech,
  ]);

  const markVoiceSubmit = useCallback((conversation: Snapshot["conversation"]) => {
    if (voiceAuthoredDraftRef.current !== draftKeyRef.current) return;
    voiceAuthoredDraftRef.current = undefined;
    const latestAssistant = [...conversation.historyRows]
      .reverse()
      .find((row) => row.role === "assistant");
    pendingAutoSpeakRef.current = {
      ...(conversation.sessionId === undefined ? {} : { sessionId: conversation.sessionId }),
      ...(latestAssistant === undefined ? {} : { previousRowId: latestAssistant.id }),
    };
  }, []);

  return {
    voiceInput: {
      ...rawVoiceInput,
      start: startVoice,
      cancel: cancelVoice,
    },
    markVoiceSubmit,
  };
}
