import "server-only";
import {
  DetectionError,
  MissingApiKeyError,
  detectFurniture,
  generateWithClaude,
  type GenerateFn,
} from "../ai";
import type { ApiErrorCode, ApiFailure, DetectResponse } from "../shared/api";
import { MAX_TOTAL_PHOTO_BYTES, checkPhotoSet } from "../shared/photo";

// Room for the multipart envelope around photos that add up to exactly the size limit.
const FORM_OVERHEAD_BYTES = 1024 * 1024;

type Options = {
  /** The model call. Replaced in tests so they need no network. */
  generate?: GenerateFn;
};

/**
 * Builds the POST handler for /api/detect: the photos of one room in, the detected furniture out. Error messages are written for
 * the user; details (provider errors, keys) stay in the server log.
 */
export function createDetectHandler({
  generate = generateWithClaude,
}: Options = {}) {
  return async function POST(request: Request): Promise<Response> {
    const respond = (body: DetectResponse | ApiFailure, status: number) =>
      Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
    const fail = (code: ApiErrorCode, message: string, status: number) =>
      respond({ error: { code, message } }, status);

    const declaredBytes = Number(request.headers.get("content-length"));
    if (declaredBytes > MAX_TOTAL_PHOTO_BYTES + FORM_OVERHEAD_BYTES) {
      return fail("photo_too_large", "The photos are too large.", 413);
    }

    let entries: FormDataEntryValue[];
    try {
      entries = (await request.formData()).getAll("photo");
    } catch {
      entries = [];
    }
    const photos = entries.filter((entry) => typeof entry !== "string");
    if (photos.length < entries.length) {
      return fail("invalid_photo", "Send the photos as files.", 400);
    }

    const check = checkPhotoSet(photos);
    if (!check.ok) {
      return fail(check.code, check.message, check.code === "photo_too_large" ? 413 : 400);
    }

    const images = await Promise.all(
      photos.map(async (photo, i) => ({
        data: Buffer.from(await photo.arrayBuffer()).toString("base64"),
        mimeType: check.types[i],
      })),
    );

    try {
      const result = await detectFurniture(images, generate);
      return respond({ items: result.items, unsupported: result.unsupported }, 200);
    } catch (error) {
      if (error instanceof DetectionError) {
        console.error("[detect] invalid answers from the model:", error.reasons);
        return fail(
          "invalid_answer",
          "The AI could not read this photo reliably. Please try again.",
          502,
        );
      }
      if (error instanceof MissingApiKeyError) {
        console.error("[detect]", error.message);
        return fail(
          "server_misconfigured",
          "The server is not set up for AI requests yet.",
          500,
        );
      }
      console.error("[detect] the model call failed:", error);
      return fail(
        "ai_unavailable",
        "The AI service is not available right now. Please try again in a moment.",
        503,
      );
    }
  };
}
