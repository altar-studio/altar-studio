/* Library: full-height resource management with a slide preview of the selected resource. */
import { ResizableGroup, ResizableHandle, ResizablePanel } from "@/components/ui/resizable";
import { ResourceBand } from "./ResourceBand";
import { MainView } from "../present/MainView";

export function LibraryPage() {
  return (
    <div className="h-full p-1.5">
      <ResizableGroup orientation="horizontal" id="library-h">
        <ResizablePanel defaultSize="58" minSize="35">
          <ResourceBand />
        </ResizablePanel>
        <ResizableHandle />
        <ResizablePanel defaultSize="42" minSize="25">
          <MainView />
        </ResizablePanel>
      </ResizableGroup>
    </div>
  );
}
