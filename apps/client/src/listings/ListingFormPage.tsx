import { zodResolver } from "@hookform/resolvers/zod";
import { Dialog } from "@base-ui/react/dialog";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CATEGORY_LABELS,
  CONDITION_LABELS,
  categoryEnum,
  conditionEnum,
  hostelEnum,
  listingCreateSchema,
  listingDetailSchema,
  listingUpdateSchema,
  type ListingDetail,
} from "@lnm/shared";
import { Loader2 } from "lucide-react";
import { useRef, useState, type FormEvent } from "react";
import { Controller, useForm } from "react-hook-form";
import { useNavigate, useParams } from "react-router-dom";
import { Alert, AlertDescription } from "@/alert";
import { Button } from "@/button";
import { Checkbox } from "@/checkbox";
import { EmptyState } from "@/components/EmptyState";
import { PageHeader } from "@/components/PageHeader";
import { Field, FieldError, FieldLabel } from "@/field";
import { Input } from "@/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/select";
import { Skeleton } from "@/skeleton";
import { Textarea } from "@/textarea";
import { apiFetch } from "../lib/apiFetch";
import { parseApiError } from "../lib/apiError";
import { listingFormSchema, type ListingForm } from "../lib/listingForm";
import { rupeesToPaise } from "../lib/priceFormat";
import {
  EMPTY_LISTING_FIELDS,
  useListingDraft,
  type ListingDraftFields,
} from "../stores/listingDraft";
import { ImageUploader, type UploadImageItem } from "./ImageUploader";

// S4 create/edit listing form (LIST-01/02, D-05..D-08): every field on ONE page —
// posting must take under 60 seconds. The RHF + zodResolver idiom follows
// CompleteProfileScreen (form schema derived from the shared contract via
// lib/listingForm.ts; the wire payload re-asserts listingCreateSchema/updateSchema
// at submit with rupeesToPaise(price) and the uploader's done publicIds in pick
// order). ImageUploader (03-07) is embedded unchanged — upload-on-select means the
// public_ids exist by submit time; submit blocks while any thumb is uploading and
// is single-flight, so double-submit is structurally impossible.
//
// D-08 draft: create mode hydrates from + persists to useListingDraft (every field
// change and every completed upload); edit mode NEVER touches the draft store —
// prefill comes only from GET /api/listings/:slug.

// Copywriting Contract rows (binding).
const NETWORK_ERROR_COPY =
  "Can't reach the marketplace. Check your connection and try again.";
const RATE_LIMIT_COPY =
  "You've reached today's posting limit. Try again tomorrow.";
const CONFLICT_HEADING = "This listing is no longer available.";
const CONFLICT_BODY = "It may have been deleted.";
const PHOTO_REQUIRED_COPY =
  "Add at least one photo — buyers shop with their eyes.";
const DRAFT_RESTORED_COPY = "Draft restored — picked up where you left off.";
const DISCARD_TITLE = "Discard draft?";
const DISCARD_BODY = "Your saved details and uploaded photos will be lost.";

// Select option maps are derived from the shared enums (02-05 pattern) — the
// shared package stays the sole owner of value sets AND display labels.
const CATEGORY_ITEMS: Record<string, string> = Object.fromEntries(
  categoryEnum.options.map((c) => [c, CATEGORY_LABELS[c]]),
);
const CONDITION_ITEMS: Record<string, string> = Object.fromEntries(
  conditionEnum.options.map((c) => [c, CONDITION_LABELS[c]]),
);
const HOSTEL_ITEMS: Record<string, string> = Object.fromEntries(
  hostelEnum.options.map((h) => [h, h]),
);

function donePublicIds(items: UploadImageItem[]): string[] {
  return items
    .filter(
      (it): it is UploadImageItem & { publicId: string } =>
        it.status === "done" && it.publicId !== null,
    )
    .map((it) => it.publicId);
}

/** Edit prefill: existing images render as done thumbs (publicIds in sortOrder). */
function detailToImages(detail: ListingDetail): UploadImageItem[] {
  return [...detail.images]
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((img) => ({
      id: img.publicId,
      publicId: img.publicId,
      status: "done" as const,
      progress: 1,
    }));
}

/** Create restore (D-08): draft publicIds come back as done thumbs — the CDN
 * strip preset renders them; no previewUrl exists for restored images. */
function draftToImages(publicIds: string[]): UploadImageItem[] {
  return publicIds.map((publicId) => ({
    id: publicId,
    publicId,
    status: "done" as const,
    progress: 1,
  }));
}

