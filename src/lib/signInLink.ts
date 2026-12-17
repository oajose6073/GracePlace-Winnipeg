/**
 * Sign-in links in the token-hash format:
 *   https://graceplacewpg.ca/admin?token_hash=...&type=email
 * (type is email, magiclink or invite). The Supabase email templates are
 * shared with GracePlace Words, so these links come straight to /admin
 * instead of through the Site URL.
 *
 * Pure apart from the dependencies passed in, so it can be unit-tested.
 */

export const LINK_TYPES = ["email", "magiclink", "invite"] as const;
export type LinkType = (typeof LINK_TYPES)[number];

export const LINK_EXPIRED = "This sign-in link has expired or was already used. Request a new one below.";
export const LINK_INCOMPLETE = "This sign-in link is incomplete. Request a new one below.";
export const LINK_UNSUPPORTED = "This link can't be used to sign in here. Request a new one below.";
export const LINK_UNREACHABLE =
  "We could not check this sign-in link right now. Open the link from your email again, or request a new one below.";

export type LinkParams =
  | { kind: "none" }
  | { kind: "incomplete" }
  | { kind: "unsupported"; type: string }
  | { kind: "verify"; tokenHash: string; type: LinkType };

export type LinkOutcome = { status: "none" } | { status: "signed-in" } | { status: "failed"; message: string };

const PARAMS = ["token_hash", "type"] as const;

/** What the query string asks for. */
export function readLinkParams(search: string): LinkParams {
  const q = new URLSearchParams(search);
  const tokenHash = q.get("token_hash")?.trim() ?? "";
  const type = q.get("type")?.trim() ?? "";
  if (!q.has("token_hash") && !q.has("type")) return { kind: "none" };
  if (!tokenHash || !type) return { kind: "incomplete" };
  if (!(LINK_TYPES as readonly string[]).includes(type)) return { kind: "unsupported", type };
  return { kind: "verify", tokenHash, type: type as LinkType };
}

/** The same address without token_hash and type (other parameters and the hash are kept). */
export function addressWithoutLinkParams(loc: { pathname: string; search: string; hash: string }): string {
  const q = new URLSearchParams(loc.search);
  for (const p of PARAMS) q.delete(p);
  const rest = q.toString();
  return `${loc.pathname}${rest ? `?${rest}` : ""}${loc.hash}`;
}

/** The parts of an AuthError this module looks at. */
type VerifyError = { status?: number; code?: string; message?: string } | null;

export type LinkDeps = {
  location: { pathname: string; search: string; hash: string };
  replaceState: (url: string) => void;
  verifyOtp: (params: { token_hash: string; type: LinkType }) => Promise<{ error: VerifyError }>;
};

/**
 * Handles a sign-in link in the address, if there is one. The token is taken
 * out of the address bar before it is sent for checking, so it never stays in
 * the address or the history, whatever happens next.
 */
export async function consumeSignInLink({ location, replaceState, verifyOtp }: LinkDeps): Promise<LinkOutcome> {
  const params = readLinkParams(location.search);
  if (params.kind === "none") return { status: "none" };

  replaceState(addressWithoutLinkParams(location));

  if (params.kind === "incomplete") return { status: "failed", message: LINK_INCOMPLETE };
  if (params.kind === "unsupported") return { status: "failed", message: LINK_UNSUPPORTED };

  try {
    const { error } = await verifyOtp({ token_hash: params.tokenHash, type: params.type });
    if (!error) return { status: "signed-in" };
    // 4xx: the server looked at the token and refused it (expired, already
    // used, or never valid). No status or 5xx: it could not be checked.
    const status = error.status ?? 0;
    return {
      status: "failed",
      message: status >= 400 && status < 500 ? LINK_EXPIRED : LINK_UNREACHABLE,
    };
  } catch {
    return { status: "failed", message: LINK_UNREACHABLE };
  }
}
