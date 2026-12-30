/**
 * Verify the tokens (JWT) that another service issued, such as Better Auth, Google, Auth0 or Cloudflare Access.
 *
 * Anyone can write a token, and decoding a token only shows what it claims. Two well-known attacks use a
 * verifier that:
 *
 * - trusts the algorithm that the token names, or
 * - accepts a token that was made for another app.
 *
 * `Jwt.verify` accepts only an algorithm that fits the key, and always requires the options `issuer` and
 * `audience`.
 *
 * `cerojs/crypto/jose` does not issue tokens or keep sessions. The service that logs in your users does that.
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
