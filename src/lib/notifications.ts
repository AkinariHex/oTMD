import type { AppNotification } from "@/lib/api";

type NotificationText = { title: string; body: string; link?: string };

const ANNOUNCEMENTS = new Set(["announcement_info", "announcement_action", "announcement_update"]);

// Kinds the app knows how to show; anything newer stays hidden until the app is updated.
export function describeNotification({ kind, acronym, name, title, body, link }: AppNotification): NotificationText | null {
  if (kind === "tournament_added") {
    return {
      title: `${acronym} is now on o!TMD`,
      body: `${name}, the tournament you proposed, was added. Its multipliers now apply automatically.`,
    };
  }
  if (ANNOUNCEMENTS.has(kind) && title) {
    // Only https links leave the app, whatever the site sends.
    return { title, body, link: link?.startsWith("https://") ? link : undefined };
  }
  return null;
}
