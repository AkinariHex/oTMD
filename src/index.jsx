import React from "react";
import { createRoot } from "react-dom/client";
import { Toaster } from "sonner";
import "./index.css";
import App from "./App";
import ExternalLinkDialog from "./Components/ExternalLinkDialog/ExternalLinkDialog";
import MotionProvider from "./Components/MotionProvider/MotionProvider";
import * as api from "@/lib/api";
import { lockDownWebview } from "@/lib/lockdown";
import { applyPreferences } from "@/lib/preferences";

if (!import.meta.env.DEV) lockDownWebview();

const start = async () => {
  try {
    // Set before the first render, so the window never passes through another screen.
    window.location.hash = await api.getStartRoute();
  } catch {
    window.location.hash = "/login";
  }

  try {
    applyPreferences(await api.getAppSettings());
  } catch {
    applyPreferences({ Animations: true, Layout: "sidebar", PreviewBackground: "checker", TextSize: 0 });
  }

  createRoot(document.getElementById("root")).render(
    <React.StrictMode>
      <MotionProvider>
        <App />
        <ExternalLinkDialog />
        <Toaster richColors position="bottom-right" theme="dark" />
      </MotionProvider>
    </React.StrictMode>
  );
};

start();