function draftHasContent(draft: {
  fields: ListingDraftFields;
  imagePublicIds: string[];
}): boolean {
  const f = draft.fields;
  return (
    draft.imagePublicIds.length > 0 ||
    f.title !== "" ||
    f.description !== "" ||
    f.category !== "" ||
    f.price !== "" ||
    f.condition !== "" ||
    f.hostel !== "" ||
    f.negotiable
  );
}

/** Non-404 prefill failure (network/5xx) — the E8 fetch-failure pattern: network
 * copy in a destructive Alert + "Try again" that re-fires the query. */
class PrefillError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "PrefillError";
    this.status = status;
  }
}

// Edit-conflict surface (UI-SPEC Copywriting Contract row): the listing vanished
// mid-edit — deleted elsewhere, tombstoned, or never owned by the viewer (404
// and isOwner=false converge here; no existence leak). Re-housed into the L2
// EmptyState geometry (18-02): the P10 GONE split precedent — the combined
// copy's words identical, first sentence as heading, the rest as body.
function EditConflictState() {
  const navigate = useNavigate();
  return (
    <EmptyState
      heading={CONFLICT_HEADING}
      body={CONFLICT_BODY}
      action={
        <Button
          type="button"
          variant="outline"
          onClick={() => navigate("/browse")}
        >
          Back to feed
        </Button>
      }
    />
  );
}

function EditPrefillError({
  error,
  onRetry,
}: {
  error: Error;
  onRetry: () => void;
}) {
  return (
    <Alert variant="destructive">
      <AlertDescription className="flex items-center justify-between gap-3">
        <span>{error.message || NETWORK_ERROR_COPY}</span>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="shrink-0"
          onClick={onRetry}
        >
          Try again
        </Button>
      </AlertDescription>
    </Alert>
  );
}

function EditFormSkeleton() {
  return (
    <div className="flex flex-col gap-6" aria-hidden="true">
      <Skeleton className="h-6 w-40" />
      <Skeleton className="h-20 w-full" />
      <Skeleton className="h-9 w-full" />
      <Skeleton className="h-9 w-full" />
    </div>
  );
}

