import { useEffect, useRef } from "react";
import type { DashboardEvent } from "../types";

function dashboardUrl(sessionId: string): string {
  const protocol = window.location.protocol === "https:" ? "wss" : "ws";
  return `${protocol}://${window.location.host}/ws/dashboard/${sessionId}`;
}

export function useDashboardSocket(
  sessionId: string | null,
  onEvent: (event: DashboardEvent) => void,
) {
  const handler = useRef(onEvent);
  handler.current = onEvent;

  useEffect(() => {
    if (!sessionId) {
      return;
    }
    const socket = new WebSocket(dashboardUrl(sessionId));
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
  }, [sessionId]);
}
