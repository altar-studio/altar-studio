import type { PresentationSubtype } from "@/lib/types";
import { useUI } from "@/state/ui";
import { SongEditor } from "./SongEditor";
import { PresentationEditor } from "./PresentationEditor";
import { ThemeEditor } from "./ThemeEditor";
import { BreakerEditor } from "./BreakerEditor";
import { LowerThirdEditor } from "./LowerThirdEditor";
import { FeedEditor } from "./FeedEditor";
import { ItemEditor } from "./ItemEditor";
import { DeckEditor } from "./DeckEditor";

export function EditorHost() {
  const editor = useUI((s) => s.editor);
  const close = () => useUI.getState().openEditor(null);
  if (!editor) return null;
  const key = `${editor.kind}:${editor.id ?? editor.itemId ?? "new"}:${editor.subtype ?? ""}`;
  switch (editor.kind) {
    case "song":
      return <SongEditor key={key} id={editor.id} onClose={close} />;
    case "presentation":
      return <PresentationEditor key={key} id={editor.id} subtype={editor.subtype as PresentationSubtype} onClose={close} />;
    case "theme":
      return <ThemeEditor key={key} id={editor.id} subtype={editor.subtype} onClose={close} />;
    case "breaker":
      return <BreakerEditor key={key} id={editor.id} onClose={close} />;
    case "lowerthird":
      return <LowerThirdEditor key={key} id={editor.id} subtype={editor.subtype} onClose={close} />;
    case "feed":
      return <FeedEditor key={key} id={editor.id} subtype={editor.subtype} onClose={close} />;
    case "deck":
      return editor.id ? <DeckEditor key={key} id={editor.id} onClose={close} /> : null;
    case "scheduleItem":
      return editor.itemId ? <ItemEditor key={key} itemId={editor.itemId} onClose={close} /> : null;
  }
  return null;
}
