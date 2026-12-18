# Saraha App Backend

JavaScript/ES Modules API built with Express 5, MongoDB/Mongoose, Redis, Zod, and Nodemailer.

## Setup

1. Install dependencies with npm install.
2. Copy .env.example to .env.development and .env.production.
3. Give each environment its own secrets. Generate a 32-byte encryption key with:

       node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"

4. Start MongoDB and Redis, then set DB_URI and REDIS_URI in both environment files.
5. Configure EMAIL_USER and EMAIL_PASS with a Gmail address and Gmail App Password. OTP delivery requires working SMTP credentials.
6. In Google Cloud Console, configure the OAuth consent screen and create an OAuth Client ID for a Web application. Add the frontend origin to its authorized JavaScript origins, then set GOOGLE_CLIENT_ID to that client ID. Multiple client IDs may be comma-separated. ID token verification does not need a Google Client Secret.
7. Run npm run start:dev or npm run start:prod.

For PowerShell, copy the template with Copy-Item .env.example .env.development and Copy-Item .env.example .env.production. On macOS/Linux, use cp .env.example .env.development and cp .env.example .env.production.

The application reads .env.development when NODE_ENV=development and .env.production when NODE_ENV=production. The startup scripts set these values. Do not commit either file.

## Environment variables

| Variable | Purpose |
|---|---|
| PORT | Express listening port |
| DB_URI | MongoDB connection string |
| REDIS_URI | Redis connection string |
| EMAIL_USER, EMAIL_PASS | Gmail sender and App Password |
| GOOGLE_CLIENT_ID | Allowed OAuth Web Client ID audience(s) |
| ENC_KEY, ENC_IV_LENGTH, ENC_ALGO | Phone encryption configuration |
| SALT_ROUND | bcrypt work factor |
| JWT_ACCESS_USER_SECRET, JWT_REFRESH_USER_SECRET | User token signing secrets |
| JWT_ACCESS_ADMIN_SECRET, JWT_REFRESH_ADMIN_SECRET | Admin token signing secrets |
| JWT_ACCESS_EXPIRATION | Access token lifetime in seconds |
| JWT_REFRESH_EXPIRATION | Refresh token lifetime in seconds |
| MAX_TRIALS | Maximum accepted OTP sends and incorrect verification attempts per user and subject in the 15-minute window (default 5) |

Use separate, randomly generated values for the encryption key and JWT secrets. ENC_KEY must be 64 hexadecimal characters for AES-256. Do not place production values in .env.example.

## API conventions

All JSON routes use Content-Type: application/json. Success responses include:

    {
      "message": "Done",
      "status": 200
    }

Endpoints that return a payload also include data; it is omitted for message-only responses. Errors use the centralized handler. Validation errors and malformed JSON bodies return status 400; validation errors include Zod issue paths such as body.email or params.id. Stack traces are included outside production and omitted in production. Access-protected routes accept a Bearer access token or Basic credentials; rotation and logout require a Bearer refresh token.

Protected JSON requests use Authorization: Bearer <accessToken> or Authorization: Bearer <refreshToken>, as listed in the tables. Access-protected routes also accept Authorization: Basic <base64(email:password)> for compatibility; use HTTPS because Basic only encodes the credentials. The upload route requires an access credential and multipart/form-data; let Postman set its multipart boundary. Accept-Language: 0 selects Arabic validation messages and Accept-Language: 1 selects English (default).

Passwords follow the existing 5–20 character policy. Gender is a numeric value: 0 or 1. Signup accepts a one-part or multi-part username; phone numbers use E.164 format.

## General route

| Method and path | Auth | Purpose |
|---|---|---|
| GET / | None | Health check; returns `I'm alive` |

## Authentication routes

| Method and path | Auth | Request | Success |
|---|---|---|---|
| POST /auth/signup | None | {"email":"user@example.com","password":"secret1","confirmPassword":"secret1","username":"Sample User","phone":"+15551234567","gender":0} | 201 with data.userId and data.email; sends an email verification OTP |
| POST /auth/send-otp | None | {"email":"user@example.com"} | Sends a signup verification OTP when eligible and no valid OTP is active; response never includes the code |
| POST /auth/resend-otp | None | {"email":"user@example.com","subject":"signup"}; subject is optional and defaults to signup | Sends an OTP for an eligible account when its cooldown allows; response stays generic and includes `Retry-After`; subject may also be forgot-password |
| POST /auth/confirm-email | None | {"email":"user@example.com","otp":"1234"} | Confirms email; OTP is one-use and expires after 5 minutes |
| POST /auth/login | None | {"email":"user@example.com","password":"secret1"} | data.accessToken and data.refreshToken |
| POST /auth/login-with-gmail | None | {"idToken":"<Google ID token>"} | data.accessToken and data.refreshToken; may return 201 for a new Google account |
| POST /auth/rotate-token | Refresh token | Empty JSON body | After the access token expires, returns a new token pair and revokes the old pair; returns 409 while it is still active |
| POST /auth/logout | Refresh token | {"action":0} for this device or {"action":1} for all sessions | Revokes this token pair or invalidates all user sessions |

Successful signup example: {"message":"User created successfully","status":201,"data":{"userId":"<userId>","email":"user@example.com"}}. Login and token rotation return both token strings in data. Send/resend endpoints never return the OTP; password-reset OTP verification returns a reset authorization token instead.

Google login verifies the ID token signature, configured audience, verified email, and subject on the backend. An existing system account with the same email is not automatically linked to Google.

`/auth/send-otp` returns the same success response for unknown, ineligible, blocked, or already-confirmed accounts. It generates and emails an OTP only for an existing, unconfirmed system account. It never replaces an active OTP; a repeated request during its lifetime is silently ignored to keep the endpoint response generic.

