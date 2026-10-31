import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiFetch } from "./apiFetch";
import {
  CLOUDINARY_PRESETS,
  deliveryUrl,
  requestUploadSignature,
  uploadToCloudinary,
  type CloudinaryPreset,
} from "./cloudinary";

// Unit proof for the upload pipeline's pure/mockable pieces (03-07 Task 1):
// the signature request parses the shared contract and surfaces server errors,
// the XHR wrapper posts EXACTLY the server-signed FormData fields with ordered
// progress callbacks, and deliveryUrl builds the fixed transformation URLs.
// XMLHttpRequest is stubbed globally — jsdom's XHR never leaves the process.

vi.mock("./apiFetch", () => ({ apiFetch: vi.fn() }));

const SIG = {
  cloudName: "test-cloud",
  apiKey: "1234567890",
  timestamp: 1793438970,
  folder: "listings" as const,
  allowedFormats: ["jpg", "jpeg", "png", "webp"],
  maxFileSize: 5242880,
  signature: "abcdef1234567890",
  uploadUrl: "https://api.cloudinary.com/v1_1/test-cloud/image/upload",
};

/** Minimal XHR double: records open/send, lets tests drive upload progress,
 * onload and onerror imperatively. */
class FakeXhr {
  static instances: FakeXhr[] = [];
  upload = {
    onprogress: null as
      | ((e: {
          lengthComputable: boolean;
          loaded: number;
          total: number;
        }) => void)
      | null,
  };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  status = 0;
  responseText = "";
  method = "";
  url = "";
  body: FormData | null = null;
  constructor() {
    FakeXhr.instances.push(this);
  }
  open(method: string, url: string) {
    this.method = method;
    this.url = url;
  }
  send(body: FormData) {
    this.body = body;
  }
  fire(loaded: number, total: number, computable = true) {
    this.upload.onprogress?.({ lengthComputable: computable, loaded, total });
  }
  complete(status: number, responseText: string) {
    this.status = status;
    this.responseText = responseText;
    this.onload?.();
  }
  networkFail() {
    this.onerror?.();
  }
}

const latestXhr = () => {
  const xhr = FakeXhr.instances.at(-1);
  if (!xhr) throw new Error("no XHR was created");
  return xhr;
};

beforeEach(() => {
  FakeXhr.instances = [];
  vi.stubGlobal("XMLHttpRequest", FakeXhr as unknown as typeof XMLHttpRequest);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.mocked(apiFetch).mockReset();
});

describe("requestUploadSignature", () => {
  it("parses a valid signature payload through the shared schema", async () => {
    vi.mocked(apiFetch).mockResolvedValue(
      new Response(JSON.stringify(SIG), { status: 200 }),
    );
    await expect(requestUploadSignature()).resolves.toEqual(SIG);
    expect(vi.mocked(apiFetch)).toHaveBeenCalledWith("/api/uploads/signature", {
      method: "POST",
    });
  });

  it("throws the server's parsed error message on !ok (401)", async () => {
    vi.mocked(apiFetch).mockResolvedValue(
      new Response(
        JSON.stringify({
          error: { code: "UNAUTHORIZED", message: "Sign in to upload." },
        }),
        { status: 401 },
      ),
    );
    await expect(requestUploadSignature()).rejects.toThrow(
      "Sign in to upload.",
    );
  });
});

describe("uploadToCloudinary", () => {
  const file = new File(["bytes"], "a.jpg", { type: "image/jpeg" });
  const progress: number[] = [];
  const onProgress = (pct: number) => progress.push(pct);

  beforeEach(() => {
    progress.length = 0;
  });

  it("POSTs the exact signed FormData set to sig.uploadUrl and resolves public_id on 200", async () => {
    const pending = uploadToCloudinary(file, SIG, onProgress);
    const xhr = latestXhr();
    expect(xhr.method).toBe("POST");
    expect(xhr.url).toBe(SIG.uploadUrl);
    const form = xhr.body;
    expect(form).toBeInstanceOf(FormData);
    // The field set is exactly the server-signed params (T-03-14) — no drift.
    // Every signed param is echoed (CR-01: omitting one 401s the upload).
    expect([...(form as FormData).keys()].sort()).toEqual([
      "allowed_formats",
      "api_key",
      "file",
      "folder",
      "signature",
      "timestamp",
    ]);
    expect((form as FormData).get("file")).toBe(file);
    expect((form as FormData).get("api_key")).toBe(SIG.apiKey);
    expect((form as FormData).get("timestamp")).toBe(String(SIG.timestamp));
    expect((form as FormData).get("folder")).toBe(SIG.folder);
    expect((form as FormData).get("allowed_formats")).toBe(
      SIG.allowedFormats.join(","),
    );
    // max_file_size is never sent: Cloudinary excludes it from the
    // string-to-sign, so echoing it would 401 the upload (G-3-2).
    expect((form as FormData).get("max_file_size")).toBeNull();
    expect((form as FormData).get("signature")).toBe(SIG.signature);

    xhr.fire(40, 100);
    xhr.fire(100, 100);
    xhr.complete(200, JSON.stringify({ public_id: "listings/abc123" }));
    await expect(pending).resolves.toEqual({ publicId: "listings/abc123" });
    // Progress callbacks fired in order, as fractions of the total.
    expect(progress).toEqual([0.4, 1]);
  });

  it("ignores non-lengthComputable progress events", async () => {
    const pending = uploadToCloudinary(file, SIG, onProgress);
    const xhr = latestXhr();
    xhr.fire(50, 100, false);
    xhr.complete(200, JSON.stringify({ public_id: "listings/abc123" }));
    await pending;
    expect(progress).toEqual([]);
  });

  it("rejects with the status on a non-200 response", async () => {
    const pending = uploadToCloudinary(file, SIG, onProgress);
    latestXhr().complete(500, "");
    await expect(pending).rejects.toThrow("Upload failed (status 500)");
  });

  it("rejects on an xhr network error", async () => {
    const pending = uploadToCloudinary(file, SIG, onProgress);
    latestXhr().networkFail();
    await expect(pending).rejects.toThrow(/network/i);
  });

  it("rejects when a 200 body is not the public_id JSON", async () => {
    const pending = uploadToCloudinary(file, SIG, onProgress);
    latestXhr().complete(200, "not-json");
    await expect(pending).rejects.toThrow(/non-JSON/i);
  });
});

describe("deliveryUrl", () => {
  beforeEach(() => {
    vi.stubEnv("VITE_CLOUDINARY_CLOUD_NAME", "test-cloud");
  });

  it.each([
    ["card", "f_auto,q_auto,w_400,h_400,c_fill"],
    ["detail", "f_auto,q_auto,w_1200,h_1200,c_fill"],
    ["strip", "f_auto,q_auto,w_320,h_320,c_fill"],
  ] as Array<[CloudinaryPreset, string]>)(
    "builds the exact %s URL",
    (preset, transform) => {
      expect(deliveryUrl("listings/abc123", preset)).toBe(
        `https://res.cloudinary.com/test-cloud/image/upload/${transform}/listings/abc123`,
      );
    },
  );

  it("always carries f_auto,q_auto and never a secret — presets are pure size transforms", () => {
    for (const [preset, transform] of Object.entries(CLOUDINARY_PRESETS)) {
      const url = deliveryUrl("listings/abc123", preset as CloudinaryPreset);
      expect(url).toContain("f_auto,q_auto");
      expect(url).toContain(transform);
      expect(url).not.toMatch(/secret|api_secret/i);
    }
  });
});
