# ReWash Club iPhone app

A native iPhone app (Capacitor 9) that opens **app.rewashclub.com** full screen,
with no Safari bars. It is the same app as the website, so every change pushed
to `main` shows up in the iPhone app right away. A new App Store build is only
needed when something in this `mobile/` folder changes.

What the app adds on top of the website:

- **Push notifications** for staff: every admin alert (new message, touch-up,
  estimate approved, payment, technician can't make it …) can arrive as an
  iPhone notification. Tapping it opens that screen. Each person picks which
  alerts in Settings → Team alerts → **App** column.
- Full screen on every iPhone, including the iPhone Duo's outer and inner
  screens, sideways and in Split View; content stays clear of the Dynamic
  Island and the home bar.
- Swipe from the left edge to go back, like any iPhone app.
- Camera and photo library for job photos.
- A "You're offline" screen with Try again, instead of a blank page.
- A ReWash Club sign-in screen that works for company staff, technicians and
  customers.
- Apple doesn't allow buying the ReWash Club subscription inside an iPhone app
  except through Apple's in-app purchase, so inside the app the Billing screen
  shows status only, with no buttons that lead to Stripe. Companies still pay
  on the website. Customers paying a company for cleaning (a real-world
  service) can still pay by card in the app.

## Files

- `capacitor.config.json`: app name, bundle ID `com.rewashclub.mobile`, the site
  it loads, links that stay inside the app (Stripe checkout and Stripe
  company sign-up); other links open in Safari.
- `www/offline.html`: the offline screen.
- `ios/App`: the Xcode project (icon, splash, Info.plist, push setup).
- `../.github/workflows/ios.yml`: builds the app on GitHub's Macs.
- `../app/native-app.ts`, `../app/native-app-bridge.tsx`,
  `../app/theme/native-app.css`: the website side (push sign-up, opening a
  tapped notification, safe areas).
- `../supabase/migrations/20261219100000_push_devices.sql` and
  `../supabase/functions/_shared/apns.ts`: saving phones and sending pushes.

## One-time setup (Chase)

1. **Apple Developer Program**, $99 a year: https://developer.apple.com/programs/enroll/
   Enroll as an organization (Kidds Pro Wash LLC, or the company that will own
   ReWash Club) so the App Store shows the company name, not a personal name.
   That needs a free D-U-N-S number for the company; Apple's form links to the
   lookup, and it can take a few business days.
2. **Register the app ID**: developer.apple.com → Certificates, Identifiers &
   Profiles → Identifiers → + → App IDs → App. Description `ReWash Club`,
   Bundle ID (Explicit) `com.rewashclub.mobile`, tick **Push Notifications**,
   Continue, Register.
3. **Push key**: same page → Keys → + → name `ReWash push`, tick **Apple Push
   Notifications service (APNs)**, Continue, Register, **Download** (only once).
   In Supabase → Edge Functions → Secrets add:
   - `APNS_KEY_ID`: the key's Key ID
   - `APNS_TEAM_ID`: your Team ID (top right of the developer site, or Membership details)
   - `APNS_PRIVATE_KEY`: open the downloaded `AuthKey_….p8` in TextEdit and paste all of it
4. **Build key** (lets GitHub build and upload the app): App Store Connect →
   Users and Access → Integrations → App Store Connect API → Team Keys → + →
   name `GitHub builds`, Access **Admin**, Generate, **Download API Key**.
   In GitHub → the repository → Settings → Secrets and variables → Actions →
   New repository secret, add:
   - `APPLE_TEAM_ID`: same Team ID as above
   - `APP_STORE_CONNECT_KEY_ID`: the key's Key ID
   - `APP_STORE_CONNECT_ISSUER_ID`: the Issuer ID shown above the keys list
   - `APP_STORE_CONNECT_KEY`: paste all of the downloaded `AuthKey_….p8`
5. **Create the app listing**: App Store Connect → Apps → + → New App: iOS,
   Name `ReWash Club`, language English (U.S.), Bundle ID
   `com.rewashclub.mobile`, SKU `rewashclub-ios`, Full Access.
6. **Run the SQL** `supabase/migrations/20261219100000_push_devices.sql` in the
   Supabase SQL editor.
7. **Build**: GitHub → Actions → iPhone app → Run workflow (or ask Claude).
   About 15 minutes later the build is in App Store Connect → TestFlight. Add
   yourself as an internal tester, install the **TestFlight** app from the App
   Store on your iPhone, and install ReWash Club from there.

## Sending it to the App Store

In App Store Connect, on the app's page:

- **Screenshots**: 6.9-inch iPhone screenshots (1320 × 2868). Claude can make
  them from the app.
- **Privacy policy URL**: https://rewashclub.com/privacy
- **Support URL**: https://rewashclub.com
- **App Privacy**: Data collected, linked to the user, not used for tracking:
  Contact info (name, email, phone, address), User content (photos, messages),
  Identifiers (user ID), Financial info only if payments are taken in the app
  (Stripe handles card numbers). No tracking.
- **Category**: Business. Age rating: 4+.
- **App Review → Sign-in information**: a demo company login (not your real
  company) with sample members, so the reviewer can see the admin.
- **Review notes** (suggested): "ReWash Club is a business app for exterior
  cleaning companies and their customers. Staff manage service plans, the
  schedule, customer texts and job photos; customers see visits, photos and
  agreements. Native features: push notifications for job and customer alerts
  (Settings → Team alerts → App), camera capture for job photos, swipe-back
  navigation, and an offline screen. Companies subscribe to ReWash Club on our
  website; there is no purchase in the app."
- Pick the **United States** storefront only to start.

## Changing the app later

- New version number: change `version` in `mobile/package.json`.
- New icon: replace `ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png` (1024 × 1024, no transparency).
- After changing plugins: `npm install` here, then `npx cap sync ios` (needs Node 24).
- Then run the **iPhone app** workflow and submit the new build in App Store Connect.
