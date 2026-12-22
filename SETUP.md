# Checklist — setup

A weekly checklist web app: repeating items per weekday, one-off items per date, sub-items.
Works on its own (data stays on the device); add Supabase to sync across browsers and devices.

## 1. Supabase (for sync)

1. Create a free project at https://supabase.com.
2. **SQL Editor** → paste all of `schema.sql` → **Run**.
3. **Authentication → Users → Add user → Create new user**: enter your email and a password,
   tick **Auto Confirm User**.
4. **Authentication → Sign In / Providers**: turn off **Allow new users to sign up** (only your account can exist).
5. **Project Settings → API Keys**: copy the project URL and the publishable key into `config.js`.
6. In the app: Settings → sign in with that email and password (once per device).

Notes: free projects pause after about a week with no activity (un-pause from the dashboard;
the app keeps working offline meanwhile).

## 2. Hosting

Any static host with https works (GitHub Pages, Netlify, your own site). Upload the whole folder.

## 3. On the phone

Open the URL → Share → **Add to Home Screen**.

## Files

- `index.html`, `app.js` — the app
- `config.js` — Supabase URL and key
- `schema.sql` — database tables and access rules
- `sw.js` — offline support
- `vendor/supabase.js` — Supabase client library v2.121.0 (from jsDelivr)
