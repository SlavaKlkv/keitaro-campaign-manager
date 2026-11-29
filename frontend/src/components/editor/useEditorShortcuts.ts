import { useEffect, useRef } from "react";
import type { CampaignStreamsResponse } from "../../types";
import { isStreamDraftDirty } from "../../utils/weights";
import type { StreamState } from "./types";
interface Params {
  streamsData: CampaignStreamsResponse | null;
  streamStates: Record<number, StreamState>;
  push: (streamId: number) => Promise<void>;
  cancel: (streamId: number) => void;
}
export function useEditorShortcuts({
  streamsData,
  streamStates,
  push: handlePushToKt,
  cancel: handleCancelDraft,
}: Params) {
  // Актуальные значения через ref: слушатель keydown один раз, без перерегистрации на каждый рендер
  const hotkeysRef = useRef({
    streamsData,
    streamStates,
    push: handlePushToKt,
    cancel: handleCancelDraft,
  });
  hotkeysRef.current = {
    streamsData,
    streamStates,
    push: handlePushToKt,
    cancel: handleCancelDraft,
  };

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const {
        streamsData: data,
        streamStates: states,
        push,
        cancel,
      } = hotkeysRef.current;
      const isSave =
        (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s";
      if (isSave) {
        const dirtyStream = data?.streams.find((stream) => {
          const st = states[stream.id];
          if (!st || stream.schema !== "landings") return false;
          const activeSum = st.draft
            .filter((o) => !o.removed)
            .reduce((acc, o) => acc + o.share, 0);
          return (
            isStreamDraftDirty(st.draft, st.baseline) &&
            !st.pushing &&
            !st.validationError &&
            activeSum === 100
          );
        });
        if (dirtyStream) {
          event.preventDefault();
          void push(dirtyStream.id);
        }
        return;
      }

      if (event.key === "Escape") {
        const dirtyStreams =
          data?.streams.filter((stream) => {
            const st = states[stream.id];
            return (
              st && !st.pushing && isStreamDraftDirty(st.draft, st.baseline)
            );
          }) ?? [];
        if (dirtyStreams.length > 0) {
          event.preventDefault();
          for (const stream of dirtyStreams) {
            cancel(stream.id);
          }
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);
}
