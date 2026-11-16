import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { renderListings } from "../test/listings-ui";
import {
  compressImage,
  requestUploadSignature,
  uploadToCloudinary,
} from "../lib/cloudinary";
import { ImageUploader, type UploadImageItem } from "./ImageUploader";

// S4 photos contract in isolation (03-07 Task 2): parallel upload-on-pick with
// per-thumb progress, retry-with-retained-File, pick-ordered strip with ✕
// remove + auto-Cover promotion, and the client pre-checks (T-03-16) firing
// before any signature request. The cloudinary I/O seams are mocked with a
// controllable pending map; deliveryUrl/CLOUDINARY_PRESETS/FILE_CONSTANTS stay
// real so the strip preset wiring is asserted against the genuine URL builder.

const uploads = vi.hoisted(() => ({
  pending: new Map<
    string,
    { resolve: (v: { publicId: string }) => void; reject: (e: Error) => void }
  >(),
}));

vi.mock("../lib/cloudinary", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/cloudinary")>();
  return {
    ...actual,
    compressImage: vi.fn(async (file: File) => file),
    requestUploadSignature: vi.fn(async () => ({
      cloudName: "test-cloud",
      apiKey: "key-123",
      timestamp: 1793438970,
      folder: "listings" as const,
      allowedFormats: ["jpg", "jpeg", "png", "webp"],
      signature: "sig-abc",
      uploadUrl: "https://api.cloudinary.com/v1_1/test-cloud/image/upload",
    })),
    uploadToCloudinary: vi.fn(
      (file: File, _sig: unknown, onProgress: (pct: number) => void) => {
        onProgress(0.5);
        return new Promise<{ publicId: string }>((resolve, reject) => {
          uploads.pending.set(file.name, { resolve, reject });
        });
      },
    ),
  };
});

vi.stubEnv("VITE_CLOUDINARY_CLOUD_NAME", "test-cloud");

const STRIP_BASE =
  "https://res.cloudinary.com/test-cloud/image/upload/f_auto,q_auto,w_320,h_320,c_fill";

function file(name: string, type = "image/jpeg", size = 10): File {
  return new File([new ArrayBuffer(size)], name, { type });
}

function Harness() {
  const [images, setImages] = useState<UploadImageItem[]>([]);
  return <ImageUploader images={images} onChange={setImages} />;
}

function fileInput() {
  const input = document.querySelector('input[type="file"]');
  if (!(input instanceof HTMLInputElement)) throw new Error("no file input");
  return input;
}

beforeAll(() => {
  // jsdom has no object URL implementation — the pick-time preview URLs are
  // stubbed so thumbs carry a src while uploading.
  Object.defineProperty(URL, "createObjectURL", {
    value: vi.fn(() => "blob:preview"),
    writable: true,
    configurable: true,
  });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  uploads.pending.clear();
});

describe("ImageUploader — parallel upload-on-pick (D-05)", () => {
  it("starts both uploads on pick, renders per-thumb progress, commits publicIds in pick order", async () => {
    const user = userEvent.setup();
    renderListings(<Harness />);
    expect(screen.getByText("0 of 8")).toBeTruthy();
    await user.upload(fileInput(), [file("a.jpg"), file("b.png", "image/png")]);
    // Both pipelines started before either resolves — parallel, no staging.
    await waitFor(() => expect(uploadToCloudinary).toHaveBeenCalledTimes(2));
    expect(compressImage).toHaveBeenCalledTimes(2);
    expect(requestUploadSignature).toHaveBeenCalledTimes(2);
    expect(screen.getByText("2 of 8")).toBeTruthy();
    // Per-thumb progress: each bar reads 50% while its upload is in flight.
    await waitFor(() =>
      expect(
        screen
          .getAllByRole("progressbar")
          .map((bar) => bar.getAttribute("aria-valuenow")),
      ).toEqual(["50", "50"]),
    );
    await act(async () => {
      uploads.pending.get("a.jpg")?.resolve({ publicId: "listings/aaa" });
      uploads.pending.get("b.png")?.resolve({ publicId: "listings/bbb" });
    });
    expect(await screen.findByAltText("Photo 1")).toBeTruthy();
    expect(screen.getByAltText("Photo 2")).toBeTruthy();
    // Pick order is commit order: the strip's srcs follow the pick sequence.
    const srcs = screen
      .getAllByAltText(/^Photo \d+$/)
      .map((img) => img.getAttribute("src"));
    expect(srcs).toEqual([
      `${STRIP_BASE}/listings/aaa`,
      `${STRIP_BASE}/listings/bbb`,
    ]);
    // Done thumbs render the deliveryUrl strip preset (w_320,h_320,c_fill).
    expect(srcs.every((src) => src?.includes("w_320,h_320,c_fill"))).toBe(true);
  });
});

