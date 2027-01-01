import { useCallback, useEffect, useRef, useState } from "react";

const SILENT_WAV =
  "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAAB9AAACABAAZGF0YQAAAAA=";

function localUrl(sessionId: string): string {
  const protocol = window.location.protocol === "https:" ? "wss" : "ws";
  return `${protocol}://${window.location.host}/ws/local/${sessionId}`;
}

export function useLocalVoice() {
  const socketRef = useRef<WebSocket | null>(null);
  const recognitionRef = useRef<SpeechRecognition | null>(null);
  const listeningRef = useRef(false);
  const speakCallback = useRef<((text: string) => void) | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);
  const speakAbortRef = useRef<AbortController | null>(null);
  const speakTokenRef = useRef(0);
  const unlockedRef = useRef(false);
  const [listening, setListening] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [micAvailable, setMicAvailable] = useState(false);

  const revokeAudioUrl = useCallback(() => {
    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = null;
    }
  }, []);

  const stopSpeaking = useCallback(() => {
    speakTokenRef.current += 1;
    speakAbortRef.current?.abort();
    speakAbortRef.current = null;
    const audio = audioRef.current;
    if (audio) {
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
      audioRef.current = null;
    }
    revokeAudioUrl();
    setSpeaking(false);
  }, [revokeAudioUrl]);

  const unlockAudio = useCallback(async () => {
    if (unlockedRef.current) {
      return;
    }
    try {
      const unlocker = new Audio(SILENT_WAV);
      unlocker.volume = 0;
      await unlocker.play();
      unlocker.pause();
      unlockedRef.current = true;
    } catch {
      // The next reply can still try to play; browsers differ on autoplay.
    }
  }, []);

  const speak = useCallback(
    (text: string) => {
      stopSpeaking();
      const trimmed = text.trim();
      if (!trimmed) {
        return;
      }
      const token = speakTokenRef.current;
      const controller = new AbortController();
      speakAbortRef.current = controller;
      void (async () => {
        try {
          const response = await fetch("/api/tts", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ text: trimmed }),
            signal: controller.signal,
          });
          if (!response.ok || token !== speakTokenRef.current) {
            return;
          }
          const blob = await response.blob();
          if (token !== speakTokenRef.current) {
            return;
          }
          const url = URL.createObjectURL(blob);
          audioUrlRef.current = url;
          const audio = new Audio(url);
          audioRef.current = audio;
          audio.onplay = () => {
            if (token === speakTokenRef.current) {
              setSpeaking(true);
            }
          };
          audio.onended = () => {
            if (audioRef.current === audio) {
              setSpeaking(false);
              revokeAudioUrl();
              audioRef.current = null;
            }
          };
          audio.onerror = () => {
            if (audioRef.current === audio) {
              setSpeaking(false);
            }
          };
          await audio.play();
        } catch {
          if (token === speakTokenRef.current) {
            setSpeaking(false);
          }
        }
      })();
    },
    [revokeAudioUrl, stopSpeaking],
  );

  speakCallback.current = speak;

  const send = useCallback((payload: Record<string, unknown>) => {
    const socket = socketRef.current;
    if (socket && socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify(payload));
    }
  }, []);

  const stopListening = useCallback(() => {
    listeningRef.current = false;
    setListening(false);
    recognitionRef.current?.stop();
  }, []);

  const startListening = useCallback(() => {
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Recognition) {
      setMicAvailable(false);
      return;
    }
    setMicAvailable(true);
    recognitionRef.current?.abort();
    const recognition = new Recognition();
    recognition.lang = "en-US";
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.onspeechstart = () => {
      stopSpeaking();
    };
    recognition.onresult = (event) => {
      let finalText = "";
      for (let index = event.resultIndex; index < event.results.length; index += 1) {
        const result = event.results[index];
        if (result.isFinal) {
          finalText += result[0].transcript;
        }
      }
      const cleaned = finalText.trim();
      if (cleaned) {
        send({ type: "user_utterance", text: cleaned });
      }
    };
    recognition.onend = () => {
      if (listeningRef.current) {
        try {
          recognition.start();
        } catch {
          // Chrome throws if start is called too quickly.
        }
      }
    };
    recognitionRef.current = recognition;
    listeningRef.current = true;
    setListening(true);
    recognition.start();
  }, [send, stopSpeaking]);

  const connect = useCallback(
    (sessionId: string) =>
      new Promise<void>((resolve, reject) => {
        socketRef.current?.close();
        const socket = new WebSocket(localUrl(sessionId));
        socketRef.current = socket;
        socket.onopen = () => {
          socket.send(JSON.stringify({ type: "start_call" }));
          resolve();
        };
        socket.onerror = () => reject(new Error("Local voice socket failed"));
        socket.onmessage = (message) => {
          const payload = JSON.parse(message.data) as { type: string; text?: string };
          if (payload.type === "suspect_reply" && payload.text) {
            speakCallback.current?.(payload.text);
          }
        };
      }),
    [],
  );

  const disconnect = useCallback(() => {
    stopListening();
    stopSpeaking();
    socketRef.current?.close();
    socketRef.current = null;
  }, [stopListening, stopSpeaking]);

  useEffect(() => {
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    setMicAvailable(Boolean(Recognition));
    return () => disconnect();
  }, [disconnect]);

  return {
    connect,
    disconnect,
    send,
    speak,
    unlockAudio,
    startListening,
    stopListening,
    stopSpeaking,
    listening,
    speaking,
    micAvailable,
  };
}
