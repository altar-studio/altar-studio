import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/misc";

export default function App() {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-4">
      <div className="font-display text-3xl font-semibold tracking-tight">Altar Studio</div>
      <div className="flex gap-2">
        <Badge variant="live">Live</Badge>
        <Badge variant="preview">Preview</Badge>
        <Badge>Staged</Badge>
      </div>
      <Button>Get started</Button>
    </div>
  );
}
