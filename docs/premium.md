# Issuing Shotloom Premium licenses

Starting with Shotloom 1.3.0, the official build requires Premium for 2×, 3× and custom-size image exports. The editor works offline. Version 1.4 adds an optional [checkout service](checkout.md) with a separate sales key. Activation stays offline. The live checkout edition also accepts existing manual keys. Demo and test editions accept only their own test credentials.

The official editor accepts licenses signed by its publisher. Setting up an independent publisher creates keys for your own builds only.

## Use the publisher folder

If you already have the publisher folder, keep it separate from the app and source. **Back up the unencrypted signing key privately.** Anyone who obtains that file can issue valid licenses for this edition. The issuer page is a separate tool and never needs to ship with the editor.

1. Open your trusted local **Shotloom-Issuer.html** in a recent Chrome or Edge browser.
2. Select **shotloom-signing.key** from your private folder. The tool verifies that it matches your edition.
3. Issue a license. Copy the text or download its `.shotloom-license` file. Save it before generating the next one.
4. Send only the individual license to its recipient. Forget the signing key in the tool when finished. Clear the clipboard if you copied a license.

To activate your own copy, open Shotloom.html, click **Unlock Premium** or the crown on a phone, then **Open license file** and choose **Owner.shotloom-license**. Keep the owner license private. The editor never needs the signing key.

## What activation means

Each license is a reusable, perpetual bearer key. It works in any copy configured with the matching public key. Sharing a license lets someone else use it. The editor saves the signed token in browser storage when available and verifies it again at startup. With storage blocked, activation lasts only until that tab closes or reloads. A browser may isolate storage by local file path.

Removing a key in the editor clears the local activation. It has no effect on a copy of the license elsewhere. Replacing the public key in a later build changes which licenses that build accepts. It leaves existing installations unchanged. This client-side check cannot prevent changes to the open-source editor or restrict use of older releases.

## Set up a new publisher

For a new independent distribution, use Node.js 24 or newer. From the project root run the command below with a new folder name in an existing, private directory outside the source tree.

```sh
npm run setup:issuer -- ../my-private-publisher
```

The command creates a new key pair, an issuer, an initial owner license and a brief guide. It refuses to overwrite a folder. Copy **only** the generated `issuer.json` into `src/issuer.json` and run `npm run check`. The built editor is `dist/Shotloom.html`. For subsequent versions, keep the same public key to keep existing licenses working. The private key stays out of the build process.

## Format and tests

The editor verifies an Ed25519 signature over the exact UTF-8 bytes of `SLP1.<id>`. The ID is 16 random bytes. Both ID and signature use unpadded base64url. The license text is `SLP1.<id>.<signature>`. It contains no customer details or project data. The issuer imports PKCS#8 private keys and the editor imports a raw public key. See the [Web Crypto API](https://www.w3.org/TR/webcrypto/#ed25519) and [Node crypto](https://nodejs.org/api/crypto.html) for the platform interfaces.

The [issuer](../tests/issuer.mjs) and [activation](../tests/premium.mjs) tests use temporary in-memory test credentials. Real licenses and signing keys do not belong in tests, screenshots, issue reports or source archives.
