import type { Socket } from "socket.io-client";
import { VoiceMesh } from "./webrtc";
import { VoiceSfu } from "./livekit";
import { api } from "./api";

/**
 * Selettore del backend vocale: SFU LiveKit se il server lo espone
 * (stanze grandi), altrimenti mesh WebRTC P2P (default, zero infrastruttura).
 * Le due implementazioni condividono la stessa interfaccia.
 */
export interface VoiceBackend {
  onStream: (id: string, stream: MediaStream | null, kind: "audio" | "screen") => void;
  onScreenEnded: () => void;
  join(channelId: string): Promise<unknown[] | null>;
  leave(): void;
  setMuted(muted: boolean): void;
  startScreenShare(): Promise<void>;
  stopScreenShare(): void;
  setIceServers?(servers: RTCIceServer[]): void;
}

let backend: VoiceBackend | null = null;

export async function initVoice(socket: Socket): Promise<VoiceBackend> {
  let mode: "livekit" | "mesh" = "mesh";
  try {
    const { data } = await api.get("/voice/config");
    mode = data.mode === "livekit" ? "livekit" : "mesh";
  } catch {
    // endpoint non raggiungibile → mesh
  }
  backend = mode === "livekit" ? new VoiceSfu(socket) : new VoiceMesh(socket);
  return backend;
}

export function getVoice(): VoiceBackend | null {
  return backend;
}
