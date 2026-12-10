import type { ReactNode } from "react";
import { RadioGroup } from "radix-ui";
import { cn } from "@/lib/utils";

// Radix gives the group arrow-key movement and a single Tab stop on the selected card.
function SelectCardGroup({ label, value, onChange, className, children }: { label: string; value: string; onChange: (value: string) => void; className?: string; children: ReactNode }) {
  return (
    <RadioGroup.Root aria-label={label} value={value} onValueChange={onChange} loop className={className}>
      {children}
    </RadioGroup.Root>
  );
}

function SelectCard({ value, disabled = false, className, children }: { value: string; disabled?: boolean; className?: string; children: ReactNode }) {
  return (
    <RadioGroup.Item
      value={value}
      disabled={disabled}
      className={cn(
        "relative rounded-lg bg-white/4 p-2 text-left ring-1 ring-line transition-[background-color,box-shadow,transform] duration-150 ease-out outline-none hover:bg-white/7 focus-visible:ring-2 focus-visible:ring-accent/60 active:scale-[0.98] disabled:pointer-events-none disabled:opacity-50 data-[state=checked]:bg-accent/10 data-[state=checked]:ring-2 data-[state=checked]:ring-accent",
        className
      )}
    >
      {children}
    </RadioGroup.Item>
  );
}

export { SelectCard, SelectCardGroup };
