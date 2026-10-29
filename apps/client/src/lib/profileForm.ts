import { profileUpdateSchema } from "@lnm/shared";
import { z } from "zod";

// The profile FORM contract (shared by the completion screen and the edit form):
// the Select works in strings; the shared wire contract (profileUpdateSchema)
// re-asserts the exact shape — enum hostel, number batch — at submit. Option
// VALUES are derived from the shared contract (shape.hostel.options), so the
// contract stays the sole owner (A8).
export const profileFormSchema = z.object({
  displayName: profileUpdateSchema.shape.displayName,
  hostel: z.string().min(1, "Select your hostel"),
  batch: z.string().min(1, "Select your batch"),
});

export type ProfileForm = z.infer<typeof profileFormSchema>;
