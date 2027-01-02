import { useCallback, useEffect, useRef, useState } from "react";

const SILENT_WAV =
  "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAAB9AAACABAAZGF0YQAAAAA=";
const THINKING_PAUSE_MIN_MS = 500;
const THINKING_PAUSE_MAX_MS = 700;
const FINAL_REPLY_START_WAIT_MS = 2500;
const FINAL_REPLY_TIMEOUT_MS = 20000;

function localUrl(sessionId: string): string {
  const protocol = window.location.protocol === "https:" ? "wss" : "ws";
  return `${protocol}://${window.location.host}/ws/local/${sessionId}`;
}

function thinkingPauseMs(): number {
  return (
    THINKING_PAUSE_MIN_MS +
    Math.floor(Math.random() * (THINKING_PAUSE_MAX_MS - THINKING_PAUSE_MIN_MS + 1))
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

export function useLocalVoice() {
  const socketRef = useRef<WebSocket | null>(null);
  const recognitionRef = useRef<SpeechRecognition | null>(null);
  const listeningRef = useRef(false);
  const speakCallback = useRef<((text: string, stress?: number) => void) | null>(null);
  const stressRef = useRef(15);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);
  const speakAbortRef = useRef<AbortController | null>(null);
  const speakTokenRef = useRef(0);
  const unlockedRef = useRef(false);
  const replyActiveRef = useRef(false);
  const callEndingRef = useRef(false);
  const expectingFinalRef = useRef(false);
  const finalSpeakStartedRef = useRef(false);
  const finalWaitStartedRef = useRef(0);
  const finalWaitersRef = useRef<Array<() => void>>([]);
  const [listening, setListening] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [micAvailable, setMicAvailable] = useState(false);

  const getAudio = useCallback(() => {
    if (!audioRef.current) {
      const audio = new Audio();
      audio.preload = "auto";
      audio.setAttribute("playsinline", "true");
      audioRef.current = audio;
    }
    return audioRef.current;
  }, []);

  const revokeAudioUrl = useCallback(() => {
    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = null;
    }
  }, []);

  const resolveFinalWaiters = useCallback(() => {
    const waiters = finalWaitersRef.current;
    finalWaitersRef.current = [];
    waiters.forEach((resolve) => resolve());
  }, []);

  const markReplySettled = useCallback(() => {
    replyActiveRef.current = false;
    setSpeaking(false);
    if (expectingFinalRef.current && finalSpeakStartedRef.current) {
      expectingFinalRef.current = false;
      resolveFinalWaiters();
    }
  }, [resolveFinalWaiters]);

  const stopSpeaking = useCallback(() => {
    speakTokenRef.current += 1;
    speakAbortRef.current?.abort();
    speakAbortRef.current = null;
    const audio = audioRef.current;
    if (audio) {
      audio.pause();
      audio.removeAttribute("src");
    }
    revokeAudioUrl();
    replyActiveRef.current = false;
    setSpeaking(false);
  }, [revokeAudioUrl]);

  const unlockAudio = useCallback(async () => {
    const audio = getAudio();
    if (unlockedRef.current) {
      return;
    }
    try {
      audio.src = SILENT_WAV;
      audio.volume = 0.01;
      await audio.play();
      audio.pause();
      audio.currentTime = 0;
      audio.volume = 1;
      unlockedRef.current = true;
    } catch {
      audio.volume = 1;
    }
  }, [getAudio]);

  const setStress = useCallback((stress: number) => {
    stressRef.current = stress;
  }, []);

  const protectFinalReply = useCallback(() => {
    callEndingRef.current = true;
    expectingFinalRef.current = true;
    finalWaitStartedRef.current = Date.now();
    if (replyActiveRef.current) {
      finalSpeakStartedRef.current = true;
    }
  }, []);

  const waitForFinalReply = useCallback(
    (timeoutMs = FINAL_REPLY_TIMEOUT_MS) => {
      protectFinalReply();
      if (!replyActiveRef.current && finalSpeakStartedRef.current) {
        expectingFinalRef.current = false;
        return Promise.resolve();
      }
      return new Promise<void>((resolve) => {
        let settled = false;
        const finish = () => {
          if (settled) {
            return;
          }
          settled = true;
          window.clearInterval(timer);
          expectingFinalRef.current = false;
          resolve();
        };
        finalWaitersRef.current.push(finish);
        const timer = window.setInterval(() => {
          const elapsed = Date.now() - finalWaitStartedRef.current;
          if (replyActiveRef.current) {
            return;
          }
          if (finalSpeakStartedRef.current || elapsed >= FINAL_REPLY_START_WAIT_MS) {
            finish();
            return;
          }
          if (elapsed >= timeoutMs) {
            finish();
          }
        }, 40);
        window.setTimeout(finish, timeoutMs);
      });
    },
    [protectFinalReply],
  );

  const speak = useCallback(
    (text: string, stress?: number) => {
      stopSpeaking();
      const trimmed = text.trim();
      if (!trimmed) {
        return;
      }
      if (typeof stress === "number") {
        stressRef.current = stress;
      }
      const token = speakTokenRef.current;
      const controller = new AbortController();
      speakAbortRef.current = controller;
      replyActiveRef.current = true;
      if (callEndingRef.current || expectingFinalRef.current) {
        finalSpeakStartedRef.current = true;
      }
      void (async () => {
        try {
          const pause = thinkingPauseMs();
          const ttsPromise = fetch("/api/tts", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ text: trimmed, stress: stressRef.current }),
            signal: controller.signal,
          });
          await sleep(pause);
          if (token !== speakTokenRef.current) {
            return;
          }
          const response = await ttsPromise;
          if (!response.ok || token !== speakTokenRef.current) {
            if (token === speakTokenRef.current) {
              markReplySettled();
            }
            return;
          }
          const blob = await response.blob();
          if (token !== speakTokenRef.current) {
            return;
          }
          const url = URL.createObjectURL(blob);
          audioUrlRef.current = url;
          const audio = getAudio();
          audio.onplay = () => {
            if (token === speakTokenRef.current) {
              setSpeaking(true);
            }
          };
          audio.onended = () => {
            if (token === speakTokenRef.current) {
              revokeAudioUrl();
              markReplySettled();
            }
          };
          audio.onerror = () => {
            if (token === speakTokenRef.current) {
              markReplySettled();
            }
          };
          audio.src = url;
          audio.volume = 1;
          await audio.play();
        } catch {
          if (token === speakTokenRef.current) {
            markReplySettled();
          }
        }
      })();
    },
    [getAudio, markReplySettled, revokeAudioUrl, stopSpeaking],
  );

  speakCallback.current = speak;

  const send = useCallback((payload: Record<string, unknown>) => {
    const socket = socketRef.current;
    if (socket && socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify(payload));
    }
  }, []);

  const failListening = useCallback(() => {
    listeningRef.current = false;
    setListening(false);
    setMicAvailable(false);
  }, []);

  const stopListening = useCallback(() => {
    listeningRef.current = false;
    setListening(false);
    recognitionRef.current?.stop();
  }, []);

  const startListening = useCallback(() => {
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Recognition) {
      failListening();
      return;
    }
    setMicAvailable(true);
    recognitionRef.current?.abort();
    const recognition = new Recognition();
    recognition.lang = "en-US";
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.onspeechstart = () => {
      if (!callEndingRef.current) {
        stopSpeaking();
      }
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
      if (cleaned && !callEndingRef.current) {
        send({ type: "user_utterance", text: cleaned });
      }
    };
    recognition.onerror = (event) => {
      if (event.error === "no-speech" || event.error === "aborted") {
        return;
      }
      failListening();
    };
    recognition.onend = () => {
      if (listeningRef.current) {
        try {
          recognition.start();
        } catch {
          failListening();
        }
      }
    };
    recognitionRef.current = recognition;
    listeningRef.current = true;
    setListening(true);
    try {
      recognition.start();
    } catch {
      failListening();
    }
  }, [failListening, send, stopSpeaking]);

  const connect = useCallback(
    (sessionId: string) =>
      new Promise<void>((resolve, reject) => {
        socketRef.current?.close();
        callEndingRef.current = false;
        expectingFinalRef.current = false;
        finalSpeakStartedRef.current = false;
        const socket = new WebSocket(localUrl(sessionId));
        socketRef.current = socket;
        socket.onopen = () => {
          socket.send(JSON.stringify({ type: "start_call" }));
          resolve();
        };
        socket.onerror = () => reject(new Error("Local voice socket failed"));
        socket.onmessage = (message) => {
          const payload = JSON.parse(message.data) as {
            type: string;
            text?: string;
            stress?: number;
            final_outcome?: string;
          };
          if (payload.type === "suspect_reply" && payload.text) {
            if (payload.final_outcome) {
              protectFinalReply();
            }
            speakCallback.current?.(payload.text, payload.stress);
          }
          if (payload.type === "call_ended") {
            protectFinalReply();
          }
        };
      }),
    [protectFinalReply],
  );

  const disconnect = useCallback(() => {
    stopListening();
    callEndingRef.current = false;
    expectingFinalRef.current = false;
    finalSpeakStartedRef.current = false;
    stopSpeaking();
    resolveFinalWaiters();
    socketRef.current?.close();
    socketRef.current = null;
  }, [resolveFinalWaiters, stopListening, stopSpeaking]);

  useEffect(() => {
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    setMicAvailable(Boolean(Recognition));
    getAudio();
    return () => disconnect();
  }, [disconnect, getAudio]);

  return {
    connect,
    disconnect,
    send,
    speak,
    setStress,
    unlockAudio,
    startListening,
    stopListening,
    stopSpeaking,
    protectFinalReply,
    waitForFinalReply,
    listening,
    speaking,
    micAvailable,
  };
}
