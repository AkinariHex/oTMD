import { useEffect, useState } from "react";
import { Bell, Trophy } from "lucide-react";
import { toast } from "sonner";
import PageHeader from "@/Components/PageHeader/PageHeader";
import ScrollPage from "@/Components/ScrollPage/ScrollPage";
import { Skeleton } from "@/Components/ui/skeleton";
import * as api from "@/lib/api";
import { describeNotification } from "@/lib/notifications";
import { cn } from "@/lib/utils";

const relative = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ["day", 86_400_000],
  ["hour", 3_600_000],
  ["minute", 60_000],
];

function timeAgo(date: string) {
  const elapsed = new Date(date).getTime() - Date.now();
  const [unit, size] = UNITS.find(([, size]) => Math.abs(elapsed) >= size) ?? UNITS[UNITS.length - 1];
  return relative.format(Math.round(elapsed / size), unit);
}

function Notifications() {
  const [notifications, setNotifications] = useState<api.AppNotification[] | null>(null);
  const [failed, setFailed] = useState(false);

  // Unread ones keep their "New" mark while the page is open, then are marked read on the site.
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
    return text ? [{ notification, ...text }] : [];
  });

  return (
    <ScrollPage>
      <div className="mx-auto flex max-w-[680px] flex-col gap-4">
        <PageHeader title="Notifications" description="Updates from otmd.app, kept for 30 days." />

        {notifications === null && !failed && (
          <div className="flex flex-col gap-2">
            {[0, 1, 2].map((key) => (
              <Skeleton key={key} className="h-[68px] w-full rounded-lg" />
            ))}
          </div>
        )}

        {failed && <p className="rounded-lg bg-white/4 p-4 text-center text-ui text-ink-3 ring-1 ring-line">otmd.app did not answer. Open this page again in a moment.</p>}

        {notifications !== null && shown.length === 0 && (
          <div className="flex flex-col items-center gap-2 rounded-lg bg-white/4 px-4 py-10 text-center ring-1 ring-line">
            <Bell size={20} strokeWidth={1.75} className="text-ink-3" />
            <p className="text-ui font-medium text-ink">No notifications</p>
            <p className="max-w-[320px] text-xs text-ink-3">When a tournament you proposed is added to o!TMD, you will see it here.</p>
          </div>
        )}

        {shown.length > 0 && (
          <ul className="flex flex-col gap-2">
            {shown.map(({ notification, title, body }) => (
              <li key={notification.id} className={cn("flex gap-3 rounded-lg p-3 ring-1 ring-line", notification.readAt ? "bg-white/2" : "bg-white/5")}>
                <span className="grid size-8 shrink-0 place-items-center rounded-full bg-accent/15 text-accent">
                  <Trophy size={15} strokeWidth={1.75} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <p className="truncate text-ui font-medium text-ink">{title}</p>
                    {!notification.readAt && <span className="shrink-0 rounded-full bg-accent px-1.5 text-caption font-semibold text-on-accent">New</span>}
                    <time dateTime={notification.createdAt} className="ml-auto shrink-0 text-caption tabular-nums text-ink-3">
                      {timeAgo(notification.createdAt)}
                    </time>
                  </div>
                  <p className="mt-0.5 text-xs text-ink-2">{body}</p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </ScrollPage>
  );
}

export default Notifications;
