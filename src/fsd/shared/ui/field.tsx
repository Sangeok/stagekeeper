import type { ComponentProps, ReactNode, TextareaHTMLAttributes } from "react";

import { cn } from "@/fsd/shared/lib/class-name";

const CONTROL_CLASS =
  "rounded-md border border-edge bg-paper px-2.5 py-[7px] text-sm leading-5 text-ink disabled:opacity-50";
const INPUT_CLASS = cn(CONTROL_CLASS, "w-full placeholder:text-quiet");

export function Input({ className, ...rest }: ComponentProps<"input">) {
  return <input className={cn(INPUT_CLASS, className)} {...rest} />;
}

export function Textarea({ className, ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={cn(INPUT_CLASS, className)} {...rest} />;
}

export function Select({ className, ...rest }: ComponentProps<"select">) {
  return <select className={cn(CONTROL_CLASS, className)} {...rest} />;
}

export function Field({
  label,
  optional = false,
  hint,
  children,
  className,
}: {
  label: ReactNode;
  optional?: boolean;
  hint?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <label className={cn("flex flex-col gap-1", className)}>
      <span className="text-sm font-medium">
        {label}
        {optional ? <span className="ml-1.5 text-xs font-normal text-quiet">optional</span> : null}
      </span>
      {children}
      {hint ? <span className="text-xs text-quiet">{hint}</span> : null}
    </label>
  );
}
