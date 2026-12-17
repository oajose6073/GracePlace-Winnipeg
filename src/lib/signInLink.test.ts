// npm test  (Node's built-in runner; no dependencies)
import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  addressWithoutLinkParams,
  consumeSignInLink,
  LINK_EXPIRED,
  LINK_INCOMPLETE,
  LINK_UNREACHABLE,
  LINK_UNSUPPORTED,
  readLinkParams,
  type LinkDeps,
} from "./signInLink.ts";

type Calls = { replaced: string[]; verified: unknown[]; order: string[] };

function deps(
  search: string,
  verify: LinkDeps["verifyOtp"] = async () => ({ error: null }),
  hash = "",
): LinkDeps & { calls: Calls } {
  const calls: Calls = { replaced: [], verified: [], order: [] };
  return {
    calls,
    location: { pathname: "/admin", search, hash },
    replaceState: (url) => {
      calls.replaced.push(url);
      calls.order.push("replaceState");
    },
    verifyOtp: (p) => {
      calls.verified.push(p);
      calls.order.push("verifyOtp");
      return verify(p);
    },
  };
}

// --- success -------------------------------------------------------------------

test("success: verifies the token once with token_hash and type, and signs in", async () => {
  const d = deps("?token_hash=abc123&type=email");
  assert.deepEqual(await consumeSignInLink(d), { status: "signed-in" });
  assert.deepEqual(d.calls.verified, [{ token_hash: "abc123", type: "email" }]);
});

test("success: the token is removed from the address bar before it is checked", async () => {
  const d = deps("?token_hash=abc123&type=email");
  await consumeSignInLink(d);
  assert.deepEqual(d.calls.replaced, ["/admin"]);
  assert.deepEqual(d.calls.order, ["replaceState", "verifyOtp"]);
});

test("magiclink and invite are accepted too", async () => {
  for (const type of ["magiclink", "invite"]) {
    const d = deps(`?token_hash=t&type=${type}`);
    assert.deepEqual(await consumeSignInLink(d), { status: "signed-in" }, type);
    assert.deepEqual(d.calls.verified, [{ token_hash: "t", type }]);
  }
});

test("other query parameters and the hash survive the clean-up", () => {
  assert.equal(
    addressWithoutLinkParams({ pathname: "/admin", search: "?ref=email&token_hash=x&type=invite", hash: "#top" }),
    "/admin?ref=email#top",
  );
});

// --- expired / already used ------------------------------------------------------

test("expired or already-used token: the specified message, and the token is still removed", async () => {
  const d = deps("?token_hash=old&type=email", async () => ({
    error: { status: 403, code: "otp_expired", message: "Email link is invalid or has expired" },
  }));
  assert.deepEqual(await consumeSignInLink(d), { status: "failed", message: LINK_EXPIRED });
  assert.equal(LINK_EXPIRED, "This sign-in link has expired or was already used. Request a new one below.");
  assert.deepEqual(d.calls.replaced, ["/admin"]);
});

test("any other refusal by the server (4xx) is reported the same way", async () => {
  const d = deps("?token_hash=bad&type=magiclink", async () => ({ error: { status: 400, code: "bad_otp" } }));
  assert.deepEqual(await consumeSignInLink(d), { status: "failed", message: LINK_EXPIRED });
});

test("server unreachable or failing is not called 'expired'", async () => {
  for (const verify of [
    async () => ({ error: { status: 0, message: "Failed to fetch" } }),
    async () => ({ error: { status: 503 } }),
    async () => {
      throw new TypeError("network down");
    },
  ] as LinkDeps["verifyOtp"][]) {
    const d = deps("?token_hash=t&type=email", verify);
    assert.deepEqual(await consumeSignInLink(d), { status: "failed", message: LINK_UNREACHABLE });
    assert.deepEqual(d.calls.replaced, ["/admin"], "token removed even then");
  }
});

// --- missing parameters ------------------------------------------------------------

test("no token_hash and no type: nothing is verified and the address is left alone", async () => {
  for (const search of ["", "?", "?ref=newsletter"]) {
    const d = deps(search);
    assert.deepEqual(await consumeSignInLink(d), { status: "none" }, search);
    assert.equal(d.calls.verified.length, 0);
    assert.equal(d.calls.replaced.length, 0);
  }
});

test("token_hash without type, or type without token_hash: not verified, removed, explained", async () => {
  for (const search of ["?token_hash=abc", "?type=email", "?token_hash=&type=email", "?token_hash=abc&type="]) {
    const d = deps(search);
    assert.deepEqual(await consumeSignInLink(d), { status: "failed", message: LINK_INCOMPLETE }, search);
    assert.equal(d.calls.verified.length, 0, search);
    assert.deepEqual(d.calls.replaced, ["/admin"], search);
  }
});

test("a type this page does not handle (e.g. recovery) is not verified", async () => {
  const d = deps("?token_hash=abc&type=recovery");
  assert.deepEqual(await consumeSignInLink(d), { status: "failed", message: LINK_UNSUPPORTED });
  assert.equal(d.calls.verified.length, 0);
  assert.deepEqual(d.calls.replaced, ["/admin"]);
});

test("readLinkParams summary", () => {
  assert.deepEqual(readLinkParams("?token_hash=a&type=invite"), { kind: "verify", tokenHash: "a", type: "invite" });
  assert.deepEqual(readLinkParams("?type=signup&token_hash=a"), { kind: "unsupported", type: "signup" });
  assert.deepEqual(readLinkParams(""), { kind: "none" });
});
