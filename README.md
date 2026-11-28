# VayuSetu — AI-Powered Winter Smog & Community Safety Platform (Phase 1 + Phase 2)

VayuSetu is an environmental intelligence and consent-based community safety platform built to help families across Delhi NCR, Uttar Pradesh, and Northern India navigate severe winter smog and low-visibility fog episodes.

---

## 1. Project Directory Structure

```text
/
├── server.ts                          # Express server (port 3000), authenticated API router factory & Vite middleware
├── server/
│   ├── types.ts                       # Shared backend Phase 1 & Phase 2 response contracts
│   ├── authAndRateLimit.ts            # Firebase ID token verification (email_verified) + per-user/IP rate limiters
│   ├── snapshotStore.ts               # Server-only Firebase Admin persistence for airQuality & 24h snapshots
│   ├── envProviders.ts                # Google Maps AQ/Routes/Weather/Geocoding + Open-Meteo/OSRM/Nominatim + adaptive sampling & scale logic
│   ├── boundedCache.ts                # Bounded TTL + LRU cache used by every in-memory cache
│   ├── validation.ts                  # Coordinate validation & supported-region bounding box
│   ├── aiService.ts                   # Server-grounded zero-PII @google/genai assistant, guidance polish & allow-listed alert explainer
│   ├── securityAndAccuracy.test.ts    # Vitest suite for API auth, rate limits, AI grounding & route/scale accuracy
│   ├── hardening.test.ts              # Vitest suite for IP spoofing, cache isolation, fan-out, alert verification & key handling
│   ├── aiReliability.test.ts          # Vitest suite for AI grounding, prompt-injection, output guards & pollutant-specific guidance
│   ├── snapshotStore.test.ts          # Vitest suite for Firestore write throttling
│   └── authToken.test.ts              # Vitest suite for token revocation checks
├── index.html                         # HTML entry point & Google Fonts (Plus Jakarta Sans, Manrope, JetBrains Mono)
├── firebase-blueprint.json            # Intermediate Representation (IR) of all Firestore entities & paths
├── firebase-applet-config.json        # Provisioned Firebase project configuration
├── firestore.rules                    # Zero-Trust Firestore rules (exhaustive per-element lists & server-only airQuality writes)
├── firestore.rules.test.ts            # Executable @firebase/rules-unit-testing adversarial suite (needs Firebase Emulator)
├── security_spec.md                   # Data invariants & adversarial threat model
├── eslint.config.js                   # ESLint security rules check for firestore.rules
├── .env.example                       # Required, optional & deployment environment variable template
└── src/
    ├── main.tsx                       # React entry point + Tier-1 Maps quota detection listener
    ├── App.tsx                        # Protected route orchestrator & Phase 1+2 telemetry sync
    ├── index.css                      # Tailwind v4 design system tokens (#F1E8D8, #642D3D, #A3B1A0, #85877F)
    ├── types/domain.ts                # Core TypeScript domain models (Phase 1 & Phase 2)
    ├── firebase/
    │   ├── config.ts                  # Firebase app, Auth, Firestore & startup testConnection()
    │   └── errors.ts                  # Structured FirestoreErrorInfo & handleFirestoreError()
    ├── utils/
    │   └── aqiCalculator.ts           # Distinct CPCB / US EPA / EAQI / UAQI categorization & validators
    ├── services/
    │   ├── apiClient.ts               # Authenticated fetch helper attaching Firebase ID Bearer tokens
    │   ├── authService.ts             # Google Sign-In, Email/Password auth, verification & logout
    │   ├── userService.ts             # Public/private PII-isolated user profile & safety preference persistence
    │   ├── communityService.ts        # Private groups, invite codes, per-group sharing & hazard reports
    │   ├── locationService.ts         # Consent-first geolocation & authorized group viewer queries
    │   ├── environmentalService.ts    # Authenticated AQ/forecast/visibility client + read-only 24h Firestore subscription
    │   ├── notificationService.ts     # Deterministic alert rules + AI-generated explanations & deduplication
    │   ├── aiService.ts               # Server-grounded non-PII AI Pollution Assistant client
    │   ├── recommendationService.ts   # Personalized guidance client
    │   └── navigationService.ts       # Authenticated place geocoding & smog-aware route comparison client
    └── components/
        ├── ErrorBoundary.tsx          # Global React & Firestore error boundary
        ├── LandingPage.tsx            # Public landing page & safety mission overview
        ├── AuthView.tsx               # Sign-up, login, password strength & email verification view
        ├── AppShell.tsx               # Responsive workspace navigation
        ├── DashboardView.tsx          # Primary AQI focal card, forecast strip, personalized guidance, visibility, family circle & alerts
        ├── PersonalizedGuidanceCard.tsx # Context-aware recommendations & commute/household preference controls
        ├── VisibilityWarningCard.tsx  # Weather-provider fog & WMO/IMD visibility warning component
        ├── InteractiveMapView.tsx     # Google Maps JS API + authenticated Blob PNG heatmap tile overlay
        ├── AirQualityDetailsView.tsx  # 6-pollutant breakdown, 24h PM2.5 Firestore chart & 72h Predicted Forecast chart
        ├── SmogAwareNavigationView.tsx # Origin/destination search, multi-route Google Maps polylines & concentration×time exposure comparison
        ├── AIAssistantView.tsx        # Conversational AI assistant grounded server-side in zero-PII telemetry
        ├── CommunityGroupsView.tsx    # Group creation, invite codes, sharing toggles & smog reports
        ├── NotificationsView.tsx      # Structured smart alert center (AQI, PM2.5 spike, forecast, visibility, community)
        └── ProfileView.tsx            # Profile editor, alert thresholds & commute personalization preferences
```