// The form itself — mounted only once its initial values exist (create defaults
// from the draft store, edit prefill from the detail endpoint), because
// useForm defaultValues are consumed exactly once at init.
function ListingForm({
  mode,
  slug,
  initial,
}: {
  mode: "create" | "edit";
  slug?: string;
  initial?: ListingDetail;
}) {
  const isEdit = mode === "edit";
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [formError, setFormError] = useState<string | null>(null);
  const [rateLimited, setRateLimited] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [photosError, setPhotosError] = useState<string | null>(null);
  const [discardOpen, setDiscardOpen] = useState(false);
  const inFlight = useRef(false);

  // D-08 restore happens once at mount: the store rehydrated synchronously at
  // module load, so getState() here IS the persisted draft (or the expiry
  // onRehydrateStorage's cleared state).
  const [draftRestored, setDraftRestored] = useState(
    () => !isEdit && draftHasContent(useListingDraft.getState()),
  );
  const [images, setImages] = useState<UploadImageItem[]>(() =>
    isEdit
      ? detailToImages(initial as ListingDetail)
      : draftToImages(useListingDraft.getState().imagePublicIds),
  );

  const defaults: ListingForm = isEdit
    ? {
        title: initial?.title ?? "",
        description: initial?.description ?? "",
        category: initial?.category ?? "",
        price: initial ? String(initial.price / 100) : "",
        condition: initial?.condition ?? "",
        hostel: initial?.hostel ?? "",
        negotiable: initial?.negotiable ?? false,
      }
    : { ...EMPTY_LISTING_FIELDS, ...useListingDraft.getState().fields };

  const {
    register,
    control,
    handleSubmit,
    reset,
    getValues,
    formState: { errors, isSubmitting },
  } = useForm<ListingForm>({
    resolver: zodResolver(listingFormSchema),
    defaultValues: defaults,
  });

  // D-08 field persistence (create only): every field change auto-persists.
  // Per-field onChange hooks instead of a RHF watch() subscription — react-hooks
  // v7 flags watch inside effects as an incompatible-library call, and this is
  // the equally-live no-effect shape. The changed field comes from the patch
  // (event value), the rest from the form's current values.
  function persistDraftField(patch: Partial<ListingDraftFields>) {
    if (isEdit) return;
    const values = getValues();
    useListingDraft.getState().setDraft({
      fields: {
        title: patch.title ?? values.title ?? "",
        description: patch.description ?? values.description ?? "",
        category: patch.category ?? values.category ?? "",
        price: patch.price ?? values.price ?? "",
        condition: patch.condition ?? values.condition ?? "",
        hostel: patch.hostel ?? values.hostel ?? "",
        negotiable: patch.negotiable ?? values.negotiable ?? false,
      },
    });
  }

  const uploading = images.some((it) => it.status === "uploading");
  const doneIds = donePublicIds(images);

  function handleImagesChange(next: UploadImageItem[]) {
    setImages(next);
    const nextDone = donePublicIds(next);
    if (nextDone.length > 0) setPhotosError(null);
    // D-08: every completed upload (and removal) persists the done publicIds —
    // in-flight thumbs are not yet part of the draft.
    if (!isEdit) {
      useListingDraft.getState().setDraft({ imagePublicIds: nextDone });
    }
  }

  function discardDraft() {
    setDiscardOpen(false);
    reset({ ...EMPTY_LISTING_FIELDS });
    setImages([]);
    useListingDraft.getState().clearDraft();
    setDraftRestored(false);
  }

  // Submit — single-flight (double-submit structurally impossible): the
  // disabled button suppresses both clicks and Enter-key implicit submission,
  // and the inFlight ref closes any re-entrant dispatch. Ref reads/mutations
  // live in this event handler — never in render (react-hooks/refs) — so the
  // RHF callback below carries no ref access.
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    if (inFlight.current || uploading) return;
    inFlight.current = true;
    void handleSubmit(async (values) => {
      setFormError(null);
      setRateLimited(false);
      try {
        if (doneIds.length === 0) {
          setPhotosError(PHOTO_REQUIRED_COPY);
          return;
        }
        // The form schema works in strings; the wire contract re-asserts the
        // shared bounds with integer-paise price (listingUpdateSchema is the
        // same shape today — the separate name keeps the edit/create
        // divergence seam).
        const wireSchema = isEdit ? listingUpdateSchema : listingCreateSchema;
        const payload = wireSchema.safeParse({
          title: values.title,
          description: values.description,
          category: values.category,
          price: rupeesToPaise(values.price),
          condition: values.condition,
          negotiable: values.negotiable,
          hostel: values.hostel,
          imagePublicIds: doneIds,
        });
        if (!payload.success) {
          setFormError(payload.error.issues[0]?.message ?? null);
          return;
        }
        try {
          const res = await apiFetch(
            isEdit ? `/api/listings/${slug}` : "/api/listings",
            {
              method: isEdit ? "PUT" : "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(payload.data),
            },
          );
          if (!isEdit && res.status === 429) {
            // D-07 cap: the rate-limit Alert above the CTA; form state
            // (including uploaded images) is preserved — nothing else on the
            // form changes.
            setRateLimited(true);
            return;
          }
          if (isEdit && res.status === 404) {
            setConflict(true);
            return;
          }
          if (!res.ok) {
            setFormError(
              parseApiError(res.status, await res.text())?.message ??
                NETWORK_ERROR_COPY,
            );
            return;
          }
          const detail = listingDetailSchema.parse(await res.json());
          if (isEdit) {
            void queryClient.invalidateQueries({ queryKey: ["listing", slug] });
            void queryClient.invalidateQueries({ queryKey: ["my-listings"] });
          } else {
            useListingDraft.getState().clearDraft();
            void queryClient.invalidateQueries({ queryKey: ["my-listings"] });
          }
          navigate(`/listings/${detail.slug}`);
        } catch {
          setFormError(NETWORK_ERROR_COPY);
        }
      } finally {
        inFlight.current = false;
      }
    })(event);
  }

  if (conflict) {
    return (
      <main className="mx-auto w-full max-w-lg px-4 py-6">
        <EditConflictState />
      </main>
    );
  }

  return (
    <main className="mx-auto w-full max-w-lg px-4 py-6">
      <div className="flex flex-col gap-6">
        {/* PageHeader masthead (18-02): title only — no meta/actions slots; the
            bare single-column working sheet keeps its 60-second posting density. */}
        <PageHeader title={isEdit ? "Edit listing" : "Post a listing"} />

        {draftRestored && (
          <Alert>
            <AlertDescription className="flex items-center justify-between gap-3">
              <span>{DRAFT_RESTORED_COPY}</span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="shrink-0"
                onClick={() => setDiscardOpen(true)}
              >
                Discard
              </Button>
            </AlertDescription>
          </Alert>
        )}

        <form onSubmit={onSubmit} className="flex flex-col gap-6" noValidate>
          {/* (1) Photos — ImageUploader (03-07) embedded unchanged. */}
          <Field data-invalid={photosError ? true : undefined}>
            <FieldLabel>Photos</FieldLabel>
            <ImageUploader
              images={images}
              onChange={handleImagesChange}
              disabled={isSubmitting}
            />
            <FieldError errors={[{ message: photosError ?? undefined }]} />
          </Field>

          {/* (2) Fields — S4.2 with the exact contract placeholders. */}
          <Field data-invalid={errors.title ? true : undefined}>
            <FieldLabel htmlFor="title">Title</FieldLabel>
            <Input
              id="title"
              placeholder="e.g. Hero Sprint pro cycle"
              aria-invalid={errors.title ? true : undefined}
              {...register("title", {
                onChange: (e) => persistDraftField({ title: e.target.value }),
              })}
            />
            <FieldError errors={[errors.title]} />
          </Field>

          <Field data-invalid={errors.description ? true : undefined}>
            <FieldLabel htmlFor="description">Description</FieldLabel>
            <Textarea
              id="description"
              placeholder="Condition, age, what's included…"
              rows={5}
              aria-invalid={errors.description ? true : undefined}
              {...register("description", {
                onChange: (e) =>
                  persistDraftField({ description: e.target.value }),
              })}
            />
            <FieldError errors={[errors.description]} />
          </Field>

          <Controller
            control={control}
            name="category"
            render={({ field }) => (
              <Field data-invalid={errors.category ? true : undefined}>
                <FieldLabel>Category</FieldLabel>
                <Select
                  items={CATEGORY_ITEMS}
                  value={field.value || null}
                  onValueChange={(v) => {
                    field.onChange(v ?? "");
                    persistDraftField({ category: v ?? "" });
                  }}
                >
                  <SelectTrigger
                    className="w-full"
                    aria-invalid={errors.category ? true : undefined}
                  >
                    <SelectValue placeholder="Select a category" />
                  </SelectTrigger>
                  <SelectContent>
                    {categoryEnum.options.map((c) => (
                      <SelectItem key={c} value={c}>
                        {CATEGORY_LABELS[c]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FieldError errors={[errors.category]} />
              </Field>
            )}
          />

          <Field data-invalid={errors.price ? true : undefined}>
            <FieldLabel htmlFor="price">Price</FieldLabel>
            <div className="relative">
              <span
                className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-sm text-muted-foreground"
                aria-hidden="true"
              >
                ₹
              </span>
              <Input
                id="price"
                type="text"
                inputMode="numeric"
                aria-invalid={errors.price ? true : undefined}
                className="pl-6"
                {...register("price", {
                  onChange: (e) => persistDraftField({ price: e.target.value }),
                })}
              />
            </div>
            <FieldError errors={[errors.price]} />
          </Field>

          <Controller
            control={control}
            name="negotiable"
            render={({ field }) => (
              <Field orientation="horizontal">
                <Checkbox
                  id="negotiable"
                  checked={field.value}
                  onCheckedChange={(checked) => {
                    field.onChange(checked === true);
                    persistDraftField({ negotiable: checked === true });
                  }}
                />
                <FieldLabel htmlFor="negotiable">Price negotiable</FieldLabel>
              </Field>
            )}
          />

          <Controller
            control={control}
            name="condition"
            render={({ field }) => (
              <Field data-invalid={errors.condition ? true : undefined}>
                <FieldLabel>Condition</FieldLabel>
                <Select
                  items={CONDITION_ITEMS}
                  value={field.value || null}
                  onValueChange={(v) => {
                    field.onChange(v ?? "");
                    persistDraftField({ condition: v ?? "" });
                  }}
                >
                  <SelectTrigger
                    className="w-full"
                    aria-invalid={errors.condition ? true : undefined}
                  >
                    <SelectValue placeholder="Select a condition" />
                  </SelectTrigger>
                  <SelectContent>
                    {conditionEnum.options.map((c) => (
                      <SelectItem key={c} value={c}>
                        {CONDITION_LABELS[c]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FieldError errors={[errors.condition]} />
              </Field>
            )}
          />

          <Controller
            control={control}
            name="hostel"
            render={({ field }) => (
              <Field data-invalid={errors.hostel ? true : undefined}>
                <FieldLabel>Hostel</FieldLabel>
                <Select
                  items={HOSTEL_ITEMS}
                  value={field.value || null}
                  onValueChange={(v) => {
                    field.onChange(v ?? "");
                    persistDraftField({ hostel: v ?? "" });
                  }}
                >
                  <SelectTrigger
                    className="w-full"
                    aria-invalid={errors.hostel ? true : undefined}
                  >
                    <SelectValue placeholder="Select a hostel" />
                  </SelectTrigger>
                  <SelectContent>
                    {hostelEnum.options.map((h) => (
                      <SelectItem key={h} value={h}>
                        {h}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FieldError errors={[errors.hostel]} />
              </Field>
            )}
          />

          {/* (3) Submit — destructive rate-limit/error Alerts sit above the CTA. */}
          {rateLimited && (
            <Alert variant="destructive">
              <AlertDescription>{RATE_LIMIT_COPY}</AlertDescription>
            </Alert>
          )}
          {formError && (
            <Alert variant="destructive">
              <AlertDescription>{formError}</AlertDescription>
            </Alert>
          )}
          <Button
            type="submit"
            className="w-full"
            disabled={isSubmitting || uploading}
            aria-busy={isSubmitting || uploading || undefined}
          >
            {isSubmitting && (
              <Loader2 aria-hidden="true" className="animate-spin" />
            )}
            {isSubmitting
              ? isEdit
                ? "Saving…"
                : "Posting…"
              : isEdit
                ? "Save changes"
                : "Post listing"}
          </Button>
        </form>
      </div>

      {/* Discard-draft destructive confirmation (ProfileScreen dialog precedent). */}
      <Dialog.Root open={discardOpen} onOpenChange={setDiscardOpen}>
        <Dialog.Portal>
          <Dialog.Backdrop className="fixed inset-0 bg-black/50 transition-none duration-(--motion-enter) ease-(--ease-standard) data-open:animate-in data-open:fade-in data-closed:animate-out data-closed:duration-(--motion-exit) data-closed:fade-out" />
          <Dialog.Popup className="fixed top-1/2 left-1/2 flex w-full max-w-sm -translate-x-1/2 -translate-y-1/2 flex-col gap-4 rounded-xl bg-card p-6 text-card-foreground ring-1 ring-foreground/10 transition-none duration-(--motion-enter) ease-(--ease-standard) data-open:animate-in data-open:fade-in data-open:slide-in-from-bottom-2 data-closed:animate-out data-closed:duration-(--motion-exit) data-closed:fade-out data-closed:slide-out-to-bottom-2">
            <Dialog.Title className="font-heading text-xl font-semibold">
              {DISCARD_TITLE}
            </Dialog.Title>
            <Dialog.Description className="text-sm text-muted-foreground">
              {DISCARD_BODY}
            </Dialog.Description>
            <div className="flex justify-end gap-2">
              <Dialog.Close render={<Button variant="outline" />}>
                Keep editing
              </Dialog.Close>
              <Button variant="destructive" onClick={discardDraft}>
                Discard draft
              </Button>
            </div>
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
    </main>
  );
}

// Route entry (S4): create hydrates from the draft store; edit prefills from the
// detail endpoint and gates on ownership BEFORE mounting the form — a foreign or
// vanished listing renders the edit-conflict state, never a prefilled form.
export function ListingFormPage({
  mode,
  slug: slugProp,
}: {
  mode: "create" | "edit";
  slug?: string;
}) {
  const params = useParams();
  const slug = slugProp ?? params.slug;

  const edit = useQuery({
    queryKey: ["listing", slug],
    enabled: mode === "edit",
    queryFn: async () => {
      const res = await apiFetch(`/api/listings/${slug}`);
      if (!res.ok) {
        throw new PrefillError(
          res.status,
          parseApiError(res.status, await res.text())?.message ??
            NETWORK_ERROR_COPY,
        );
      }
      return listingDetailSchema.parse(await res.json());
    },
  });

  if (mode === "edit") {
    if (edit.isPending) {
      return (
        <main className="mx-auto w-full max-w-lg px-4 py-6">
          <EditFormSkeleton />
        </main>
      );
    }
    if (edit.isError) {
      if (edit.error instanceof PrefillError && edit.error.status === 404) {
        return (
          <main className="mx-auto w-full max-w-lg px-4 py-6">
            <EditConflictState />
          </main>
        );
      }
      return (
        <main className="mx-auto w-full max-w-lg px-4 py-6">
          <EditPrefillError
            error={edit.error}
            onRetry={() => void edit.refetch()}
          />
        </main>
      );
    }
    if (!edit.data.isOwner) {
      return (
        <main className="mx-auto w-full max-w-lg px-4 py-6">
          <EditConflictState />
        </main>
      );
    }
    return (
      <ListingForm key={slug} mode="edit" slug={slug} initial={edit.data} />
    );
  }

  return <ListingForm mode="create" />;
}
