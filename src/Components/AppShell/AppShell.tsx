import { useEffect, useRef, useState } from "react";
import { Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { motion } from "motion/react";
import { toast } from "sonner";
import SidebarLayout from "@/Components/SidebarLayout/SidebarLayout";
import TabsLayout from "@/Components/TabsLayout/TabsLayout";
import Broadcast from "@/Pages/Broadcast/Broadcast";
import MatchSettings from "@/Pages/MatchSettings/MatchSettings";
import Overlay from "@/Pages/Overlay/Overlay";
import Ranked from "@/Pages/Ranked/Ranked";
import Settings from "@/Pages/Settings/Settings";
import Profile from "@/Pages/Profile/Profile";
import Changelog from "@/Pages/Changelog/Changelog";
import Legal from "@/Pages/Legal/Legal";
import Notifications from "@/Pages/Notifications/Notifications";
import * as api from "@/lib/api";
import { describeNotification } from "@/lib/notifications";
import { EASE_OUT } from "@/lib/motion";
import { applyPreferences, useLayout } from "@/lib/preferences";

const NOTIFICATIONS = "/app/notifications";

function AppShell() {
  // useNavigate changes on every route change; a ref keeps the startup effect from running again.
  const navigateRef = useRef(useNavigate());
  const navigate = navigateRef.current;
  const location = useLocation();
  const layout = useLayout();
  const [user, setUser] = useState<api.User | null>(null);
  const [version, setVersion] = useState("");
  const [sources, setSources] = useState<api.OverlaySources>({ match: 0, ranked: 0, broadcast: 0 });
  const [settingsVersion, setSettingsVersion] = useState(0);
  const [unread, setUnread] = useState(0);
  const previousPath = useRef(location.pathname);

  // The Notifications page marks them read on the site; the count clears once you leave it.
  useEffect(() => {
    if (previousPath.current === NOTIFICATIONS && location.pathname !== NOTIFICATIONS) setUnread(0);
    previousPath.current = location.pathname;
  }, [location.pathname]);

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const [session, appVersion, connected] = await Promise.all([api.getSession(), api.getAppVersion(), api.getOverlaySources()]);
        if (!active) return;
        if (!session) {
          navigate("/login", { replace: true });
          return;
        }
        setUser(session);
        setVersion(appVersion);
        setSources(connected);
      } catch {
        toast.error("Could not load your session.");
        return;
      }
      void countUnread();
    };

    // A failed fetch is silent: the bell simply shows no count until the next start.
    const countUnread = async () => {
      try {
        const list = await api.getNotifications();
        if (!active) return;
        setUnread(list.filter((notification) => !notification.readAt && describeNotification(notification)).length);
      } catch {
        // Nothing to show.
      }
    };
    void load();

    const stopSettings = api.onSettingsReplaced(() => {
      const refresh = async () => {
        try {
          const settings = await api.getAppSettings();
          if (!active) return;
          applyPreferences(settings);
          setSettingsVersion((version) => version + 1);
        } catch {
          toast.error("Could not apply your synced settings.");
        }
      };
      void refresh();
    });
    const stopSources = api.onOverlayChanged(setSources);
    const stopSession = api.onSessionExpired(() =>
      navigate("/login", { replace: true, state: { message: "Your session has expired. Please log in again." } })
    );
    return () => {
      active = false;
      stopSettings();
      stopSources();
      stopSession();
    };
  }, [navigate]);

  const Layout = layout === "tabs" ? TabsLayout : SidebarLayout;

  return (
    <Layout user={user} version={version} sources={sources.match + sources.ranked + sources.broadcast} unread={unread}>
      <motion.div
        key={`${location.pathname}-${settingsVersion}`}
        initial={{ opacity: 0, y: 4 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.16, ease: EASE_OUT }}
        className="h-full"
      >
        <Routes location={location}>
          <Route path="match" element={<MatchSettings />} />
          <Route path="ranked" element={<Ranked />} />
          <Route path="broadcast" element={<Broadcast />} />
          <Route path="overlay" element={<Overlay sources={sources} />} />
          <Route path="notifications" element={<Notifications />} />
          <Route path="settings" element={<Settings />} />
          <Route path="profile" element={<Profile user={user} />} />
          <Route path="changelog" element={<Changelog />} />
          <Route path="legal" element={<Legal />} />
        </Routes>
      </motion.div>
    </Layout>
  );
}

export default AppShell;