describe("ImageUploader — failure isolation + retry (E8)", () => {
  it("one failure shows the retry ring + strip copy while the other thumb completes; retry reuses the retained File", async () => {
    const user = userEvent.setup();
    renderListings(<Harness />);
    await user.upload(fileInput(), [file("a.jpg"), file("b.png", "image/png")]);
    await waitFor(() => expect(uploadToCloudinary).toHaveBeenCalledTimes(2));
    await act(async () => {
      uploads.pending.get("a.jpg")?.resolve({ publicId: "listings/aaa" });
      uploads.pending
        .get("b.png")
        ?.reject(new Error("Upload failed (status 500)"));
    });
    // Thumb 1 completed independently while thumb 2 failed.
    expect(await screen.findByAltText("Photo 1")).toBeTruthy();
    expect(
      await screen.findByText("Upload failed — tap to retry."),
    ).toBeTruthy();
    const retry = screen.getByRole("button", { name: "Retry photo 2" });
    expect(retry.className).toContain("ring-destructive");
    // Tap-to-retry re-runs the pipeline with the retained File (no re-pick).
    await user.click(retry);
    await waitFor(() => expect(uploadToCloudinary).toHaveBeenCalledTimes(3));
    const retriedFile = vi.mocked(uploadToCloudinary).mock.calls[2]?.[0];
    expect(retriedFile?.name).toBe("b.png");
    await act(async () => {
      uploads.pending.get("b.png")?.resolve({ publicId: "listings/bbb" });
    });
    expect(await screen.findByAltText("Photo 2")).toBeTruthy();
    expect(screen.getByAltText("Photo 2").getAttribute("src")).toBe(
      `${STRIP_BASE}/listings/bbb`,
    );
    expect(screen.queryByText("Upload failed — tap to retry.")).toBeNull();
  });
});

describe("ImageUploader — dropzone drag-over flip (D-03)", () => {
  function findDropzone() {
    // The flex-col spans concatenate without whitespace ("Add photosUp to 8").
    return screen.getByRole("button", { name: "Add photosUp to 8" });
  }

  it("flips the dropzone border to primary while a drag hovers and reverts on leave", () => {
    renderListings(<Harness />);
    const dropzone = findDropzone();
    // At rest the dashed cell keeps the muted border token.
    expect(dropzone.className).toContain("border-border");
    expect(dropzone.className).not.toContain("border-primary");
    fireEvent.dragOver(dropzone);
    expect(dropzone.className).toContain("border-primary");
    expect(dropzone.className).not.toContain("border-border");
    fireEvent.dragLeave(dropzone);
    expect(dropzone.className).toContain("border-border");
    expect(dropzone.className).not.toContain("border-primary");
  });

  it("hands dropped files to the same validated pick pipeline — cap pre-check applies (T-18-05)", async () => {
    const user = userEvent.setup();
    renderListings(<Harness />);
    const dropzone = findDropzone();
    // Happy path: one dropped file enters the existing pipeline unchanged.
    fireEvent.dragOver(dropzone);
    fireEvent.drop(dropzone, {
      dataTransfer: { files: [file("dropped.jpg")] },
    });
    // The flip reverts on drop.
    expect(dropzone.className).toContain("border-border");
    expect(dropzone.className).not.toContain("border-primary");
    expect(await screen.findByAltText("Photo 1")).toBeTruthy();
    expect(screen.getByText("1 of 8")).toBeTruthy();
    // Cap: dropping onto a full strip rides the SAME 8-photo pre-check — the
    // reject notice fires and no 9th upload is ever requested.
    const seven = Array.from({ length: 7 }, (_, i) => file(`g${i}.jpg`));
    await user.upload(fileInput(), seven);
    await waitFor(() => expect(uploadToCloudinary).toHaveBeenCalledTimes(8));
    fireEvent.drop(dropzone, {
      dataTransfer: { files: [file("extra.jpg")] },
    });
    expect(
      screen.getByText("Up to 8 photos, 5 MB each — try a smaller file."),
    ).toBeTruthy();
    expect(uploadToCloudinary).toHaveBeenCalledTimes(8);
    expect(screen.queryByAltText("Photo 9")).toBeNull();
  });
});

