import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { SLATE_RELEASE_APPS, slateInstalledChannel, slateUpdateOffer } from "./release.js";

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

  it("keeps a packaged beta app off the main feed", () => {
    assert.equal(slateInstalledChannel("main", "beta"), "beta");
    assert.equal(slateInstalledChannel(undefined, "beta"), "beta");
    assert.equal(slateInstalledChannel("beta", undefined), "beta");
    const offer = slateUpdateOffer({
      installed: "beta",
      feedChannel: "beta",
      feedBundleId: SLATE_RELEASE_APPS.main.bundleId,
      installedVersion: "0.1.0",
      feedVersion: "0.1.1",
    });
    assert.equal(offer.available, false);
    if (!offer.available) assert.equal(offer.reason, "other_app");
  });

  it("ships a different bundle id in each update feed", () => {
    const repo = new URL("../../../", import.meta.url);
    const beta = JSON.parse(readFileSync(new URL("packaging/feeds/beta.json", repo), "utf8")) as {
      channel: string;
      bundleId: string;
    };
    const main = JSON.parse(readFileSync(new URL("packaging/feeds/main.json", repo), "utf8")) as {
      channel: string;
      bundleId: string;
    };
    assert.equal(beta.channel, "beta");
    assert.equal(beta.bundleId, SLATE_RELEASE_APPS.beta.bundleId);
    assert.equal(main.channel, "main");
    assert.equal(main.bundleId, SLATE_RELEASE_APPS.main.bundleId);
    assert.notEqual(beta.bundleId, main.bundleId);
  });
});
