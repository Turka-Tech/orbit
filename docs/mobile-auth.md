# Mobile authentication contract

Orbit's native app uses the mobile API contract below. It is separate from the MCP OAuth server, clients, grants, scopes, consent, and tokens.

## Client and credentials

- Client ID: `orbit-mobile`
- Audience: `urn:orbit:mobile-api`
- Scopes: `orbit.mobile.read orbit.mobile.write`
- Access token lifetime: up to 10 minutes
- Refresh grant lifetime: the earlier of the Orbit session expiry or 30 days from sign-in
- Tokens are opaque random values. Orbit stores SHA-256 hashes, not the raw access or refresh tokens.
- There is no mobile client secret.
- Send access tokens in `Authorization: Bearer <access_token>`.
- Send all credential requests over HTTPS outside local development. Do not place tokens in URLs or logs.

## Email sign-in

The app creates a high-entropy PKCE verifier and sends its base64url SHA-256 challenge with the email. Keep the verifier in memory until verification completes.

### Request a code

`POST /api/mobile/auth/otp/request`

```json
{
  "email": "person@example.com",
  "code_challenge": "base64url-sha256-of-code-verifier",
  "code_challenge_method": "S256"
}
```

Response:

```json
{
  "transaction_id": "omt_opaque-random-value",
  "expires_in": 300
}
```

Orbit uses Better Auth's email OTP delivery, account eligibility checks, five-minute expiry, and three-attempt limit. A new request invalidates the previous pending mobile transaction for that email.

### Verify the code

`POST /api/mobile/auth/otp/verify`

```json
{
  "transaction_id": "omt_opaque-random-value",
  "otp": "123456",
  "code_verifier": "the-original-high-entropy-verifier"
}
```

Response:

```json
{
  "token_type": "Bearer",
  "access_token": "oma_opaque-random-value",
  "expires_in": 600,
  "refresh_token": "omr_opaque-random-value",
  "scope": "orbit.mobile.read orbit.mobile.write"
}
```

The transaction, verifier, OTP, and Better Auth session are checked server-side. The mobile response does not contain a browser cookie or Better Auth session token. The transaction can be consumed once.

## Restore the signed-in identity

`GET /api/mobile/auth/session` with the access token returns:

```json
{
  "user": {
    "id": "user-id",
    "name": "Person",
    "email": "person@example.com",
    "image": null
  },
  "session": {
    "expires_at": "2030-01-01T00:00:00.000Z",
    "scopes": ["orbit.mobile.read", "orbit.mobile.write"]
  }
}
```

This endpoint does not load or select a workspace. Workspace loading belongs to Phase 4.

## Refresh and sign out

### Refresh

`POST /api/mobile/auth/refresh`

```json
{
  "client_id": "orbit-mobile",
  "refresh_token": "omr_opaque-random-value"
}
```

The response has the same shape as the sign-in token response. Each successful refresh rotates the refresh token. Reusing a rotated refresh token revokes that mobile grant, including its access tokens. The app should serialize refresh attempts and replace its stored refresh token only after a successful response.

### Revoke on sign out

`POST /api/mobile/auth/revoke`

```json
{
  "client_id": "orbit-mobile",
  "token": "omr_opaque-random-value",
  "token_type_hint": "refresh_token"
}
```

The token hint is optional. Revocation is idempotent and revokes the full grant. The app should clear its in-memory access token and secure refresh-token storage after sign out, even if the network request fails.

The grant is also invalidated when its linked Orbit session or user is deleted. Every bearer request checks mobile audience, grant, access expiry, source session, and current workspace membership. Existing server-side policy checks remain authoritative.

## Development sign-in

`GET /api/dev/sign-in` returns the available seeded users when the existing development gate is enabled. `POST /api/mobile/auth/dev-sign-in` accepts the selected email and returns the same mobile token response as OTP sign-in.

Both development endpoints are available only when `NODE_ENV` is not `production` and `ORBIT_DEV_LOGIN=1`. The mobile endpoint returns 404 otherwise. It never returns a browser session cookie.

## Mobile-enabled task APIs

These existing endpoints accept either the existing browser session or a mobile bearer token:

| Endpoint | Required mobile scope | Mobile request |
| --- | --- | --- |
| `GET /api/issues` | `orbit.mobile.read` | Existing issue filters and pagination |
| `GET /api/issues/:id` | `orbit.mobile.read` | Existing issue detail response |
| `PATCH /api/issues/:id` | `orbit.mobile.write` | `{ "stateId": "workflow-state-id" }` only |
| `GET /api/comments?issueId=...` | `orbit.mobile.read` | Existing comment pagination |
| `POST /api/comments?issueId=...` | `orbit.mobile.write` | `{ "body": "...", "parentId": null }`; set `parentId` to reply |

Mobile writes still use Orbit's normal issue and comment services, policy checks, database writes, and realtime publication. The mobile PATCH cannot change task fields other than status.

## Client storage and error handling

- Keep access tokens in memory.
- Store refresh tokens in iOS Keychain and Android Keystore-backed secure storage.
- Do not store credentials in AsyncStorage, app logs, crash breadcrumbs, or analytics events.
- Treat `401` as an expired or revoked credential and attempt one serialized refresh when a refresh token is available.
- Treat `403` as a permission denial. Do not retry it as an authentication failure.
- Auth responses use `Cache-Control: no-store`.

Google, GitHub, and native passkeys are outside this V1 contract. No app callback URI or system browser is required for email OTP.