---

## 2. Database Schema & Server-Only Snapshots (Firebase Firestore)

Defined in `firebase-blueprint.json` and enforced by `firestore.rules`:

- **`users/{userId}`**: Non-PII public profile (`user_id`, `name`, `profile_image`, `city`, `created_at`, `updated_at`). List scraping is blocked (`allow list: if false`).
- **`users/{userId}/private/profile`**: Owner-only PII (`user_id`, `email`, `notification_preferences`, optional 6-key `safety_preferences`, `updated_at`).
- **`users/{userId}/memberships/{communityId}`**: Owner-scoped index of joined groups and per-group location-sharing flags.
- **`communities/{communityId}`**: Private safety group (`member_ids` exhaustively validated per element, capped at 25).
- **`communities/{communityId}/members/{memberId}`**: Member status and explicit `location_sharing_enabled` consent flag.
- **`inviteCodes/{inviteCode}`**: Exact-match lookup (`list` denied).
- **`locations/{userId}`**: Latest coordinates (`sharing_status: 'off' | 'active'`, exhaustively validated `authorized_viewer_ids` capped at 50).
- **`airQuality/{locationId}` & `snapshots/{snapshotId}`**: Verified-user read-only (`get`/`list` allowed; client `create`/`update`/`delete` denied). Persisted strictly by the Express backend (`server/snapshotStore.ts`) via Firebase Admin credentials.
- **`notifications/{notificationId}`**: User-scoped structured alerts with exhaustively validated `precautions` (capped at 5).
- **`communityReports/{reportId}`**: Group-scoped pollution reports with exhaustively validated `visible_to_uids`.
- **`communities/{communityId}/groupNotifications/{notificationId}`**: Immutable shared in-app group-alert feed, readable and writable only by active members. These are not push notifications and are not copied to personal inboxes.

---

## 3. Environment Variables (`.env.example`)

- **Required**: `VITE_GOOGLE_MAPS_API_KEY`, `GOOGLE_MAPS_API_KEY`, `GEMINI_API_KEY`.
- **Optional**: `VITE_GOOGLE_MAPS_MAP_ID`, `OPENAQ_API_KEY`, Firebase Admin credentials (`FIREBASE_SERVICE_ACCOUNT_BASE64`, `FIREBASE_SERVICE_ACCOUNT_JSON`, or `GOOGLE_APPLICATION_CREDENTIALS`) for server-side environmental snapshot persistence, and `RATE_LIMIT_*` overrides. Group creation, membership, management, and shared alert feeds use authenticated Firestore clients and do not require Firebase Admin credentials.
- **Security tuning**: `TRUST_PROXY` (trusted proxy hops; defaults to `1` in production, none otherwise) and `AUTH_CHECK_REVOKED` (default `true`).
- **Deployment-Only**: `APP_URL`, `NODE_ENV`, `PORT`.

> **API keys:** `VITE_GOOGLE_MAPS_API_KEY` is shipped to browsers, so give it an HTTP-referrer restriction. `GOOGLE_MAPS_API_KEY` is server-only: use a separate key restricted to your server IPs and the Air Quality, Routes, Weather and Geocoding APIs. The server never falls back to the `VITE_` key.

### Firebase Admin setup for server-side environmental snapshots

The server and client use the Firebase project and Firestore database configured in `firebase-applet-config.json`. Group UI operations use authenticated client Firestore requests, with membership, field validation, and permissions enforced by `firestore.rules`; these workflows do not need Admin credentials. Firebase Admin remains optional for server-side environmental snapshot persistence. Admin SDK operations bypass Firestore security rules, so do not expose its credentials or use it to bypass client authorization.

For Render (or another host without Google Cloud Application Default Credentials):

