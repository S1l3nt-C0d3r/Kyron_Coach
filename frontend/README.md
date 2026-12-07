# Kyron Coach frontend

React 19 + TypeScript + Vite coach application.

## Development

```bash
cp .env.example .env
npm ci
npm run dev
```

Set `VITE_API_URL` to the Kyron backend origin (without a trailing `/api`). The local default is `http://localhost:4000`.

The app requires a coach account. Registration is protected by the backend-only `COACH_SIGNUP_SECRET`; do not place this secret in a `VITE_*` variable or commit it. Authenticated API calls attach a 12-hour bearer token held in browser `sessionStorage`. A 401 response clears the session and returns the user to sign-in.

## Production build

```bash
npm ci
npm run build
```

Deploy the generated `dist/` directory to Vercel. Configure `VITE_API_URL` in the Vercel project environment and configure the exact Vercel origin in the backend's `CORS_ORIGIN`.
