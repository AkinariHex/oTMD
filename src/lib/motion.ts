// Dashboard data fades in on the first visit of a session only; coming back, it is already familiar.
// Opacity only, so nothing moves.
let dashboardSeen = false;
export const dashboardFadeStart = (): string | undefined => (dashboardSeen ? undefined : "starting:opacity-0");
export const dashboardFadeIn = (): string | undefined => (dashboardSeen ? undefined : "transition-opacity duration-150 ease-out starting:opacity-0");
export const markDashboardSeen = () => {
  dashboardSeen = true;
};

export const EASE_OUT = [0.23, 1, 0.32, 1] as const;
