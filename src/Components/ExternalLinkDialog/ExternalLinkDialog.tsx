import { useEffect, useRef, useState } from "react";
import { ExternalLink } from "lucide-react";
import { Dialog } from "radix-ui";
import { Button } from "@/Components/ui/button";
import { setExternalLinkPrompt } from "@/lib/externalLink";

// The domain stands out, so a look-alike link is easy to spot.
function UrlText({ url }: { url: string }) {
  const match = /^(https?:\/\/)([^/?#]+)(.*)$/.exec(url);
  if (!match) return url;
  const [, scheme, host, rest] = match;
  return (
    <>
      {scheme}
      <span className="font-semibold text-ink">{host}</span>
      {rest}
    </>
  );
}

// Every link that leaves the app asks first, like Discord does.
function ExternalLinkDialog() {
  const [url, setUrl] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const answer = useRef<((confirmed: boolean) => void) | null>(null);

  const settle = (confirmed: boolean) => {
    answer.current?.(confirmed);
    answer.current = null;
    setOpen(false);
  };

  useEffect(() => {
    setExternalLinkPrompt(
      (next) =>
        new Promise<boolean>((resolve) => {
          answer.current?.(false);
          answer.current = resolve;
          setUrl(next);
          setOpen(true);
        })
    );
    return () => setExternalLinkPrompt(null);
  }, []);

  return (
    <Dialog.Root open={open} onOpenChange={(next) => !next && settle(false)}>
      <Dialog.Portal>
        <Dialog.Overlay className="dialog-overlay fixed inset-0 z-50 bg-black/60" />
        <Dialog.Content className="dialog-content fixed top-1/2 left-1/2 z-50 flex w-[min(28rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 flex-col gap-4 rounded-xl bg-raised p-5 shadow-xl ring-1 ring-line outline-none">
          <div className="flex flex-col gap-1.5">
            <Dialog.Title className="flex items-center gap-2 text-ui font-semibold text-ink">
              <ExternalLink size={16} strokeWidth={1.75} aria-hidden="true" className="text-ink-3" />
              Leaving o!TMD
            </Dialog.Title>
            <Dialog.Description className="text-xs text-ink-3">This link will open in your default browser:</Dialog.Description>
          </div>
          <p className="text-ui break-all text-ink-3 select-text">
            <UrlText url={url ?? ""} />
          </p>
          <div className="flex justify-end gap-2">
            <Button onClick={() => settle(false)}>Cancel</Button>
            <Button tone="primary" onClick={() => settle(true)}>
              Open link
            </Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export default ExternalLinkDialog;
