import { useEffect, useState } from "react";
import { Bell, ExternalLink, Info, Sparkles, TriangleAlert, Trophy, type LucideIcon } from "lucide-react";
import { toast } from "sonner";
import PageHeader from "@/Components/PageHeader/PageHeader";
import ScrollPage from "@/Components/ScrollPage/ScrollPage";
import { Skeleton, SkeletonLine } from "@/Components/ui/skeleton";
import { Tooltip } from "@/Components/ui/tooltip";
import * as api from "@/lib/api";
import { describeNotification } from "@/lib/notifications";
import { cn } from "@/lib/utils";

const DAY_MS = 86_400_000;
const RELATIVE_DAYS = 5;
const ICONS: Record<string, LucideIcon> = {
  tournament_added: Trophy,
  announcement_info: Info,
  announcement_action: TriangleAlert,
  announcement_update: Sparkles,
};

const openLink = async (url: string) => {
  try {
    await api.openExternal(url);
  } catch {
    toast.error("Couldn't open the browser");
  }
};

const relative = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
const fullDate = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const plainDate = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" });
const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ["day", DAY_MS],
  ["hour", 3_600_000],
  ["minute", 60_000],
];

// Relative within the last 5 days, a plain date after that.
function when(date: Date) {
  const elapsed = date.getTime() - Date.now();
  if (-elapsed >= RELATIVE_DAYS * DAY_MS) return plainDate.format(date);
  const [unit, size] = UNITS.find(([, size]) => Math.abs(elapsed) >= size) ?? UNITS[UNITS.length - 1];
  return relative.format(Math.round(elapsed / size), unit);
}

function dayGroup(date: Date) {
  const days = (Date.now() - date.getTime()) / DAY_MS;
  if (days < 1) return "Today";
  if (days < 7) return "This week";
  return "Earlier";
}

function Notifications() {
  const [notifications, setNotifications] = useState<api.AppNotification[] | null>(null);
  const [failed, setFailed] = useState(false);

  // Unread ones keep their dot while the page is open, then are marked read on the site.
  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const list = await api.getNotifications();
        if (!active) return;
        setNotifications(list);
        const unread = list.filter((notification) => !notification.readAt).map(({ id }) => id);
        if (unread.length > 0) await api.markNotificationsRead(unread);
      } catch {
        if (!active) return;
        setFailed(true);
        toast.error("Could not load your notifications.");
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, []);

  const shown = (notifications ?? []).flatMap((notification) => {
    const text = describeNotification(notification);
    if (!text) return [];
    const date = new Date(notification.createdAt);
    return [{ notification, ...text, date, group: dayGroup(date), Icon: ICONS[notification.kind] ?? Bell }];
  });

  return (
    <ScrollPage>
      <div className="mx-auto flex max-w-[680px] flex-col gap-4">
        <PageHeader title="Notifications" />

        {notifications === null && !failed && (
          // Mirrors a loaded list: group heading, then rows with the same padding and line heights.
          <div aria-hidden="true">
            <SkeletonLine width="w-12" className="mb-1.5 text-caption" />
            {[0, 1, 2].map((key) => (
              <div key={key} className={cn("flex gap-3 py-3", key > 0 && "border-t border-line")}>
                <Skeleton className="mt-0.5 size-3.5 shrink-0" />
                <div className="min-w-0 flex-1">
                  <SkeletonLine width="w-48" className="text-ui" />
                  <SkeletonLine width="w-72" className="mt-0.5 text-xs" />
                </div>
              </div>
            ))}
          </div>
        )}

        {failed && <p className="rounded-lg bg-white/4 p-4 text-center text-ui text-ink-3 ring-1 ring-line">otmd.app did not answer. Open this page again in a moment.</p>}

        {notifications !== null && shown.length === 0 && (
          <div className="flex flex-col items-center gap-2 rounded-lg bg-white/4 px-4 py-10 text-center ring-1 ring-line">
            <Bell size={20} strokeWidth={1.75} className="text-ink-3" />
            <p className="text-ui font-medium text-ink">No notifications</p>
          </div>
        )}

        {shown.length > 0 && (
          <ul className="flex flex-col">
            {shown.map(({ notification, title, body, link, date, group, Icon }, index) => {
              const unread = !notification.readAt;
              const firstOfGroup = index === 0 || shown[index - 1].group !== group;
              return (
                <li key={notification.id}>
                  {firstOfGroup && <h3 className={cn("pb-1.5 text-caption font-semibold tracking-wide text-ink-3 uppercase", index > 0 && "pt-5")}>{group}</h3>}
                  <div className={cn("flex gap-3 py-3", !firstOfGroup && "border-t border-line")}>
                    <Icon size={14} strokeWidth={1.75} className={cn("mt-0.5 shrink-0", unread ? "text-accent" : "text-ink-3")} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline gap-2">
                        <p className={cn("min-w-0 truncate text-ui", unread ? "font-semibold text-ink" : "font-medium text-ink-2")}>{title}</p>
                        {unread && <span aria-label="Unread" className="size-1.5 shrink-0 -translate-y-px rounded-full bg-accent" />}
                        <Tooltip content={fullDate.format(date)}>
                          <time dateTime={notification.createdAt} className="ml-auto shrink-0 cursor-default text-caption tabular-nums text-ink-3">
                            {when(date)}
                          </time>
                        </Tooltip>
                      </div>
                      {body && <p className="mt-0.5 text-xs text-pretty text-ink-3">{body}</p>}
                      {link && (
                        <button
                          type="button"
                          onClick={() => void openLink(link)}
                          className={cn(
                            "mt-1.5 inline-flex items-center gap-1 text-xs font-medium transition-colors duration-150 ease-out",
                            notification.kind === "announcement_action" ? "text-accent hover:text-accent/80" : "text-ink-2 hover:text-ink"
                          )}
                        >
                          Open
                          <ExternalLink size={12} strokeWidth={1.75} aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </ScrollPage>
  );
}

export default Notifications;
