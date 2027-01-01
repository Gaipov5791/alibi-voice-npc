import { useCallback, useRef, useState } from "react";
import { Device, type Call } from "@twilio/voice-sdk";

export function useTwilioCall() {
  const deviceRef = useRef<Device | null>(null);
  const callRef = useRef<Call | null>(null);
  const [connected, setConnected] = useState(false);

  const disconnect = useCallback(() => {
    callRef.current?.disconnect();
    callRef.current = null;
    deviceRef.current?.destroy();
    deviceRef.current = null;
    setConnected(false);
  }, []);

  const connect = useCallback(
    async (sessionId: string) => {
      disconnect();
      const response = await fetch(`/twilio/token?session_id=${sessionId}`);
      if (!response.ok) {
        throw new Error("Twilio token is unavailable");
      }
      const payload = (await response.json()) as { token: string };
      const device = new Device(payload.token, { logLevel: 1 });
      deviceRef.current = device;
      await device.register();
      const call = await device.connect({ params: { session_id: sessionId } });
      callRef.current = call;
      call.on("accept", () => setConnected(true));
      call.on("disconnect", () => setConnected(false));
      call.on("error", () => setConnected(false));
    },
    [disconnect],
  );

  return { connect, disconnect, connected };
}
