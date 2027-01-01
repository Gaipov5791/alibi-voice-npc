import { useCallback, useEffect, useRef, useState } from "react";

function localUrl(sessionId: string): string {
  const protocol = window.location.protocol === "https:" ? "wss" : "ws";
  return `${protocol}://${window.location.host}/ws/local/${sessionId}`;
}

function pickMaleVoice(): SpeechSynthesisVoice | undefined {
  const voices = window.speechSynthesis.getVoices();
  return (
    voices.find((voice) => /en(-|_)US/i.test(voice.lang) && /male|david|mark|daniel|fred/i.test(voice.name)) ||
    voices.find((voice) => /en(-|_)US/i.test(voice.lang)) ||
    voices.find((voice) => voice.lang.startsWith("en"))
  );
}

export function useLocalVoice() {
  const socketRef = useRef<WebSocket | null>(null);
  const recognitionRef = useRef<SpeechRecognition | null>(null);
  const listeningRef = useRef(false);
  const speakCallback = useRef<((text: string) => void) | null>(null);
  const [listening, setListening] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [micAvailable, setMicAvailable] = useState(false);

  const stopSpeaking = useCallback(() => {
    window.speechSynthesis.cancel();
    setSpeaking(false);
  }, []);

  const speak = useCallback(
    (text: string) => {
      stopSpeaking();
      if (!text.trim()) {
        return;
      }
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = "en-US";
      utterance.rate = 1;
      const voice = pickMaleVoice();
      if (voice) {
        utterance.voice = voice;
      }
      utterance.onstart = () => setSpeaking(true);
      utterance.onend = () => setSpeaking(false);
      utterance.onerror = () => setSpeaking(false);
      window.speechSynthesis.speak(utterance);
    },
    [stopSpeaking],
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
    window.speechSynthesis.getVoices();
    return () => disconnect();
  }, [disconnect]);

  return {
    connect,
    disconnect,
    send,
    speak,
    startListening,
    stopListening,
    stopSpeaking,
    listening,
    speaking,
    micAvailable,
  };
}
