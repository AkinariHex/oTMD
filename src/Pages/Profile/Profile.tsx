import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowRight, LogOut } from "lucide-react";
import { toast } from "sonner";
import Avatar from "@/Components/Avatar/Avatar";
import MatchStats from "@/Components/MatchStats/MatchStats";
import RankedTier from "@/Components/RankedTier/RankedTier";
import RecentMatches from "@/Components/RecentMatches/RecentMatches";
import SupporterChip from "@/Components/SupporterChip/SupporterChip";
import { Skeleton, SkeletonLine } from "@/Components/ui/skeleton";
import { Tooltip } from "@/Components/ui/tooltip";
import * as api from "@/lib/api";
import { dashboardFadeIn, dashboardFadeStart, markDashboardSeen } from "@/lib/motion";
import { cached, remember } from "@/lib/sessionCache";
import { cn } from "@/lib/utils";

const FLAGS_URL = "https://raw.githubusercontent.com/ppy/osu-resources/master/osu.Game.Resources/Textures/Flags";
const numbers = new Intl.NumberFormat("en-US");

// The site status takes the Saved matches tile's place, so no banner pushes the list down when the dashboard lands.
const SITE_STATUS: Record<Exclude<api.DashboardData["siteStatus"], "ok">, { value: string; detail: string; settings: boolean }> = {
  noKey: { value: "No API key", detail: "Add it in Settings", settings: true },
  invalidKey: { value: "Invalid key", detail: "Check it in Settings", settings: true },
  unavailable: { value: "Unavailable", detail: "Try again in a moment", settings: false },
};

const DASHBOARD_KEY = "dashboard";
type DashboardCache = { data: api.DashboardData; status: api.RankedStatus };

const percentOf = (part: number, total: number): string => (total > 0 ? `${Math.round((part / total) * 100)}%` : "-");

function StatTile({ label, value, detail, loading }: { label: string; value: string; detail: string; loading: boolean }) {
  return (
    <div className="rounded-lg bg-white/4 p-3 ring-1 ring-line">
      <div className="text-xs text-ink-3">{label}</div>
      {loading ? (
        <>
          <SkeletonLine width="w-16" className="mt-1 text-xl" />
          <SkeletonLine width="w-24" className="text-xs" />
        </>
      ) : (
        <>
          <div className={cn("mt-1 text-xl font-semibold tabular-nums text-ink", dashboardFadeIn())}>{value}</div>
          <div className={cn("truncate text-xs text-ink-3", dashboardFadeIn())}>{detail}</div>
        </>
      )}
    </div>
  );
}

