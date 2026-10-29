import { sessionResponseSchema, type SessionUser } from "@lnm/shared";
import { create } from "zustand";

// Session store (AUTH-02 client half, Pattern 5): the ONE piece of client state the
// fetch wrapper needs outside React — vanilla getState() is the whole point. The
// server payload is parsed through the SHARED session contract here; the client
// never invents a session shape (SC3). profileComplete is server-derived (D-04) and
// only it decides authenticated vs needs-profile.
export type SessionStatus =
  "loading" | "authenticated" | "needs-profile" | "anonymous";

interface SessionState {
  status: SessionStatus;
  user: SessionUser | null;
  /** Parse the raw server payload through sessionResponseSchema, then store it. */
  setSession: (payload: unknown) => void;
  setAnonymous: () => void;
}

export const useSession = create<SessionState>()((set) => ({
  status: "loading",
  user: null,
  setSession: (payload) => {
    const parsed = sessionResponseSchema.parse(payload);
    set({
      status: parsed.profileComplete ? "authenticated" : "needs-profile",
      user: parsed.user,
    });
  },
  setAnonymous: () => set({ status: "anonymous", user: null }),
}));
