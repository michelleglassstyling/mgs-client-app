# Michelle Glass Styling client app

A private app for Michelle's one-to-one clients. Clients sign in with an emailed link and can add it to their phone's home screen.

## What it does (version 1)

**For clients**
- The Evolution: a "My year" dashboard with start and end dates, days left, and every allowance as used and remaining.
- The Transformation: their package and links.
- Mini shop request form. It checks how many mini shops she has left, uses one, emails Michelle, and points her to Hue & Stripe, where picks and ordering happen.
- Occasion Styling request form with lead-time checks: event 6 weeks, trip with a mini shop 4 weeks, trip packing 2 weeks. A trip with a mini shop does not use one of her 4 mini shops.
- Forms lock when she is paused, has none left, or her year has ended.

**For Michelle (/admin)**
- Every client with level, end date, payment status and what is left.
- Add a client, send a sign-in invitation, pause or resume for a failed payment (end date never moves), move a Transformation client to The Evolution with her history kept.
- Log seasonal shops, closet edits, quarterly calls and Style Development by hand, or give one back for an exception.
- "Picks are ready" on a mini shop emails her right away and sends one reminder about 20 hours later unless the order is marked placed.
- Days off: weekends, US federal holidays and Michelle's own days off are skipped when counting the 5 business days for picks.

## Setting it up on Railway

1. In Railway, create a new project from this GitHub repository.
2. In the same project, add a **PostgreSQL** database.
3. Open the app's **Variables** tab and add:

| Variable | What to put |
|---|---|
| `DATABASE_URL` | Choose the reference to the Postgres database's `DATABASE_URL` |
| `NODE_ENV` | `production` |
| `SESSION_SECRET` | A long random string (Railway can generate one) |
| `ADMIN_EMAILS` | Michelle's email. Separate several with commas |
| `APP_URL` | The app's web address, for example `https://app.michelleglassstyling.com` |
| `VOXER_URL` | Michelle's Voxer link |
| `RESEND_API_KEY` | The API key from resend.com, which sends the app's emails |
| `EMAIL_FROM` | For example `Michelle Glass Styling <hello@michelleglassstyling.com>`. The domain must be verified in Resend |
| `NOTIFY_EMAIL` | Where new requests are sent. Defaults to the first admin email |
| `PAYMENT_URL` | Optional. Where a paused client updates her payment method |
| `GOOGLE_CALENDAR_URL` | Optional. The secret address in iCal format of Michelle's Google Calendar. A day counts as off when a Busy event covers it all day or covers the whole workday. Events marked Free never count. The same calendar also shows each client her upcoming sessions: any event with her email as a guest |
| `WORKDAY_HOURS` | Optional. The workday used for that check, as `start-end` in 24-hour time. Defaults to `9-17` |
| `APP_TIMEZONE` | Optional. Defaults to `America/New_York` |

4. Under **Settings > Networking**, generate a domain, or connect a custom one.
5. Open the app, sign in with the admin email, and add the first client.

Without `RESEND_API_KEY` the app still runs, and emails are written to the Railway logs instead of being sent.

Railway blocks outgoing SMTP (for example Gmail's mail server) on its Trial and Hobby plans, which is why the app uses Resend. SMTP variables still work on Railway's Pro plan.

## Working on it

```
npm install
DATABASE_URL=postgres://... ADMIN_EMAILS=you@example.com npm start
npm test
```

The database tables are created automatically when the app starts.
