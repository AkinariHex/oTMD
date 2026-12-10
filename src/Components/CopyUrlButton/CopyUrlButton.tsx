import { useEffect, useState } from "react";
import { Check, Copy } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/Components/ui/button";
import { cn } from "@/lib/utils";

const COPIED_MS = 1500;
const ICON = "col-start-1 row-start-1";
// Scale and blur bridge the two icons, so the swap reads as one icon changing instead of two overlapping.
const SWAP = "transition-[opacity,transform,filter] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)]";
const HIDDEN = "scale-50 opacity-0 blur-[2px]";

function CopyUrlButton({ url, label, className }: { url: string; label: string; className?: string }) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copied]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      toast.error("Could not copy the URL");
    }
  };

  return (
    <Button onClick={copy} className={className}>
      <span className="grid">
        <Copy size={14} strokeWidth={1.75} className={cn(ICON, SWAP, copied && HIDDEN)} />
        <Check size={14} strokeWidth={1.75} className={cn(ICON, SWAP, !copied && HIDDEN)} />
      </span>
      {/* Both labels share one cell, so the button keeps the wider one's width and never resizes. */}
      <span className="grid justify-items-center">
        <span className={cn("col-start-1 row-start-1", copied && "invisible")}>{label}</span>
        <span className={cn("col-start-1 row-start-1", !copied && "invisible")}>Copied</span>
      </span>
    </Button>
  );
}

export default CopyUrlButton;
