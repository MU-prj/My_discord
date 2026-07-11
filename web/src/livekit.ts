import {
  Room,
  RoomEvent,
  Track,
  type RemoteTrack,
  type RemoteParticipant,
} from "livekit-client";
import { api } from "./api";
import type { Socket } from "socket.io-client";

/**
 * Backend vocale SFU (LiveKit): stessa superficie della VoiceMesh, così la UI
 * non distingue tra mesh P2P e SFU. La presenza nella sidebar continua a
 * passare dal gateway Socket.IO (voice:join/leave), ma il media viaggia
 * attraverso il server LiveKit — adatto a stanze con molte persone.
 */
export class VoiceSfu {
  private room: Room | null = null;
  private channelId: string | null = null;
  onStream: (id: string, stream: MediaStream | null, kind: "audio" | "screen") => void = () => {};
  onScreenEnded: () => void = () => {};

  constructor(private socket: Socket) {}

  async join(channelId: string): Promise<unknown[] | null> {
    const { data } = await api.post("/voice/token", { channelId });
    const room = new Room({ adaptiveStream: true, dynacast: true });
    this.room = room;
    this.channelId = channelId;

    room.on(RoomEvent.TrackSubscribed, (track: RemoteTrack, _pub, participant: RemoteParticipant) => {
      const stream = new MediaStream([track.mediaStreamTrack]);
      const kind =
        track.source === Track.Source.ScreenShare || track.kind === "video" ? "screen" : "audio";
      this.onStream(participant.identity, stream, kind);
    });
    room.on(RoomEvent.TrackUnsubscribed, (track: RemoteTrack, _pub, participant) => {
      const kind =
        track.source === Track.Source.ScreenShare || track.kind === "video" ? "screen" : "audio";
      this.onStream(participant.identity, null, kind);
    });
    room.on(RoomEvent.ParticipantDisconnected, (p) => {
      this.onStream(p.identity, null, "audio");
      this.onStream(p.identity, null, "screen");
    });

    await room.connect(data.url, data.token);
    await room.localParticipant.setMicrophoneEnabled(true);
    // Presenza per la sidebar (nessuna offerta mesh: gli altri client SFU la ignorano)
    this.socket.emit("voice:join", channelId, () => {});
    return [];
  }

  leave(): void {
    if (this.channelId) this.socket.emit("voice:leave", this.channelId);
    void this.room?.disconnect();
    this.room = null;
    this.channelId = null;
  }

  setMuted(muted: boolean): void {
    void this.room?.localParticipant.setMicrophoneEnabled(!muted);
  }

  async startScreenShare(): Promise<void> {
    if (!this.room || !this.channelId) return;
    await this.room.localParticipant.setScreenShareEnabled(true, { audio: true });
    this.socket.emit("voice:screen", { channelId: this.channelId, on: true });
    const pub = this.room.localParticipant.getTrackPublication(Track.Source.ScreenShare);
    const track = pub?.track?.mediaStreamTrack;
    if (track) {
      track.onended = () => this.stopScreenShare();
      this.onStream("self", new MediaStream([track]), "screen");
    }
  }

  stopScreenShare(): void {
    if (!this.room || !this.channelId) return;
    void this.room.localParticipant.setScreenShareEnabled(false);
    this.socket.emit("voice:screen", { channelId: this.channelId, on: false });
    this.onStream("self", null, "screen");
    this.onScreenEnded();
  }
}
