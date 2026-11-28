export interface WanexDesktopNavigationPolicy {
  bindOwnedOrigin(url: string): void;
  allows(url: string): boolean;
}

export function allowsDesktopPermission(
  navigation: WanexDesktopNavigationPolicy,
  request: {
    readonly permission: string;
    readonly ownedContents: boolean;
    readonly mainFrame: boolean;
    readonly documentUrl: string;
    readonly requestingUrl: string | undefined;
    readonly mediaTypes?: readonly string[];
  },
): boolean {
  if (
    !request.ownedContents ||
    !request.mainFrame ||
    request.requestingUrl === undefined ||
    !navigation.allows(request.documentUrl) ||
    !navigation.allows(request.requestingUrl)
  ) {
    return false;
  }
  if (request.permission === "clipboard-sanitized-write") {
    return true;
  }
  if (request.permission === "media") {
    return (
      request.mediaTypes !== undefined &&
      request.mediaTypes.length > 0 &&
      request.mediaTypes.every((type) => type === "audio")
    );
  }
  return false;
}

export function createWanexDesktopNavigationPolicy(): WanexDesktopNavigationPolicy {
  let ownedOrigin: string | undefined;
  return {
    bindOwnedOrigin(url) {
      if (ownedOrigin !== undefined) {
        throw new Error("Desktop navigation origin is already bound");
      }
      const parsed = parseOwnedOrigin(url);
      if (parsed === undefined) {
        throw new Error("Desktop navigation origin must be a credential-free HTTP origin");
      }
      ownedOrigin = parsed;
    },
    allows(url) {
      if (ownedOrigin === undefined) return false;
      const candidate = parseOwnedOrigin(url);
      return candidate !== undefined && candidate === ownedOrigin;
    },
  };
}

function parseOwnedOrigin(value: string): string | undefined {
  try {
    const url = new URL(value);
    return (url.protocol === "http:" || url.protocol === "https:") &&
      url.username.length === 0 &&
      url.password.length === 0
      ? url.origin
      : undefined;
  } catch {
    return undefined;
  }
}

export interface WanexDesktopTitleBarOverlay {
  readonly color: string;
  readonly symbolColor: string;
  readonly height: number;
}

export interface WanexDesktopWindowChromePolicy {
  readonly documentChrome: "standard" | "integrated-macos" | "integrated-windows";
  readonly title: string;
  readonly titleBarStyle?: "hiddenInset" | "hidden";
  readonly trafficLightPosition?: { readonly x: number; readonly y: number };
  readonly titleBarOverlay?: WanexDesktopTitleBarOverlay;
}

export function resolveWindowsTitleBarOverlay(
  shouldUseDarkColors: boolean,
): WanexDesktopTitleBarOverlay {
  return {
    color: "#00000000",
    symbolColor: shouldUseDarkColors ? "#f1f1ee" : "#18181b",
    height: 44,
  };
}

export function resolveWanexDesktopWindowChrome(
  platform: NodeJS.Platform,
  shouldUseDarkColors = false,
): WanexDesktopWindowChromePolicy {
  if (platform === "darwin") {
    return {
      documentChrome: "integrated-macos",
      title: "",
      titleBarStyle: "hiddenInset",
      // Lunar: frame 8 + header 52 / 2 = 34 CSS px. Native buttons are 14 px;
      // Electron positions their top-left, not their centre. Keep real OS controls.
      trafficLightPosition: { x: 20, y: 27 },
    };
  }
  if (platform === "win32") {
    return {
      documentChrome: "integrated-windows",
      title: "Wanex",
      titleBarStyle: "hidden",
      titleBarOverlay: resolveWindowsTitleBarOverlay(shouldUseDarkColors),
    };
  }
  return {
    documentChrome: "standard",
    title: "Wanex",
  };
}
