import { listingCreateSchema } from "@lnm/shared";
import { z } from "zod";

// The listing FORM contract (shared by the create and edit forms — the
// lib/profileForm.ts analog, 02-05 pattern): Selects and the price input work in
// STRINGS; the shared wire contract (listingCreateSchema / listingUpdateSchema)
// re-asserts the exact shape — enum category/condition/hostel, integer-paise
// price — at submit, with rupeesToPaise converting the entered rupees and the
// uploader state supplying imagePublicIds. Field SHAPES are derived from the
// shared contract (shape.title / shape.description), so the shared package stays
// the sole owner of the bounds — no re-declared limits here (A8 discipline).
export const listingFormSchema = z.object({
  title: listingCreateSchema.shape.title,
  description: listingCreateSchema.shape.description,
  category: z.string().min(1, "Select a category"),
  price: z
    .string()
    .min(1, "Enter a price")
    .regex(/^\d+$/, "Enter a valid price"),
  condition: z.string().min(1, "Select a condition"),
  hostel: z.string().min(1, "Select a hostel"),
  negotiable: z.boolean(),
});

export type ListingForm = z.infer<typeof listingFormSchema>;
