"use client";

import { CheckIcon, Share2Icon } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "cn";

interface Props {
  /** The poll to share. The link is built from the current site's address. */
  pollId: string;
  /** The poll's question, offered as the share text. */
  title: string;
  size?: "default" | "lg";
  variant?: "default" | "outline";
  className?: string;
}

/**
 * Shares a poll's link: the phone's share sheet where there is one (most phones, some desktop
 * browsers), otherwise copies the link and says so.
 */
export function ShareButton({ pollId, title, size = "lg", variant = "outline", className }: Props) {
  const [copied, setCopied] = useState(false);
  /** The link, shown for copying by hand when the browser wouldn't copy it. */
  const [manualUrl, setManualUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2500);
    return () => clearTimeout(timer);
  }, [copied]);

  async function share() {
    setManualUrl(null);
    const url = new URL(`/polls/${pollId}`, window.location.origin).toString();
    const data = { title, text: title, url };
    if (typeof navigator.share === "function" && (navigator.canShare?.(data) ?? true)) {
      try {
        await navigator.share(data);
        return;
      } catch (e) {
        // The person closed the share sheet: nothing to do.
        if (e instanceof DOMException && e.name === "AbortError") return;
        // Anything else (e.g. not allowed here): fall back to copying.
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      setManualUrl(url);
    }
  }

  return (
    <div className={cn("flex flex-col gap-1", className)}>
      <Button size={size} variant={variant} onClick={share} className="w-full" data-testid="share-button">
        {copied ? <CheckIcon aria-hidden="true" data-icon="inline-start" /> : <Share2Icon aria-hidden="true" data-icon="inline-start" />}
        {copied ? "Link copied" : "Share"}
      </Button>
      <span aria-live="polite" className="sr-only">
        {copied ? "Link copied to the clipboard" : ""}
      </span>
      {manualUrl && (
        <p role="alert" className="text-sm font-medium">
          Couldn&apos;t copy automatically. Here&apos;s the link:{" "}
          <span className="font-mono break-all select-all">{manualUrl}</span>
        </p>
      )}
    </div>
  );
}
