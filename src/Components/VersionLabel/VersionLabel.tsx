import { useEffect, useState } from "react";
import { ArrowDownToLine } from "lucide-react";
import { toast } from "sonner";
import { Tooltip } from "@/Components/ui/tooltip";
import * as api from "@/lib/api";

function VersionLabel({ version }: { version: string }) {
  const [update, setUpdate] = useState<api.AvailableUpdate | null>(null);

  useEffect(() => {
    let active = true;
    const load = async () => {
      const found = await api.availableUpdate();
      if (active) setUpdate(found);
    };
    void load();
    return () => {
      active = false;
    };
  }, []);

  const apply = async (found: api.AvailableUpdate) => {
    try {
      await api.applyUpdate(found);
    } catch {
      toast.error(found.portable ? "Could not open the browser." : "The update could not be started. Try again later.");
    }
  };

  // One fixed-height row: the update button takes the version's place instead of pushing the buttons above it.
  return (
    <div className="h-7 px-2 mb-2.5">
      {update ? (
        <Tooltip
          content={`You have v${version}. ${update.portable ? "Opens the GitHub release page to download the new portable zip." : "Downloads and installs the update, then restarts o!TMD."}`}
        >
          <button
            type="button"
            onClick={() => void apply(update)}
            className="update-button relative flex h-full w-full items-center justify-center gap-1.5 rounded-md text-caption font-medium text-accent outline-none transition-transform duration-150 ease-out focus-visible:ring-2 focus-visible:ring-accent/60 active:scale-[0.97]"
          >
            <span aria-hidden className="update-border" />
            <ArrowDownToLine size={12} strokeWidth={2.25} className="relative" />
            <span className="relative tabular-nums">Update to v{update.version}</span>
          </button>
        </Tooltip>
      ) : (
        <div className="flex h-full items-end px-2 text-caption text-ink-3 tabular-nums">v{version}</div>
      )}
    </div>
  );
}

export default VersionLabel;
