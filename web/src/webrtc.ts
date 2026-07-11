import type { Socket } from "socket.io-client";
import type { VoicePeer } from "./types";

/**
 * Gestore WebRTC mesh per i canali vocali.
 *
 * Ogni partecipante apre una RTCPeerConnection verso ciascun altro peer.
 * La segnalazione (SDP + ICE) passa dal gateway Socket.IO ("voice:signal").
 * La condivisione schermo aggiunge/rimuove una traccia video sulla stessa
 * connessione; il flag "screen" viene propagato via "voice:screen".
 */

type StreamListener = (socketId: string, stream: MediaStream | null, kind: "audio" | "screen") => void;

export class VoiceMesh {
  private peers = new Map<string, RTCPeerConnection>();
  private micStream: MediaStream | null = null;
  private screenStream: MediaStream | null = null;
  private iceServers: RTCIceServer[] = [{ urls: "stun:stun.l.google.com:19302" }];
  private channelId: string | null = null;
  onStream: StreamListener = () => {};
  onScreenEnded: () => void = () => {};

  constructor(private socket: Socket) {
    socket.on("voice:signal", ({ from, data }: { from: string; data: any }) => {
      void this.handleSignal(from, data);
    });
    socket.on("voice:peer-joined", () => {
      /* il nuovo peer inizia lui le offerte: nulla da fare qui */
    });
    socket.on("voice:peer-left", ({ socketId }: { socketId: string }) => {
      this.closePeer(socketId);
    });
  }

  setIceServers(servers: RTCIceServer[]): void {
    if (servers.length > 0) this.iceServers = servers;
  }

  async join(channelId: string): Promise<VoicePeer[] | null> {
    this.channelId = channelId;
    this.micStream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true },
    });
    const existing = await new Promise<VoicePeer[] | null>((resolve) =>
      this.socket.emit("voice:join", channelId, resolve)
    );
    if (existing === null) {
      this.cleanupLocal();
      return null;
    }
    // Chi entra chiama i peer già presenti
    for (const peer of existing) {
      await this.createOffer(peer.socketId);
    }
    return existing;
  }

  leave(): void {
    if (this.channelId) this.socket.emit("voice:leave", this.channelId);
    for (const id of Array.from(this.peers.keys())) this.closePeer(id);
    this.cleanupLocal();
    this.channelId = null;
  }

  setMuted(muted: boolean): void {
    this.micStream?.getAudioTracks().forEach((t) => (t.enabled = !muted));
  }

  async startScreenShare(): Promise<void> {
    if (!this.channelId) return;
    this.screenStream = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: 30 },
      audio: true,
    });
    const track = this.screenStream.getVideoTracks()[0];
    track.onended = () => this.stopScreenShare();
    for (const [, pc] of this.peers) {
      for (const t of this.screenStream.getTracks()) pc.addTrack(t, this.screenStream);
    }
    // Rinegozia con tutti
    for (const id of this.peers.keys()) await this.createOffer(id);
    this.socket.emit("voice:screen", { channelId: this.channelId, on: true });
    this.onStream("self", this.screenStream, "screen");
  }

  stopScreenShare(): void {
    if (!this.screenStream) return;
    for (const track of this.screenStream.getTracks()) {
      track.stop();
      for (const [, pc] of this.peers) {
        const sender = pc.getSenders().find((s) => s.track === track);
        if (sender) pc.removeTrack(sender);
      }
    }
    this.screenStream = null;
    if (this.channelId) {
      this.socket.emit("voice:screen", { channelId: this.channelId, on: false });
      for (const id of this.peers.keys()) void this.createOffer(id);
    }
    this.onStream("self", null, "screen");
    this.onScreenEnded();
  }

  // ---- interni ----

  private cleanupLocal(): void {
    this.micStream?.getTracks().forEach((t) => t.stop());
    this.micStream = null;
    this.screenStream?.getTracks().forEach((t) => t.stop());
    this.screenStream = null;
  }

  private closePeer(socketId: string): void {
    const pc = this.peers.get(socketId);
    if (pc) {
      pc.close();
      this.peers.delete(socketId);
      this.onStream(socketId, null, "audio");
      this.onStream(socketId, null, "screen");
    }
  }

  private getOrCreatePeer(socketId: string): RTCPeerConnection {
    let pc = this.peers.get(socketId);
    if (pc) return pc;
    pc = new RTCPeerConnection({ iceServers: this.iceServers });
    this.peers.set(socketId, pc);

    if (this.micStream) {
      for (const t of this.micStream.getTracks()) pc.addTrack(t, this.micStream);
    }
    if (this.screenStream) {
      for (const t of this.screenStream.getTracks()) pc.addTrack(t, this.screenStream);
    }

    pc.onicecandidate = (e) => {
      if (e.candidate) {
        this.socket.emit("voice:signal", { to: socketId, data: { candidate: e.candidate } });
      }
    };
    pc.ontrack = (e) => {
      const stream = e.streams[0];
      // Euristica: le tracce video in arrivo sono condivisioni schermo
      const kind = e.track.kind === "video" ? "screen" : "audio";
      this.onStream(socketId, stream, kind);
    };
    pc.onconnectionstatechange = () => {
      if (pc!.connectionState === "failed" || pc!.connectionState === "closed") {
        this.closePeer(socketId);
      }
    };
    return pc;
  }

  private async createOffer(socketId: string): Promise<void> {
    const pc = this.getOrCreatePeer(socketId);
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    this.socket.emit("voice:signal", { to: socketId, data: { sdp: pc.localDescription } });
  }

  private async handleSignal(from: string, data: any): Promise<void> {
    const pc = this.getOrCreatePeer(from);
    if (data.sdp) {
      await pc.setRemoteDescription(new RTCSessionDescription(data.sdp));
      if (data.sdp.type === "offer") {
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        this.socket.emit("voice:signal", { to: from, data: { sdp: pc.localDescription } });
      }
    } else if (data.candidate) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(data.candidate));
      } catch {
        // candidati arrivati prima della remote description: ignorabili
      }
    }
  }
}
