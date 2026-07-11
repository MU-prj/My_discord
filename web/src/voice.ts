import type { Socket } from "socket.io-client";
import { VoiceMesh } from "./webrtc";

let mesh: VoiceMesh | null = null;

export function initVoice(socket: Socket): VoiceMesh {
  mesh = new VoiceMesh(socket);
  return mesh;
}

export function getVoice(): VoiceMesh | null {
  return mesh;
}
