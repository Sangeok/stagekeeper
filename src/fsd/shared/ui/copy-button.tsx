"use client";

import { useRef, useState, type ReactElement } from "react";

import { captureInstallCopy } from "../lib/usage-observation";
import { Button, type ButtonSize, type ButtonVariant } from "./button";

export function CopyButton({
  text,
  variant = "quiet",
  size = "sm",
  className,
  installCommand,
}: {
  text: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  className?: string;
  installCommand?: boolean;
}): ReactElement {
  const [copiedText, setCopiedText] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const writing = useRef(false);
  return (
    <Button
      variant={variant}
      size={size}
      className={className}
      disabled={pending}
      onClick={async () => {
        if (writing.current) return;
        writing.current = true;
        setPending(true);
        const clickedText = text;
        const reportCopy = installCommand ? captureInstallCopy() : undefined;
        try {
          await navigator.clipboard.writeText(clickedText);
          setCopiedText(clickedText);
          reportCopy?.();
        } catch (error) {
          setCopiedText(null);
          console.error("clipboard write failed", error);
        } finally {
          writing.current = false;
          setPending(false);
        }
      }}
    >
      {copiedText === text ? "Copied" : "Copy"}
    </Button>
  );
}
