# Notes for working on this app

- Owner: Michelle Glass Styling. She is not a developer, so explain changes in plain language.
- Stack: Node + Express, server-rendered HTML (src/views.js and the route files), Postgres, hosted on Railway. No build step.
- Business rules live in src/rules.js and are covered by test/rules.test.js. Run `npm test` after changing them.
- Shopping, mini shop picks, ordering and styled looks all live in Hue & Stripe. The app only points clients there.
- Michelle books sessions herself in Google Calendar. Payments run through Kajabi (Kajabi Payments and PayPal), not Stripe.

## Copy rules for any client-facing text
- No em dashes.
- Full, warm sentences in Michelle's voice.
- Never use "land" in any form (land, lands, landed, landing).
- Say "works for you", never "suits you".

## Look
Playfair Display headings, Lora body at 18px, text #3B2B20, buttons #8C6D16, gold rules and scroll details #D4AF37, cream #FAF7F2 background. Square corners, no shadows.