describe("ImageUploader — remove + auto-cover promotion (D-06)", () => {
  it("drops the removed thumb and promotes the next one to Cover", async () => {
    const user = userEvent.setup();
    renderListings(<Harness />);
    await user.upload(fileInput(), [file("a.jpg"), file("b.png", "image/png")]);
    await waitFor(() => expect(uploadToCloudinary).toHaveBeenCalledTimes(2));
    await act(async () => {
      uploads.pending.get("a.jpg")?.resolve({ publicId: "listings/aaa" });
      uploads.pending.get("b.png")?.resolve({ publicId: "listings/bbb" });
    });
    await screen.findByAltText("Photo 2");
    expect(screen.getByText("Cover")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Remove photo 1" }));
    // The remaining thumb is now position 1 — its label, src, and Cover marker.
    const survivor = await screen.findByAltText("Photo 1");
    expect(survivor.getAttribute("src")).toBe(`${STRIP_BASE}/listings/bbb`);
    expect(screen.getByText("Cover")).toBeTruthy();
    expect(screen.getByText("1 of 8")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Remove photo 2" })).toBeNull();
  });
});

describe("ImageUploader — client pre-checks (T-03-16)", () => {
  it("rejects a 9th pick with the cap copy and never requests a signature", async () => {
    const user = userEvent.setup();
    renderListings(<Harness />);
    const eight = Array.from({ length: 8 }, (_, i) => file(`f${i}.jpg`));
    await user.upload(fileInput(), eight);
    await waitFor(() => expect(uploadToCloudinary).toHaveBeenCalledTimes(8));
    expect(screen.getByText("8 of 8")).toBeTruthy();
    await user.upload(fileInput(), [file("extra.jpg")]);
    expect(
      screen.getByText("Up to 8 photos, 5 MB each — try a smaller file."),
    ).toBeTruthy();
    expect(uploadToCloudinary).toHaveBeenCalledTimes(8);
    expect(screen.queryByAltText("Photo 9")).toBeNull();
  });

  it("rejects wrong types and oversize files before any signature request", async () => {
    const user = userEvent.setup();
    renderListings(<Harness />);
    const big = new File([new ArrayBuffer(5 * 1024 * 1024 + 1)], "big.jpg", {
      type: "image/jpeg",
    });
    await user.upload(fileInput(), [file("doc.pdf", "application/pdf"), big]);
    expect(
      screen.getByText("Up to 8 photos, 5 MB each — try a smaller file."),
    ).toBeTruthy();
    expect(compressImage).not.toHaveBeenCalled();
    expect(requestUploadSignature).not.toHaveBeenCalled();
    expect(uploadToCloudinary).not.toHaveBeenCalled();
    expect(screen.queryByAltText(/^Photo \d+$/)).toBeNull();
  });
});
