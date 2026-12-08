import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { SLATE_RELEASE_APPS, slateUpdateOffer } from "./release.js";

describe("release channels", () => {
  it("keeps beta updates off the main app", () => {
    const offer = slateUpdateOffer({
      installed: "main",
      feedChannel: "beta",
      installedVersion: "0.1.0",
      feedVersion: "0.9.0",
    });
    assert.equal(offer.available, false);
    if (!offer.available) assert.equal(offer.reason, "other_app");
    assert.equal(SLATE_RELEASE_APPS.beta.appName, "Slate Beta");
    assert.notEqual(SLATE_RELEASE_APPS.main.bundleId, SLATE_RELEASE_APPS.beta.bundleId);
  });

  it("offers a newer build only to the same app", () => {
    const offer = slateUpdateOffer({
      installed: "beta",
      feedChannel: "beta",
      installedVersion: "0.1.0",
      feedVersion: "0.1.1",
    });
    assert.equal(offer.available, true);
    if (offer.available) {
      assert.equal(offer.appName, "Slate Beta");
      assert.equal(offer.version, "0.1.1");
    }
  });

  it("does not offer the installed version again", () => {
    const offer = slateUpdateOffer({
      installed: "main",
      feedChannel: "main",
      installedVersion: "0.1.0",
      feedVersion: "0.1.0",
    });
    assert.equal(offer.available, false);
    if (!offer.available) assert.equal(offer.reason, "current");
  });
});