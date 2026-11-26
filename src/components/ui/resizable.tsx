import * as React from "react";
import { Group, Panel, Separator } from "react-resizable-panels";
import { cn } from "@/lib/utils";

export function ResizableGroup({ className, ...props }: React.ComponentProps<typeof Group>) {
  return <Group className={cn("flex h-full w-full aria-[orientation=vertical]:flex-col", className)} {...props} />;
}

export function ResizablePanel({ className, ...props }: React.ComponentProps<typeof Panel>) {
  return <Panel className={cn("min-h-0 min-w-0", className)} {...props} />;
}

export function ResizableHandle({ className, ...props }: React.ComponentProps<typeof Separator>) {
  return (
    <Separator
      className={cn(
        "group relative flex shrink-0 items-center justify-center bg-transparent outline-none",
        "aria-[orientation=vertical]:w-1.5 aria-[orientation=horizontal]:h-1.5",
        "after:absolute after:rounded-full after:bg-transparent after:transition-colors hover:after:bg-primary/60 data-[separator=active]:after:bg-primary",
        "aria-[orientation=vertical]:after:inset-y-2 aria-[orientation=vertical]:after:w-0.5 aria-[orientation=horizontal]:after:inset-x-2 aria-[orientation=horizontal]:after:h-0.5",
        className,
      )}
      {...props}
    />
  );
}
