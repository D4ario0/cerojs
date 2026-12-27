/**
 * Verify the tokens (JWT) that another service issued.
 *
 * Such as Better Auth, Google, Auth0 or Cloudflare Access. A token is text that anyone can write, and decoding
 * it only tells you what it claims. The well-known holes come from trusting the algorithm that the token
 * names, and from accepting one that was made for another app. `Jwt.verify` takes the algorithm from the key,
 * and always asks for an `issuer` and an `audience`.
 *
 * It does not issue tokens, or keep sessions. That is the job of what logs your users in.
 *
 * @example
 * ```ts
 * import { Jwks, Jwt } from "cerojs/crypto/jose";
 *
 * const keys = Jwks.remote("https://app.example.com/api/auth/jwks");
 * const Claims = z.object({ sub: z.string(), email: z.string() });
 *
 * const claims = await Jwt.verify(token, keys, {
 *   schema: Claims,
 *   issuer: "https://app.example.com",
 *   audience: "https://api.example.com",
 * });
 *
 * return claims.match({
 *   Ok: ({ sub }) => Response.json({ sub }),
 *   JwksError: () => new Response(null, { status: 503 }),
 *   Unknown: () => new Response(null, { status: 401 }),
 * });
 * ```
 * @module
 */

export * as Jwk from "./jwk.ts";
export * as Jwks from "./jwks.ts";
export * as Jwt from "./jwt.ts";
export { InvalidJwk, InvalidToken, JwksError, TokenExpired } from "./errors.ts";
