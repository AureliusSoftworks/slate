/** Two installed apps. Beta is the frequent dev app. It is not a nightly and not a pre-release channel. */
export const SLATE_RELEASE_APPS = {
  main: {
    channel: "main",
    appName: "Slate",
    bundleId: "com.aureliussoftworks.slate",
    feedName: "main.json",
  },
  beta: {
    channel: "beta",
    appName: "Slate Beta",
    bundleId: "com.aureliussoftworks.slate.beta",
    feedName: "beta.json",
  },
} as const;

export type SlateReleaseChannel = keyof typeof SLATE_RELEASE_APPS;

export const SLATE_APP_VERSION = "0.1.0";

export function slateReleaseChannel(value: string | undefined): SlateReleaseChannel {
  return value === "beta" ? "beta" : "main";
}

/** A packaged app writes this. Only an explicit main or beta value counts. */
export function slateBundledChannel(value: string | undefined): SlateReleaseChannel | null {
  const trimmed = value?.trim();
  if (trimmed === "beta" || trimmed === "main") return trimmed;
  return null;
}

/**
 * The file shipped inside the app wins, so a beta install cannot be pointed at
 * main by clearing an environment variable.
 */
export function slateInstalledChannel(
  envValue: string | undefined,
  bundledValue: string | undefined,
): SlateReleaseChannel {
  return slateBundledChannel(bundledValue) ?? slateReleaseChannel(envValue);
}

function versionParts(version: string): number[] {
  return version.split(".").map((part) => {
    const parsed = Number.parseInt(part, 10);
    return Number.isFinite(parsed) ? parsed : 0;
  });
}

/** Positive when the feed is newer than the installed app. */
export function compareSlateVersions(installed: string, feed: string): number {
  const left = versionParts(installed);
  const right = versionParts(feed);
  const length = Math.max(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    const difference = (right[index] ?? 0) - (left[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

export type SlateUpdateOffer =
  | { available: true; appName: string; version: string; channel: SlateReleaseChannel }
  | { available: false; reason: "other_app" | "current"; channel: SlateReleaseChannel };

/**
 * An update may apply only to the app that asked. Main never installs beta, and beta never installs main.
 * A feed that names the other bundle is refused even when its channel string matches.
 */
export function slateUpdateOffer(input: {
  installed: SlateReleaseChannel;
  feedChannel: SlateReleaseChannel;
  installedVersion: string;
  feedVersion: string;
  feedBundleId?: string;
}): SlateUpdateOffer {
  const channel = input.installed;
  const feedBundleId = input.feedBundleId?.trim();
  const installedBundleId = SLATE_RELEASE_APPS[channel].bundleId;
  // A matching channel string is not enough. The feed has to name this app's bundle.
  if (input.installed !== input.feedChannel || (feedBundleId && feedBundleId !== installedBundleId)) {
    return { available: false, reason: "other_app", channel };
  }
  if (compareSlateVersions(input.installedVersion, input.feedVersion) <= 0) {
    return { available: false, reason: "current", channel };
  }
  return {
    available: true,
    appName: SLATE_RELEASE_APPS[channel].appName,
    version: input.feedVersion,
    channel,
  };
}
