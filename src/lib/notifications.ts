import type { AppNotification } from "@/lib/api";

// Kinds the app knows how to show; anything newer stays hidden until the app is updated.
export function describeNotification({ kind, acronym, name }: AppNotification): { title: string; body: string } | null {
  if (kind === "tournament_added") {
    return {
      title: `${acronym} is now on o!TMD`,
      body: `${name}, the tournament you proposed, was added. Its multipliers now apply automatically.`,
    };
  }
  return null;
}
