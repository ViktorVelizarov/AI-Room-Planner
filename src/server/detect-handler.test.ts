import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MissingApiKeyError } from "../ai";
import type { GenerateFn, ModelAnswer } from "../ai";
import type { ApiFailure, DetectResponse } from "../shared/api";
import { MAX_PHOTOS, MAX_PHOTO_BYTES, MAX_TOTAL_PHOTO_BYTES } from "../shared/photo";
import { createDetectHandler } from "./detect-handler";

const sofa = {
  label: "sofa",
  width_cm: 200,
  depth_cm: 90,
  height_cm: 85,
  color: "dark grey",
  material: "fabric",
} as const;

const goodAnswer: ModelAnswer = { text: JSON.stringify({ items: [sofa] }) };
const badAnswer: ModelAnswer = { text: "not json" };

const photoBytes = new Uint8Array([1, 2, 3, 4, 5]);
const jpeg = (bytes: Uint8Array<ArrayBuffer> = photoBytes) =>
  new File([bytes], "room.jpg", { type: "image/jpeg" });

function requestWithPhotos(photos: (File | string)[], headers: Record<string, string> = {}) {
  const form = new FormData();
  for (const photo of photos) form.append("photo", photo);
  return new Request("http://localhost/api/detect", { method: "POST", body: form, headers });
}

const requestWith = (photo?: File | string, headers: Record<string, string> = {}) =>
  requestWithPhotos(photo === undefined ? [] : [photo], headers);

const failure = async (res: Response) => (await res.json()) as ApiFailure;

