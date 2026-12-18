import * as React from "react";
import { DropdownMenu as DM, ContextMenu as CM, Select as SelectPrimitive } from "radix-ui";
import { CheckIcon, ChevronDownIcon, ChevronRightIcon } from "lucide-react";
import { cn } from "@/lib/utils";

const contentClass =
  "z-50 min-w-[10rem] overflow-hidden rounded-lg border border-hairline-strong bg-popover p-1 text-popover-foreground shadow-xl shadow-black/40 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95";
const itemClass =
  "relative flex cursor-default items-center gap-2 rounded-md px-2 py-1.5 text-[12.5px] outline-none select-none data-[highlighted]:bg-primary data-[highlighted]:text-white data-[disabled]:pointer-events-none data-[disabled]:opacity-45 data-[variant=destructive]:text-danger-soft data-[variant=destructive]:data-[highlighted]:bg-destructive data-[variant=destructive]:data-[highlighted]:text-white [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-3.5";

/* ================= Dropdown ================= */
export const DropdownMenu = DM.Root;
export const DropdownMenuTrigger = DM.Trigger;
export const DropdownMenuSub = DM.Sub;

export function DropdownMenuContent({ className, sideOffset = 4, ...props }: React.ComponentProps<typeof DM.Content>) {
  return (
    <DM.Portal>
      <DM.Content sideOffset={sideOffset} className={cn(contentClass, className)} {...props} />
    </DM.Portal>
  );
}
export function DropdownMenuItem({
  className,
  variant,
  shortcut,
  children,
  ...props
}: React.ComponentProps<typeof DM.Item> & { variant?: "destructive"; shortcut?: string }) {
  return (
    <DM.Item data-variant={variant} className={cn(itemClass, className)} {...props}>
      {children}
      {shortcut && <span className="ml-auto pl-4 font-mono text-[10.5px] opacity-60">{shortcut}</span>}
    </DM.Item>
  );
}
export function DropdownMenuCheckboxItem({ className, children, ...props }: React.ComponentProps<typeof DM.CheckboxItem>) {
  return (
    <DM.CheckboxItem className={cn(itemClass, "pl-7", className)} {...props}>
      <span className="absolute left-2 flex size-3.5 items-center justify-center">
        <DM.ItemIndicator>
          <CheckIcon className="size-3.5" />
        </DM.ItemIndicator>
      </span>
      {children}
    </DM.CheckboxItem>
  );
}
export function DropdownMenuLabel({ className, ...props }: React.ComponentProps<typeof DM.Label>) {
  return <DM.Label className={cn("px-2 py-1 text-[10.5px] font-semibold tracking-wider text-muted-foreground uppercase", className)} {...props} />;
}
export function DropdownMenuSeparator({ className, ...props }: React.ComponentProps<typeof DM.Separator>) {
  return <DM.Separator className={cn("-mx-1 my-1 h-px bg-hairline", className)} {...props} />;
}
export function DropdownMenuSubTrigger({ className, children, ...props }: React.ComponentProps<typeof DM.SubTrigger>) {
  return (
    <DM.SubTrigger className={cn(itemClass, "data-[state=open]:bg-accent", className)} {...props}>
      {children}
      <ChevronRightIcon className="ml-auto" />
    </DM.SubTrigger>
  );
}
export function DropdownMenuSubContent({ className, ...props }: React.ComponentProps<typeof DM.SubContent>) {
  return (
    <DM.Portal>
      <DM.SubContent className={cn(contentClass, className)} {...props} />
    </DM.Portal>
  );
}

/* ================= Context menu ================= */
export const ContextMenu = CM.Root;
export const ContextMenuTrigger = CM.Trigger;
export function ContextMenuContent({ className, ...props }: React.ComponentProps<typeof CM.Content>) {
  return (
    <CM.Portal>
      <CM.Content className={cn(contentClass, className)} {...props} />
    </CM.Portal>
  );
}
export function ContextMenuItem({
  className,
  variant,
  shortcut,
  children,
  ...props
}: React.ComponentProps<typeof CM.Item> & { variant?: "destructive"; shortcut?: string }) {
  return (
    <CM.Item data-variant={variant} className={cn(itemClass, className)} {...props}>
      {children}
      {shortcut && <span className="ml-auto pl-4 font-mono text-[10.5px] opacity-60">{shortcut}</span>}
    </CM.Item>
  );
}
export const ContextMenuSub = CM.Sub;
export function ContextMenuSubTrigger({ className, children, ...props }: React.ComponentProps<typeof CM.SubTrigger>) {
  return (
    <CM.SubTrigger className={cn(itemClass, "data-[state=open]:bg-accent", className)} {...props}>
      {children}
      <ChevronRightIcon className="ml-auto" />
    </CM.SubTrigger>
  );
}
export function ContextMenuSubContent({ className, ...props }: React.ComponentProps<typeof CM.SubContent>) {
  return (
    <CM.Portal>
      <CM.SubContent className={cn(contentClass, className)} {...props} />
    </CM.Portal>
  );
}
export function ContextMenuSeparator({ className, ...props }: React.ComponentProps<typeof CM.Separator>) {
  return <CM.Separator className={cn("-mx-1 my-1 h-px bg-hairline", className)} {...props} />;
}
export function ContextMenuLabel({ className, ...props }: React.ComponentProps<typeof CM.Label>) {
  return <CM.Label className={cn("px-2 py-1 text-[10.5px] font-semibold tracking-wider text-muted-foreground uppercase", className)} {...props} />;
}