`/auth/resend-otp` accepts only `signup` and `forgot-password`. Signup codes are limited to unconfirmed system accounts; reset codes are limited to confirmed system accounts with a local password. An active code is never replaced. The endpoint keeps the same success response for eligible, unknown, blocked, and ineligible addresses and returns a `Retry-After` cooldown, so its status does not reveal account registration. A new code can be requested after the five-minute cooldown expires.

### Password recovery

Complete these requests in order. A verified OTP produces a short-lived, single-use reset authorization; an email and new password alone cannot reset an account.

1. POST /auth/forgot-password

   Body: {"email":"user@example.com"}

   The response is intentionally the same for unknown, ineligible, already-throttled, or still-pending accounts. Eligible accounts receive one password-reset OTP; repeated requests do not replace a valid code or send a duplicate email.

2. POST /auth/verify-forget-password-otp

   Body: {"email":"user@example.com","otp":"1234"}

   Success returns data.resetToken and data.expiresIn (600 seconds).

3. POST /auth/reset-password

   Body:

       {
         "email": "user@example.com",
         "resetToken": "<resetToken from step 2>",
         "password": "newpass1",
         "confirmPassword": "newpass1"
       }

   Successful reset consumes the authorization, clears the OTP state, and invalidates existing tokens.

## User routes

| Method and path | Auth | Request | Success |
|---|---|---|---|
| GET /user/user-profile/:userId | None | Valid MongoDB ObjectId in the route | Public profile without password, phone, or internal metadata |
| GET /user/profile | Access token | None | Authenticated user's safe profile |
| GET /user/admin-profile | Admin access token | None | Admin's safe profile |
| POST /user/:id | Access token for the same :id | multipart/form-data, file field image | Saves image path to the user and returns its metadata |

Profile images are stored under uploads/users, served at /uploads/users/<filename>, limited to 5 MiB, and restricted to JPEG or PNG content. The reusable upload middleware supports disk and bounded memory storage, and supports `single()`, `array()`, `any()`, `fields()`, and `none()` without adding demonstration routes to production. The profile route accepts only the `image` field through `single()`. Multipart text fields remain in `req.body`. Declared MIME type and file signature are both checked.

An upload response includes data.userId, data.image, data.filename, data.originalname, data.mimetype, and data.size. The route rejects missing files, invalid image content, oversize uploads, and profile IDs that do not match the authenticated user's ID.

## Important error responses

The HTTP status is authoritative. The centralized error handler returns an object with message and includes stack traces only outside production. Malformed JSON bodies return 400 with `Invalid JSON body`. Validation message is an array of Zod issues, each with a path identifying the request section and field.

| HTTP status | Examples |
|---|---|
| 400 | Malformed JSON, invalid body/params, missing or malformed authorization header, Basic credentials on a refresh-only route, missing upload, unsupported upload type, or image over 5 MiB |
| 401 | Invalid/expired access or refresh token, invalid OTP, expired OTP, or invalid/expired reset authorization |
| 403 | Uploading to another user's profile or using an admin-only route as a regular user |
| 404 | Login email/password combination not found |
| 409 | Duplicate signup, already-confirmed email, or token rotation requested while the access token is still valid |
| 429 | OTP verification or unconfirmed-login OTP limits; rate-limit errors include `Retry-After`. Public send and recovery endpoints keep their generic response |
| 503 | Google login is requested without a configured Google Client ID |

## Redis and OTP behavior

Redis is required by the current application for OTP state, attempt limits, reset authorization, and token revocation. Use a Redis server version 6.2 or newer for atomic GETDEL operations. OTP values are generated with a cryptographic random source and stored as purpose-bound HMAC digests with a 5-minute TTL. Password-reset authorization is random, stored as a digest, single-use, and expires after 10 minutes. Send and incorrect-verification counters are separate for each user and OTP subject. Five sends are accepted in the 15-minute counter window; an additional request creates a 15-minute block. Five wrong OTP attempts create the same duration block for that subject. Active blocks are not extended by repeated requests, and correct OTPs are rejected while a block is active. Atomic Redis scripts reserve new OTPs, enforce limits, and consume the unchanged OTP after Node.js performs a constant-time digest comparison. Send and wrong-attempt counters are retained until their own expirations so successful verification cannot reset either limit.

Signup and forgot-password emails use the shared EventEmitter and HTML template. Email delivery listeners handle errors without logging OTPs or SMTP details. Because these listeners run asynchronously, a failed email leaves the HMAC OTP active until its five-minute expiry; the user can request another code after it expires. This avoids immediately resending or replacing a code while its delivery status is uncertain.

## Tests

Run `npm test` to invoke Node's built-in test runner for both the Lecture 1 and Lecture 2 regression files. File processing is exercised in temporary test directories with local Express test servers; those tests do not contact MongoDB, Redis, or SMTP.

## Deployment (AWS EC2 + Nginx + PM2)

1. `sudo apt update && sudo apt upgrade -y`
2. Install Node.js (`setup_24.x` from NodeSource) and Git.
3. `git clone <repo>` then `npm install`.
4. Create `.env.production` (keys are listed in `.env.example`; never commit real values).
5. Install PM2 globally: `npm install -g pm2`, then `npm run pm2:prod` (cluster mode, `-i 0`).
6. Security group: open 80/443 to the internet, 22 only for your own IP.
7. Install Nginx and set `location /` to `proxy_pass http://localhost:3000;` (with the `Upgrade`/`Connection`/`Host` headers), then `sudo nginx -t && sudo systemctl restart nginx`.
8. HTTPS without a domain: expose port 3000 with ngrok (`ngrok http 3000`).

`ORIGINS` (comma-separated) controls which browser origins CORS allows.