describe("POST /api/detect", () => {
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {}); // expected failures are logged
  });
  afterEach(() => vi.restoreAllMocks());

  const setup = (...answers: ModelAnswer[]) => {
    const generate = vi.fn<GenerateFn>();
    for (const answer of answers) generate.mockResolvedValueOnce(answer);
    return { generate, POST: createDetectHandler({ generate }) };
  };

  describe("a valid photo", () => {
    it("returns the furniture after one call", async () => {
      const { generate, POST } = setup(goodAnswer);

      const res = await POST(requestWith(jpeg()));

      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(await res.json()).toEqual({
        items: [sofa],
        unsupported: 0,
      } satisfies DetectResponse);
      expect(res.headers.get("set-cookie")).toBeNull();
      expect(generate).toHaveBeenCalledTimes(1);
      expect(generate).toHaveBeenCalledWith([
        { data: Buffer.from(photoBytes).toString("base64"), mimeType: "image/jpeg" },
      ]);
    });

    it("sends several photos of a room together, in order, as one call", async () => {
      const { generate, POST } = setup(goodAnswer);
      const png = new File([new Uint8Array([9, 9])], "b.png", { type: "image/png" });

      const res = await POST(requestWithPhotos([jpeg(), png]));

      expect(res.status).toBe(200);
      expect(generate).toHaveBeenCalledTimes(1);
      expect(generate).toHaveBeenCalledWith([
        { data: Buffer.from(photoBytes).toString("base64"), mimeType: "image/jpeg" },
        { data: Buffer.from([9, 9]).toString("base64"), mimeType: "image/png" },
      ]);
    });

    it("asks again once when the first answer cannot be used", async () => {
      const { generate, POST } = setup(badAnswer, goodAnswer);

      const res = await POST(requestWith(jpeg()));

      expect(res.status).toBe(200);
      expect(generate).toHaveBeenCalledTimes(2);
    });

    it("leaves out items of an unsupported type", async () => {
      const tv = { ...sofa, label: "other" };
      const { POST } = setup({ text: JSON.stringify({ items: [tv, sofa] }) });

      const body = (await (await POST(requestWith(jpeg()))).json()) as DetectResponse;

      expect(body.items).toEqual([sofa]);
      expect(body.unsupported).toBe(1);
    });
  });

  describe("no limit on the calls", () => {
    it("answers a browser that still has the count of the old limit of 10 calls, and sets no cookie", async () => {
      const { generate, POST } = setup(goodAnswer);

      const res = await POST(requestWith(jpeg(), { cookie: "ai_calls=10" }));

      expect(res.status).toBe(200);
      expect(generate).toHaveBeenCalledTimes(1);
      expect(res.headers.get("set-cookie")).toBeNull();
    });

    it("answers many requests one after the other", async () => {
      const generate = vi.fn<GenerateFn>().mockResolvedValue(goodAnswer);
      const POST = createDetectHandler({ generate });

      for (let i = 0; i < 15; i++) expect((await POST(requestWith(jpeg()))).status).toBe(200);
      expect(generate).toHaveBeenCalledTimes(15);
    });
  });

  describe("a request that is not a usable photo", () => {
    it.each([
      ["no photo field", () => requestWith(undefined)],
      ["a text value instead of a file", () => requestWith("sofa")],
      [
        "a body that is not form data",
        () =>
          new Request("http://localhost/api/detect", {
            method: "POST",
            body: JSON.stringify({ photo: "x" }),
            headers: { "content-type": "application/json" },
          }),
      ],
    ])("rejects %s", async (_name, makeRequest) => {
      const { generate, POST } = setup(goodAnswer);

      const res = await POST(makeRequest());

      expect(res.status).toBe(400);
      expect((await failure(res)).error.code).toBe("invalid_photo");
      expect(generate).not.toHaveBeenCalled();
    });

    it("rejects a file type that is not supported", async () => {
      const { generate, POST } = setup(goodAnswer);

      const res = await POST(requestWith(new File([photoBytes], "a.gif", { type: "image/gif" })));

      expect(res.status).toBe(400);
      expect((await failure(res)).error).toEqual({
        code: "invalid_photo",
        message: "Only JPG, PNG and WebP photos are supported.",
      });
      expect(generate).not.toHaveBeenCalled();
    });

    it(`rejects more than ${MAX_PHOTOS} photos`, async () => {
      const { generate, POST } = setup(goodAnswer);

      const res = await POST(requestWithPhotos(Array.from({ length: MAX_PHOTOS + 1 }, () => jpeg())));

      expect(res.status).toBe(400);
      expect((await failure(res)).error).toEqual({
        code: "invalid_photo",
        message: "You can send up to 5 photos at once.",
      });
      expect(generate).not.toHaveBeenCalled();
    });

    it("rejects the whole request when one of the photos is not usable", async () => {
      const { generate, POST } = setup(goodAnswer);
      const gif = new File([photoBytes], "a.gif", { type: "image/gif" });

      const res = await POST(requestWithPhotos([jpeg(), gif]));

      expect(res.status).toBe(400);
      expect(generate).not.toHaveBeenCalled();
    });

    it("rejects photos that are too large together, even if each is within its limit", async () => {
      const { generate, POST } = setup(goodAnswer);
      const eightMb = () => jpeg(new Uint8Array(8 * 1024 * 1024));
      expect(2 * 8 * 1024 * 1024).toBeGreaterThan(MAX_TOTAL_PHOTO_BYTES);

      const res = await POST(requestWithPhotos([eightMb(), eightMb()]));

      expect(res.status).toBe(413);
      expect((await failure(res)).error.code).toBe("photo_too_large");
      expect(generate).not.toHaveBeenCalled();
    });

    it("rejects a photo over the size limit", async () => {
      const { generate, POST } = setup(goodAnswer);

      const res = await POST(requestWith(jpeg(new Uint8Array(MAX_PHOTO_BYTES + 1))));

      expect(res.status).toBe(413);
      expect((await failure(res)).error.code).toBe("photo_too_large");
      expect(generate).not.toHaveBeenCalled();
    });

    it("rejects an upload that announces a huge size before reading it", async () => {
      const { generate, POST } = setup(goodAnswer);

      const res = await POST(
        requestWith(jpeg(), { "content-length": String(MAX_PHOTO_BYTES * 3) }),
      );

      expect(res.status).toBe(413);
      expect(generate).not.toHaveBeenCalled();
    });
  });

  describe("when the AI side fails", () => {
    it("reports an unreadable photo after two invalid answers", async () => {
      const { generate, POST } = setup(badAnswer, badAnswer);

      const res = await POST(requestWith(jpeg()));

      expect(res.status).toBe(502);
      expect(await failure(res)).toEqual({
        error: {
          code: "invalid_answer",
          message: "The AI could not read this photo reliably. Please try again.",
        },
      });
      expect(generate).toHaveBeenCalledTimes(2);
    });

    it("hides the provider's error text from the user", async () => {
      const generate = vi
        .fn<GenerateFn>()
        .mockRejectedValue(new Error("403 key=SECRET-KEY-123 is not allowed"));
      const POST = createDetectHandler({ generate });

      const res = await POST(requestWith(jpeg()));
      const text = await res.text();

      expect(res.status).toBe(503);
      expect(text).toContain("ai_unavailable");
      expect(text).not.toContain("SECRET-KEY-123");
      expect(generate).toHaveBeenCalledTimes(1); // call errors are not retried
    });

    it("says only that the server is not set up when the API key is missing", async () => {
      const generate = vi.fn<GenerateFn>().mockRejectedValue(new MissingApiKeyError("GEMINI_API_KEY"));
      const POST = createDetectHandler({ generate });

      const res = await POST(requestWith(jpeg()));
      const text = await res.text();

      expect(res.status).toBe(500);
      expect(text).toContain("server_misconfigured");
      expect(text).not.toContain("GEMINI_API_KEY");
    });

    it("does not give away the name of Claude's key either", async () => {
      const generate = vi.fn<GenerateFn>().mockRejectedValue(new MissingApiKeyError("ANTHROPIC_API_KEY"));
      const POST = createDetectHandler({ generate });

      const res = await POST(requestWith(jpeg()));
      const text = await res.text();

      expect(res.status).toBe(500);
      expect(text).toContain("server_misconfigured");
      expect(text).not.toContain("ANTHROPIC_API_KEY");
    });
  });
});