1. In the Firebase/Google Cloud project matching `firebase-applet-config.json`, create or select a service account and grant only the IAM permissions required for the server's Firestore reads and writes. Do not grant Owner/Editor just to make the integration work.
2. Download its JSON key to a secure location outside the repository. Treat both the JSON and its encoded form as secrets; never commit them, put them in a `VITE_` variable, or send them in chat.
3. Encode the JSON as a single Base64 value in a secure terminal. On Windows PowerShell, this copies the value to the clipboard without printing it:

   ```powershell
   [Convert]::ToBase64String([IO.File]::ReadAllBytes('C:\secure\firebase-admin.json')) | Set-Clipboard
   ```

4. Add `FIREBASE_SERVICE_ACCOUNT_BASE64` to the Render service's environment settings and paste the value directly into that secret field. Set only one of `FIREBASE_SERVICE_ACCOUNT_BASE64` and `FIREBASE_SERVICE_ACCOUNT_JSON`. Alternatively, use the complete JSON in `FIREBASE_SERVICE_ACCOUNT_JSON` if the host preserves the JSON and escaped private-key newlines.
5. Confirm the service-account `project_id` matches the configured Firebase project and that the configured Firestore database exists. Restart/redeploy the Render service after changing environment settings.

On Google Cloud, Application Default Credentials may instead be provided by the runtime identity or `GOOGLE_APPLICATION_CREDENTIALS`. On a local machine, leave Admin credentials unset unless server-side snapshot persistence is needed; group data continues to use the authenticated Firestore client. No production credential is needed for unit tests; persistence tests must use the local Firestore emulator.

Direct client group-alert writes are protected by strict membership and document rules, immutable records, bounded messages, and UI in-flight guards. Firestore rules do not provide a robust global rate limiter; a determined authenticated member can bypass the UI and post repeatedly. The app does not claim server-side spam protection or push delivery for these shared feed posts.

---

## 4. Installation, Testing & Running Locally

```bash
bun install
bun run lint          # type check
bun run test          # server test suites
npx eslint firestore.rules
# When Java / Firebase Emulator is available:
# bun run test:rules
bun run dev           # development (Vite middleware, port 3000)
```

Production build and run:

```bash
bun run build         # vite build -> dist/, esbuild -> server.js
bun run start         # NODE_ENV=production node server.js
```

The server listens on port `3000` (`http://localhost:3000`). When deployed behind a load balancer, set `TRUST_PROXY` to the number of proxy hops so rate limiting sees real client addresses.

---

## 5. Backend API Security & Endpoints (`server.ts`)

All `/api/*` endpoints except `/api/health` enforce Firebase ID token verification (`email_verified === true`) via `Authorization: Bearer <token>` and sliding-window per-user & per-IP rate limiting:

| Endpoint | Method | Auth | Description |
| :--- | :--- | :--- | :--- |
| `/api/health` | `GET` | Public | Liveness probe returning `{ status, service, timestamp }`. |
| `/api/aqi/current` | `GET` | Verified Bearer | Current AQI & 6 pollutants. Triggers server-side Admin snapshot persistence, which is rate-limited per location (60 s) and cannot be forced by clients. Client `locationName` is sanitised and never persisted or cached. |
| `/api/aqi/forecast` | `GET` | Verified Bearer | 72-hour predicted hourly forecast (`isPrediction: true`, consistent single index scale). |
| `/api/weather/visibility` | `GET` | Verified Bearer | Weather-provider WMO/IMD visibility in meters/km + low-visibility forecast window. |
| `/api/places/search` | `GET` | Verified Bearer | Normalized, India-scoped geocoding proxy (Google Geocoding v4 / cached Nominatim, max 5 results). |
| `/api/routes/smog-aware` | `POST` | Verified Bearer | Up to 3 candidate routes, sampled at 3–5 distance-spaced points each (at most 15 air-quality lookups per request), scale-safe `pm25_time_proxy` exposure scoring, and slow-detour guard. Origin and destination must lie inside India / South Asia (`400` otherwise). |
| `/api/ai/assistant` | `POST` | Verified Bearer | Zero-PII server-grounded Gemini (`gemini-3.8-flash`) assistant ignoring client-supplied telemetry. |
| `/api/recommendations` | `POST` | Verified Bearer | Server-fetched telemetry combined with IST window & safety preferences (`ai` or `rules`). |
| `/api/ai/alert-explain` | `POST` | Verified Bearer | Client sends only `triggerType` + `lat`/`lng`. The server fetches telemetry itself, verifies the alert condition (`422 ALERT_NOT_VERIFIED` if unsupported) and returns a Gemini/rules explanation. |
| `/api/aqi/stations` | `GET` | Verified Bearer | OpenAQ v3 nearby ground monitoring stations when configured. |
| `/api/aqi/tile/:mapType/:z/:x/:y` | `GET` | Verified Bearer | Authenticated Google AQ heatmap tile PNG proxy (`256×256`). |