function Profile({ user }: { user: api.User | null }) {
  const navigate = useNavigate();
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const [saved] = useState(() => cached<DashboardCache>(DASHBOARD_KEY));
  const [data, setData] = useState<api.DashboardData | null>(saved?.data ?? null);
  const [status, setStatus] = useState<api.RankedStatus | null>(saved?.status ?? null);
  const [loading, setLoading] = useState(!saved);
  const loadedRef = useRef(false);
  loadedRef.current = !loading;

  // Marked on leaving, so everything arriving during the first visit still fades; checked against loading so
  // StrictMode's instant remount in dev does not count as a visit.
  useEffect(
    () => () => {
      if (loadedRef.current) markDashboardSeen();
    },
    []
  );

  useEffect(() => {
    const load = async () => {
      try {
        const [dashboard, ranked] = await Promise.all([api.getDashboard(), api.getRankedStatus()]);
        setData(dashboard);
        setStatus(ranked);
        remember<DashboardCache>(DASHBOARD_KEY, { data: dashboard, status: ranked });
      } catch {
        toast.error("Could not load the dashboard.");
      } finally {
        setLoading(false);
      }
    };
    void load();
  }, []);

  const logout = async () => {
    setIsLoggingOut(true);
    try {
      await api.logout();
    } finally {
      navigate("/login", { replace: true });
    }
  };

  const stats = data?.stats ?? null;
  const ranked = data?.ranked ?? null;
  const supporter = data?.supporter ?? null;
  const duels = stats ? stats.oneVsOne.wins + stats.oneVsOne.losses : 0;
  const siteStatus = data && data.siteStatus !== "ok" ? SITE_STATUS[data.siteStatus] : null;

  return (
    // The list runs to the edge of the app, so the page entrance would otherwise flash a scrollbar.
    <div data-fills-page className="flex h-full min-h-0 flex-col gap-4">
      <header data-tauri-drag-region className="flex shrink-0 items-center gap-4">
        {user ? <Avatar userId={user.id} username={user.username} size={56} /> : <Skeleton className="size-14 shrink-0 rounded-full" />}
        <div className="min-w-0 flex-1">
          {user ? (
            <div className="flex items-center gap-2">
              <h1 className="truncate text-lg font-semibold tracking-tight text-ink">{user.username}</h1>
              <img src={`${FLAGS_URL}/${user.country}.png`} alt={user.country} className="h-3.5 w-auto" />
            </div>
          ) : (
            <SkeletonLine width="w-40" className="text-lg" />
          )}
          {/* Reserved line: the chip arrives with the dashboard and would otherwise push the name up. */}
          <div className="mt-1 flex min-h-5 items-center gap-2">
            {supporter && <SupporterChip supporter={supporter} />}
            {status?.enabled && <span className="text-xs text-ink-3">Tracking ranked play</span>}
          </div>
        </div>
        {/* Bottom aligned so it clears the window controls above it. */}
        <div className="self-end">
          <Tooltip content="Log out of o!TMD">
            <button
              type="button"
              aria-label="Log out"
              disabled={isLoggingOut}
              onClick={() => void logout()}
              className="flex size-7 items-center justify-center rounded-md text-ink-3 transition-[background-color,color,transform] duration-150 ease-out outline-none hover:bg-loss/15 hover:text-loss focus-visible:ring-2 focus-visible:ring-accent/60 active:scale-[0.97] disabled:opacity-50"
            >
              <LogOut size={14} strokeWidth={1.75} />
            </button>
          </Tooltip>
        </div>
      </header>

      <div className="grid shrink-0 grid-cols-4 gap-3">
        <div className="grid gap-3">
          {siteStatus ? (
            <button
              type="button"
              disabled={!siteStatus.settings}
              onClick={() => navigate("/app/settings")}
              className={cn("group rounded-lg bg-white/4 p-3 text-left ring-1 ring-line transition-[background-color,transform,opacity] duration-150 ease-out outline-none hover:bg-white/7 focus-visible:ring-2 focus-visible:ring-accent/60 active:scale-[0.98] disabled:pointer-events-none", dashboardFadeStart())}
            >
              <div className="text-xs text-ink-3">Saved matches</div>
              <div className="mt-1 text-xl font-semibold text-ink-2">{siteStatus.value}</div>
              <div className="flex items-center gap-1 text-xs text-accent">
                {siteStatus.detail}
                {siteStatus.settings && <ArrowRight size={12} strokeWidth={2} className="transition-transform duration-150 ease-out group-hover:translate-x-0.5" />}
              </div>
            </button>
          ) : (
            <StatTile label="Saved matches" value={stats ? numbers.format(stats.totals.all) : "-"} detail={stats ? `${numbers.format(stats.totals.teamVS)} team, ${numbers.format(stats.totals.qualifiers)} qualifiers` : "On otmd.app"} loading={loading} />
          )}
          <StatTile label="1vs1 win rate" value={stats ? percentOf(stats.oneVsOne.wins, duels) : "-"} detail={stats ? `${numbers.format(stats.oneVsOne.wins)} ${stats.oneVsOne.wins === 1 ? "win" : "wins"}, ${numbers.format(stats.oneVsOne.losses)} ${stats.oneVsOne.losses === 1 ? "loss" : "losses"}` : "Saved 1vs1 matches"} loading={loading} />
        </div>
        <RankedTier ranked={ranked} loading={loading} />
      </div>


      <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_280px] grid-rows-[minmax(0,1fr)] gap-6">
        <RecentMatches />

        <MatchStats stats={stats} ranked={ranked} loading={loading} />
      </div>
    </div>
  );
}

export default Profile;
