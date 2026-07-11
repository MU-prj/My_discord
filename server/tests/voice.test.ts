import { describe, it, expect } from "vitest";
import { buildVoiceToken } from "../src/routes/voice";

function decodeJwtPayload(token: string): Record<string, unknown> {
  return JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString());
}

describe("token vocale LiveKit", () => {
  const API_KEY = "nebula-key";
  const API_SECRET = "segreto-di-test-lungo-almeno-32-caratteri!!";

  it("emette un JWT con identità e stanza corrette", async () => {
    const token = await buildVoiceToken(API_KEY, API_SECRET, "canale-42", "user-1", "mario");
    const payload = decodeJwtPayload(token) as {
      sub: string;
      iss: string;
      name: string;
      video: { room: string; roomJoin: boolean; canPublish: boolean; canPublishData: boolean };
    };
    expect(payload.sub).toBe("user-1");
    expect(payload.iss).toBe(API_KEY);
    expect(payload.name).toBe("mario");
    expect(payload.video.room).toBe("canale-42");
    expect(payload.video.roomJoin).toBe(true);
    expect(payload.video.canPublish).toBe(true);
    expect(payload.video.canPublishData).toBe(false);
  });

  it("stanze diverse producono grant diversi", async () => {
    const a = decodeJwtPayload(
      await buildVoiceToken(API_KEY, API_SECRET, "stanza-a", "u", "u")
    ) as { video: { room: string } };
    const b = decodeJwtPayload(
      await buildVoiceToken(API_KEY, API_SECRET, "stanza-b", "u", "u")
    ) as { video: { room: string } };
    expect(a.video.room).not.toBe(b.video.room);
  });
});
