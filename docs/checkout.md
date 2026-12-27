# Shotloom Premium checkout

Shotloom sells one perpetual Premium license for **US$19**. The Stripe-hosted page collects payment details. Buyers can copy or download their signed license on a private receipt page. They can also receive it by email if you configure Resend. They activate the key once in the matching editor and can then work offline.

## Try it locally

The packaged preview includes a Windows launcher, **Start demo.cmd**. Run it from its folder with Node.js 24 or newer. From a fresh source checkout, use these commands instead.

```sh
npm ci --ignore-scripts
npm run billing:demo
```

1. Open [the demo editor](http://127.0.0.1:4174/) in Chrome or Edge. Click **Unlock Premium** and then **Try demo checkout**.
2. Confirm the US$19 one-time price. Choose **Try demo checkout** and **Simulate successful payment**. No money changes hands.
3. Copy the key or download the file. Return to the first tab and paste the key or choose **Open license file**. Try a 3× export.
4. Refresh the receipt in the same browser to see the same key. Try the receipt URL in another profile to verify that the key stays private.
5. Press Ctrl+C in the terminal to stop the server. Restarting clears demo orders and generates a new test identity.

| Mode | Payment | Key and order storage | Email |
| --- | --- | --- | --- |
| Demo | Local simulator on loopback | Temporary in memory | Off |
| Test | Stripe sandbox with test details | Dedicated test signing file and SQLite database | Off |
| Live | US$19 through Stripe | Separate live signing file and SQLite database | Optional |

**Protect your publisher credentials.** Leave your existing manual signing key and owner license offline. The server creates customer licenses with a separate sales key. The server-generated live editor accepts both sales and existing manual licenses. Test editions accept only keys from their own test signer. Earlier releases and the generic offline build cannot verify the new sales key.

## Deploy a Stripe test shop

Use a single Node.js 24+ service with persistent local disk behind an HTTPS reverse proxy. Use separate test and live origins. These examples use Linux paths. On Windows, supply full Windows paths for both files.

1. In a Stripe sandbox create a **Shotloom Premium** product with one active, one-time, fixed US$19.00 price. Record the Price ID. The server verifies it on startup. It rejects recurring, variable, non-USD or differently priced offers. [Stripe prices](https://docs.stripe.com/products-prices/manage-prices)
2. Register a Stripe event destination using **snapshot events** at `https://shop.example.com/webhooks/stripe` on your own host. Select the four events below. Save the secret for that destination in your host’s secret manager. Preserve the exact request bytes and the `Stripe-Signature` header at your proxy. [Stripe webhook verification](https://docs.stripe.com/webhooks/signature)
3. In an existing private directory **outside** the source tree, generate your test sales key once. The command refuses to overwrite a file. Back it up privately. Mount it read-only so the service account can read it.
4. Configure the service using the settings below. Use the merchant account’s test secret key and the matching webhook signing secret. Never put secrets in client code, chat, source control, build arguments or a public image.
5. Start the service. Forward the original Host header and preserve request paths. Disable body and cookie logging, caching and analytics. Add rate limits at the edge for checkout creation. Keep the database directory writable only by the service account. Allow outgoing HTTPS to Stripe, and to Resend if enabled.

```sh
npm ci --ignore-scripts
npm run build
npm run billing:key -- test /private/shotloom-test.key
# After configuring the service environment
npm run billing:start
```

### Event selection

- `checkout.session.completed`
- `checkout.session.async_payment_succeeded`
- `checkout.session.async_payment_failed`
- `checkout.session.expired`

### Settings

A blank example is included in `billing/config.example`. Configure the values in the server environment. A private environment file can also be loaded with `node --env-file=/private/shop.env billing/start.mjs`.

| Variable | Value |
| --- | --- |
| `SHOTLOOM_MODE` | `test` for the first deployment |
| `PUBLIC_ORIGIN` | Your exact HTTPS origin, for example `https://shop.example.com`, with no path or trailing slash |
| `STRIPE_SECRET_KEY` | Matching secret API key with access to prices, Checkout Sessions, PaymentIntents and charges |
| `STRIPE_PRICE_ID` | The one-time US$19 Price ID |
| `STRIPE_WEBHOOK_SECRET` | The signing secret for the exact event destination |
| `CHECKOUT_KEY_FILE` | Absolute path to the dedicated sales key file visible inside the service |
| `ORDER_DB` | Absolute path ending in `.sqlite` on persistent local storage, for example `/data/orders.sqlite` |
| `PORT`, `BIND_ADDRESS` | Defaults are 8080 and 127.0.0.1. Use 0.0.0.0 inside a private container network. |
| `ALLOW_LIVE_CHARGES` | Leave unset for tests. Live mode requires the exact value `YES`. |
| `RESEND_API_KEY`, `LICENSE_FROM` | Optional live-only pair. Use a verified sending domain and an address such as `Shotloom <licenses@example.com>`. |

### Container option

From the source root, build the supplied Dockerfile. Run one instance with a named volume for SQLite, a read-only key mount and a secret environment file. Set `BIND_ADDRESS=0.0.0.0`, `CHECKOUT_KEY_FILE=/run/secrets/shotloom-test.key` and `ORDER_DB=/data/orders.sqlite` in the file. Grant the non-root container user read access to the key and write access to the volume.

```sh
docker build -t shotloom-shop .
docker run --name shotloom-test --env-file /private/shop.env -p 127.0.0.1:8080:8080 --mount type=volume,source=shotloom-test-data,target=/data --mount type=bind,source=/private/shotloom-test.key,target=/run/secrets/shotloom-test.key,readonly shotloom-shop
```

### Verify before selling

Check `/healthz`, open `/` and start a purchase in the editor. Use [Stripe test payment methods](https://docs.stripe.com/testing) only in the sandbox. Complete a successful payment and a decline. Confirm the signed event receives a 2xx response. Resend the successful event and verify the receipt returns the identical key. Close the checkout tab after another successful payment and confirm the webhook fulfills it independently. Download the matching editor from `/Shotloom.html` and try activating a test key offline.

The live deployment needs its own Stripe live Price, credentials, event destination, private volume, database and `npm run billing:key -- live /private/shotloom-live.key` file. Set `SHOTLOOM_MODE=live` and `ALLOW_LIVE_CHARGES=YES` only when ready to accept payments. Verify your support, checkout, tax and refund settings before launch. The integration expects exactly US$19 at capture. Price changes, discounts and added taxes require corresponding code changes.

**Distribute the live server’s `/Shotloom.html` file** or direct customers to `/`. This embeds the public sales verification key and the checkout URL. The ordinary `dist/Shotloom.html` is the unconfigured offline template. Keep the same sales signing file across deployments so past purchases stay valid.

## Recovery and privacy

- A signed webhook triggers a fresh Stripe lookup. The server checks the order, session, mode, line item, price, amount, payment intent and captured charge. A browser redirect cannot issue a key. The receipt also checks Stripe if a webhook is late. [Stripe fulfillment guide](https://docs.stripe.com/checkout/fulfillment)
- Each checkout attempt uses a stable request ID. SQLite enforces unique session and payment IDs, and commits the license and any delivery job together. The same payment always returns the same key. [Stripe idempotent requests](https://docs.stripe.com/api/idempotent_requests)
- Receipt access requires the original browser’s HttpOnly cookie, which expires after 30 days. Keep a backup of the license. If the cookie is gone, verify payment and buyer identity through your merchant account before privately returning the existing key. Match the Stripe Checkout client reference to the order ID in SQLite. Avoid asking a customer to pay again.
- The SQLite database includes usable licenses, order and payment identifiers, browser session hashes, and any undelivered recipient addresses. Encrypt the volume and backups, restrict access and plan retention. Use a consistent SQLite backup that accounts for the write-ahead log. The signing key is separate. A database bound to a different signing identity or mode fails to open.
- Optional email delivery uses the checkout email. Resend acceptance clears the address from the active order row. Provider acceptance does not guarantee inbox delivery. The worker retries with a stable idempotency key and flags unsettled jobs for review after 23 hours. Check `SELECT id, tries FROM orders WHERE delivery='review';` and reconcile with Resend before manual follow-up. [Resend idempotency](https://resend.com/docs/dashboard/emails/idempotency-keys)
- Reversed or disputed charges detected before fulfillment cannot issue keys. A later refund cannot recall an already issued perpetual offline license. Anyone with a copy can use it.

## Automated checks

Run `npm run check` with Chrome or set `CHROME_PATH` to a Chromium executable. Tests use synthetic data, temporary signing keys, local browsers, Stripe’s signature helpers and mocked provider responses. They do not charge cards, call a merchant account, or send email.