/* ================= Select ================= */
export const Select = SelectPrimitive.Root;
/** Long option labels end in an ellipsis instead of spilling out of the trigger. */
export function SelectValue({ className, ...props }: React.ComponentProps<typeof SelectPrimitive.Value> & { className?: string }) {
  // Radix ignores className on Value, so the truncation lives on a wrapper.
  return (
    <span data-slot="select-value" className={cn("min-w-0 flex-1 truncate text-left", className)}>
      <SelectPrimitive.Value {...props} />
    </span>
  );
}
export const SelectGroup = SelectPrimitive.Group;

export function SelectTrigger({
  className,
  size = "default",
  children,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Trigger> & { size?: "sm" | "default" }) {
  return (
    <SelectPrimitive.Trigger
      data-size={size}
      className={cn(
        "flex w-full items-center justify-between gap-2 rounded-md border border-input bg-panel-sunken/60 px-2.5 text-[13px] whitespace-nowrap shadow-xs transition-[color,box-shadow] outline-none focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/30 disabled:cursor-not-allowed disabled:opacity-50 data-[placeholder]:text-muted-foreground data-[size=default]:h-8 data-[size=sm]:h-7 data-[size=sm]:text-xs min-w-0 overflow-hidden [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-3.5",
        className,
      )}
      {...props}
    >
      {children}
      <SelectPrimitive.Icon asChild>
        <ChevronDownIcon className="size-3.5 opacity-60" />
      </SelectPrimitive.Icon>
    </SelectPrimitive.Trigger>
  );
}

export function SelectContent({ className, children, position = "popper", ...props }: React.ComponentProps<typeof SelectPrimitive.Content>) {
  return (
    <SelectPrimitive.Portal>
      <SelectPrimitive.Content
        position={position}
        className={cn(
          contentClass,
          "relative max-h-(--radix-select-content-available-height) origin-(--radix-select-content-transform-origin) overflow-x-hidden overflow-y-auto",
          position === "popper" && "w-full min-w-(--radix-select-trigger-width) data-[side=bottom]:translate-y-1 data-[side=top]:-translate-y-1",
          className,
        )}
        {...props}
      >
        <SelectPrimitive.Viewport className="p-0">{children}</SelectPrimitive.Viewport>
      </SelectPrimitive.Content>
    </SelectPrimitive.Portal>
  );
}

export function SelectItem({ className, children, ...props }: React.ComponentProps<typeof SelectPrimitive.Item>) {
  return (
    <SelectPrimitive.Item className={cn(itemClass, "pr-7", className)} {...props}>
      <span className="absolute right-2 flex size-3.5 items-center justify-center">
        <SelectPrimitive.ItemIndicator>
          <CheckIcon className="size-3.5" />
        </SelectPrimitive.ItemIndicator>
      </span>
      <SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>
    </SelectPrimitive.Item>
  );
}

export function SelectLabel({ className, ...props }: React.ComponentProps<typeof SelectPrimitive.Label>) {
  return <SelectPrimitive.Label className={cn("px-2 py-1 text-[10.5px] font-semibold tracking-wider text-muted-foreground uppercase", className)} {...props} />;
}

/** Compact select for simple string options. */
export function SimpleSelect<T extends string>({
  value,
  onChange,
  options,
  size = "sm",
  className,
  placeholder,
  disabled,
}: {
  value: T | undefined;
  onChange: (v: T) => void;
  options: { value: T; label: React.ReactNode }[];
  size?: "sm" | "default";
  className?: string;
  placeholder?: string;
  disabled?: boolean;
}) {
  return (
    <Select value={value ?? ""} onValueChange={(v) => onChange(v as T)} disabled={disabled}>
      <SelectTrigger size={size} className={className}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
