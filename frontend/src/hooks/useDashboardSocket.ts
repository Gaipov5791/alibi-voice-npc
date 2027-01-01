import { useEffect, useRef } from "react";
import type { DashboardEvent } from "../types";

function dashboardUrl(sessionId: string, dashboardSecret?: string | null): string {
  const protocol = window.location.protocol === "https:" ? "wss" : "ws";
  const base = `${protocol}://${window.location.host}/ws/dashboard/${sessionId}`;
  if (!dashboardSecret) {
    return base;
  }
  return `${base}?dashboard_secret=${encodeURIComponent(dashboardSecret)}`;
}

export function useDashboardSocket(
  sessionId: string | null,
  onEvent: (event: DashboardEvent) => void,
  dashboardSecret?: string | null,
) {
  const handler = useRef(onEvent);
  handler.current = onEvent;

  useEffect(() => {
    if (!sessionId) {
      return;
    }
    const socket = new WebSocket(dashboardUrl(sessionId, dashboardSecret));
    socket.onmessage = (message) => {
      try {
        handler.current(JSON.parse(message.data) as DashboardEvent);
      } catch {
        // Ignore malformed dashboard frames.
      }
    };
    return () => {
      socket.close();
    };
  }, [dashboardSecret, sessionId]);
}
