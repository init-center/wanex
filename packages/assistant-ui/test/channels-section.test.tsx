// @vitest-environment happy-dom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { Snapshot } from "../src/application/model.js";
import type {
  ChannelAccountView,
  ChannelSettingsClient,
  Client,
} from "../src/client/contracts.js";
import { AppLanguageProvider } from "../src/i18n/provider.js";
import { encodeQrSvg } from "../src/ui/primitives/qr-svg.js";
import { ChannelsSection } from "../src/ui/settings/channels.js";
import { SettingsPage } from "../src/ui/settings/page.js";

let root: Root | undefined;

function makeSnapshot(): Snapshot {
  return {
    settings: { ok: false, error: "stub" },
    status: { ok: false, error: "stub" },
    team: {
      availability: { state: "ready" },
      conversations: [],
    },
    view: {
      theme: "light",
      settings: {
        schedules: { state: "unavailable", schedules: [] },
        plugins: { state: "unavailable", plugins: [] },
      },
    },
  } as unknown as Snapshot;
}

function makeWechatAccount(overrides?: Partial<ChannelAccountView>): ChannelAccountView {
  return {
    channelId: "ch-wechat-1",
    platform: "wechat",
    label: "微信",
    enabled: true,
    state: "online",
    ownerBound: true,
    ownerLabel: "owner-wx",
    dmPolicy: "owner_only",
    allowedPeerIds: [],
    allowGroups: false,
    supportsProactivePush: false,
    createdAt: 1,
    updatedAt: 2,
    ...overrides,
  };
}

function makeTelegramAccount(overrides?: Partial<ChannelAccountView> & { readonly clearPairing?: boolean }): ChannelAccountView {
  const { clearPairing, ...rest } = overrides ?? {};
  const base: ChannelAccountView = {
    channelId: "ch-tg-1",
    platform: "telegram",
    label: "Wanex Bot",
    enabled: true,
    state: "pairing_owner",
    botUsername: "wanex_demo_bot",
    ownerBound: false,
    dmPolicy: "owner_only",
    allowedPeerIds: [],
    allowGroups: false,
    supportsProactivePush: true,
    createdAt: 1,
    updatedAt: 2,
    ...(clearPairing
      ? {}
      : {
          ownerPairing: {
            pairUrl: "https://t.me/wanex_demo_bot?start=pairtoken123",
            pairCode: "654321",
            expiresAt: Date.now() + 600_000,
          },
        }),
  };
  return { ...base, ...rest };
}

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
});

afterEach(async () => {
  vi.useRealTimers();
  await act(async () => root?.unmount());
  root = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe("Phase 2071-A: Shared QR encoder capacity & Lunar Channels settings UI", () => {
  it("encodes extended Version 11-14 payloads cleanly for long IM OAuth URLs", () => {
    const longUrl = `https://open.example.com/oauth/authorize?client_id=wanex&state=${"a".repeat(240)}`;
    const qr = encodeQrSvg(longUrl, 4);
    expect(qr.version).toBeGreaterThanOrEqual(11);
    expect(qr.version).toBeLessThanOrEqual(14);
    expect(qr.pathData.length).toBeGreaterThan(200);
  });

  it("shows the Channels navigation tab in SettingsPage only when client.channelSettings is present", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);

    const baseClient = {
      readSnapshot: vi.fn(),
      dispatchAction: vi.fn(),
    } as unknown as Client;

    await act(async () => {
      root!.render(
        <AppLanguageProvider locale="zh-CN">
          <SettingsPage
            client={baseClient}
            snapshot={makeSnapshot()}
            selectedSection="general"
            onSectionChange={vi.fn()}
            pageRef={{ current: null }}
            dispatch={vi.fn()}
            dispatchResult={vi.fn()}
            refreshError={undefined}
            refreshing={false}
            retryRefresh={vi.fn()}
            onSnapshot={vi.fn()}
            onError={vi.fn()}
            onClose={vi.fn()}
            onKeyDown={vi.fn()}
          />
        </AppLanguageProvider>,
      );
    });
    expect(document.querySelector('[data-ui-settings-nav="channels"]')).toBeNull();

    const channelSettings: ChannelSettingsClient = {
      listChannels: vi.fn(async () => []),
      startQrOnboarding: vi.fn(),
      pollQrOnboarding: vi.fn(),
      cancelQrOnboarding: vi.fn(),
      connectTelegram: vi.fn(),
      connectChannel: vi.fn(),
      refreshOwnerPairing: vi.fn(),
      updateChannel: vi.fn(),
      sendTestMessage: vi.fn(),
      disconnectChannel: vi.fn(),
    };

    await act(async () => {
      root!.render(
        <AppLanguageProvider locale="zh-CN">
          <SettingsPage
            client={{ ...baseClient, channelSettings }}
            snapshot={makeSnapshot()}
            selectedSection="channels"
            onSectionChange={vi.fn()}
            pageRef={{ current: null }}
            dispatch={vi.fn()}
            dispatchResult={vi.fn()}
            refreshError={undefined}
            refreshing={false}
            retryRefresh={vi.fn()}
            onSnapshot={vi.fn()}
            onError={vi.fn()}
            onClose={vi.fn()}
            onKeyDown={vi.fn()}
          />
        </AppLanguageProvider>,
      );
    });
    expect(document.querySelector('[data-ui-settings-nav="channels"]')).not.toBeNull();
    expect(document.querySelector("[data-ui-channels-section]")).not.toBeNull();
    for (const platform of ["wechat", "wecom", "feishu", "dingtalk", "qq", "telegram"]) {
      expect(document.querySelector(`[data-ui-channel-mark="${platform}"]`)).not.toBeNull();
    }
    expect(document.querySelectorAll('[data-ui-channel-mark="feishu"] > path')).toHaveLength(3);
    // Concise subtitle without enumerating all 6 platform names
    const sectionText = document.querySelector("[data-ui-channels-section]")?.textContent ?? "";
    expect(sectionText).toContain("连接常用聊天应用，随时与你的助手对话。");
    expect(sectionText).not.toContain("通过微信、企业微信、飞书、钉钉、QQ 或 Telegram");
  });

  it("enlarges guide-strip QR into a centered MagicTreeQr Zoom Lightbox and dismisses cleanly on Escape", async () => {
    const channelSettings: ChannelSettingsClient = {
      listChannels: vi.fn(async () => []),
      startQrOnboarding: vi.fn(),
      pollQrOnboarding: vi.fn(),
      cancelQrOnboarding: vi.fn(),
      connectTelegram: vi.fn(),
      connectChannel: vi.fn(),
      refreshOwnerPairing: vi.fn(),
      updateChannel: vi.fn(),
      sendTestMessage: vi.fn(),
      disconnectChannel: vi.fn(),
    };

    const host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);

    await act(async () => {
      root!.render(
        <AppLanguageProvider locale="zh-CN">
          <ChannelsSection channels={channelSettings} snapshot={makeSnapshot()} />
        </AppLanguageProvider>,
      );
    });

    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-ui-connect-channel="qq"]')!.click();
    });
    const inlineQr = document.querySelector("[data-ui-guide-qr] [data-ui-magic-tree-qr]");
    expect(inlineQr).not.toBeNull();
    expect(inlineQr!.querySelector("svg path")).not.toBeNull();
    const zoomTrigger = document.querySelector<HTMLButtonElement>("[data-ui-guide-qr-zoom]");
    expect(zoomTrigger).not.toBeNull();
    expect(zoomTrigger!.textContent).toContain("放大二维码");

    await act(async () => {
      zoomTrigger!.click();
    });
    const lightbox = document.querySelector("[data-ui-qr-zoom-dialog]");
    expect(lightbox).not.toBeNull();
    expect(lightbox!.querySelector("[data-ui-magic-tree-qr]")).not.toBeNull();

    await act(async () => {
      const dialogPopup = lightbox!.closest("[data-ui-editor-dialog]")!;
      dialogPopup.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(document.querySelector("[data-ui-qr-zoom-dialog]")).toBeNull();
    // Underlying QQ connect dialog stays open
    expect(document.querySelector('[data-ui-channel-connect-platform="qq"]')).not.toBeNull();
  });

  it("completes WeChat native QR onboarding with zero credential inputs and live status polling", async () => {
    vi.useFakeTimers();
    let connected: readonly ChannelAccountView[] = [];
    let pollStep = 0;

    const channelSettings: ChannelSettingsClient = {
      listChannels: vi.fn(async () => connected),
      startQrOnboarding: vi.fn(async () => ({
        onboardingId: "ob-1",
        platform: "wechat" as const,
        qrText: "https://weixin.qq.com/x/demo-qr",
        expiresAt: Date.now() + 300_000,
        status: "wait" as const,
      })),
      pollQrOnboarding: vi.fn(async () => {
        pollStep += 1;
        if (pollStep === 1) {
          return { onboardingId: "ob-1", platform: "wechat" as const, status: "scanned" as const };
        }
        const account = makeWechatAccount();
        connected = [account];
        return {
          onboardingId: "ob-1",
          platform: "wechat" as const,
          status: "confirmed" as const,
          channel: account,
        };
      }),
      cancelQrOnboarding: vi.fn(async () => {}),
      connectTelegram: vi.fn(),
      connectChannel: vi.fn(),
      refreshOwnerPairing: vi.fn(),
      updateChannel: vi.fn(),
      sendTestMessage: vi.fn(),
      disconnectChannel: vi.fn(),
    };

    const host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);

    await act(async () => {
      root!.render(
        <AppLanguageProvider locale="zh-CN">
          <ChannelsSection channels={channelSettings} snapshot={makeSnapshot()} />
        </AppLanguageProvider>,
      );
    });

    const connectWechat = document.querySelector<HTMLButtonElement>(
      '[data-ui-connect-channel="wechat"]',
    );
    expect(connectWechat).not.toBeNull();

    await act(async () => {
      connectWechat!.click();
    });

    const dialog = document.querySelector("[data-ui-wechat-qr-dialog]");
    expect(dialog).not.toBeNull();
    // Zero manual input fields for WeChat QR onboarding!
    expect(dialog!.querySelectorAll("input")).toHaveLength(0);
    expect(dialog!.querySelector("svg path")).not.toBeNull();
    expect(
      dialog!.querySelector('[data-ui-wechat-qr-status="wait"]'),
    ).not.toBeNull();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_900);
    });
    expect(
      document.querySelector('[data-ui-wechat-qr-status="scanned"]'),
    ).not.toBeNull();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_900);
    });
    expect(
      document.querySelector('[data-ui-wechat-qr-status="confirmed"]'),
    ).not.toBeNull();
    expect(document.querySelector('[data-ui-channel-row="ch-wechat-1"]')).not.toBeNull();
  });

  it("guides Telegram token entry directly into QR owner pairing and updates live via waitOwnerPairing without polling", async () => {
    vi.useFakeTimers();
    let currentChannels: readonly ChannelAccountView[] = [];
    let resolvePairing!: (account: ChannelAccountView) => void;

    const channelSettings: ChannelSettingsClient = {
      listChannels: vi.fn(async () => currentChannels),
      startQrOnboarding: vi.fn(),
      pollQrOnboarding: vi.fn(),
      cancelQrOnboarding: vi.fn(),
      connectTelegram: vi.fn(async () => {
        const account = makeTelegramAccount();
        currentChannels = [account];
        return account;
      }),
      connectChannel: vi.fn(),
      refreshOwnerPairing: vi.fn(),
      waitOwnerPairing: vi.fn(
        () =>
          new Promise<ChannelAccountView>((resolve) => {
            resolvePairing = resolve;
          }),
      ),
      updateChannel: vi.fn(),
      sendTestMessage: vi.fn(),
      disconnectChannel: vi.fn(),
    };

    const host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);

    await act(async () => {
      root!.render(
        <AppLanguageProvider locale="zh-CN">
          <ChannelsSection channels={channelSettings} snapshot={makeSnapshot()} />
        </AppLanguageProvider>,
      );
    });

    await act(async () => {
      document
        .querySelector<HTMLButtonElement>('[data-ui-connect-channel="telegram"]')!
        .click();
    });

    const tokenInput = document.querySelector<HTMLInputElement>(
      "[data-ui-telegram-token-input]",
    )!;
    expect(tokenInput).not.toBeNull();

    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )!.set!;
      setter.call(tokenInput, "9001:AAH_valid_token_demo");
      tokenInput.dispatchEvent(new Event("input", { bubbles: true }));
    });

    await act(async () => {
      document.querySelector<HTMLButtonElement>("[data-ui-telegram-submit]")!.click();
    });

    // Smoothly advanced into Step 2: QR owner pairing + formatted 6-digit code
    expect(document.querySelector('[data-ui-telegram-step="pair"]')).not.toBeNull();
    expect(document.querySelector("[data-ui-telegram-pair-code]")?.textContent).toBe("654 321");
    expect(
      document.querySelector('[data-ui-telegram-pair-status="waiting"]'),
    ).not.toBeNull();

    // Zero listChannels polling while waiting; waitOwnerPairing resolves immediately when bound
    const listCountAfterConnect = vi.mocked(channelSettings.listChannels).mock.calls.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6_000);
    });
    expect(channelSettings.listChannels).toHaveBeenCalledTimes(listCountAfterConnect);
    expect(channelSettings.waitOwnerPairing).toHaveBeenCalledTimes(1);

    await act(async () => {
      const bound = makeTelegramAccount({
        state: "online",
        ownerBound: true,
        ownerLabel: "@alice",
        clearPairing: true,
      });
      currentChannels = [bound];
      resolvePairing(bound);
      await Promise.resolve();
    });
    expect(
      document.querySelector('[data-ui-telegram-pair-status="bound"]'),
    ).not.toBeNull();
    expect(document.querySelector('[data-ui-channel-row="ch-tg-1"]')).not.toBeNull();
  });

  it("supports toggling enabled state, updating channel settings, sending a test message, and confirmed disconnect", async () => {
    let accounts: ChannelAccountView[] = [
      makeTelegramAccount({
        state: "online",
        ownerBound: true,
        ownerLabel: "@alice",
        clearPairing: true,
      }),
    ];

    const channelSettings: ChannelSettingsClient = {
      listChannels: vi.fn(async () => accounts),
      startQrOnboarding: vi.fn(),
      pollQrOnboarding: vi.fn(),
      cancelQrOnboarding: vi.fn(),
      connectTelegram: vi.fn(),
      connectChannel: vi.fn(),
      refreshOwnerPairing: vi.fn(),
      updateChannel: vi.fn(async (req) => {
        accounts = accounts.map((item) =>
          item.channelId === req.channelId
            ? {
                ...item,
                label: req.label ?? item.label,
                enabled: req.enabled ?? item.enabled,
                state: (req.enabled ?? item.enabled) ? "online" : "paused",
                dmPolicy: req.dmPolicy ?? item.dmPolicy,
                allowGroups: req.allowGroups ?? item.allowGroups,
              }
            : item,
        );
        return accounts[0]!;
      }),
      sendTestMessage: vi.fn(async () => ({
        ok: true as const,
        delivered: true,
        message: "测试消息已发送到你的 Telegram。",
      })),
      disconnectChannel: vi.fn(async ({ channelId }) => {
        accounts = accounts.filter((item) => item.channelId !== channelId);
      }),
    };

    const host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);

    await act(async () => {
      root!.render(
        <AppLanguageProvider locale="zh-CN">
          <ChannelsSection channels={channelSettings} snapshot={makeSnapshot()} />
        </AppLanguageProvider>,
      );
    });

    // Toggle switch pauses channel
    const toggle = document.querySelector<HTMLInputElement>(
      '[data-ui-channel-row="ch-tg-1"] input[role="switch"]',
    )!;
    expect(toggle.checked).toBe(true);
    await act(async () => {
      toggle.click();
    });
    expect(channelSettings.updateChannel).toHaveBeenCalledWith({
      channelId: "ch-tg-1",
      enabled: false,
    });
    expect(document.querySelector('[data-ui-channel-state="paused"]')).not.toBeNull();

    // Open menu -> Configure -> Send Test -> Save
    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-ui-channel-menu="ch-tg-1"]')!.click();
    });
    await act(async () => {
      document.querySelector<HTMLElement>('[data-ui-channel-action="configure"]')!.click();
    });
    expect(document.querySelector("[data-ui-channel-edit-form]")).not.toBeNull();

    await act(async () => {
      document.querySelector<HTMLButtonElement>("[data-ui-channel-edit-test]")!.click();
    });
    expect(channelSettings.sendTestMessage).toHaveBeenCalledWith({ channelId: "ch-tg-1" });

    await act(async () => {
      document.querySelector<HTMLButtonElement>("[data-ui-channel-edit-save]")!.click();
    });
    expect(document.querySelector("[data-ui-channel-edit-form]")).toBeNull();

    // Open menu -> Disconnect -> Confirm
    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-ui-channel-menu="ch-tg-1"]')!.click();
    });
    await act(async () => {
      document.querySelector<HTMLElement>('[data-ui-channel-action="disconnect"]')!.click();
    });
    await act(async () => {
      document
        .querySelector<HTMLButtonElement>(
          '[data-ui-settings-confirm-action="channel-disconnect"]',
        )!
        .click();
    });
    expect(channelSettings.disconnectChannel).toHaveBeenCalledWith({ channelId: "ch-tg-1" });
    expect(document.querySelector('[data-ui-channel-row="ch-tg-1"]')).toBeNull();
  });

  it("guides Feishu/Lark credential setup into 6-digit owner pairing and updates live via waitOwnerPairing without polling", async () => {
    vi.useFakeTimers();
    let currentChannels: readonly ChannelAccountView[] = [];
    const pairingResolvers = new Map<string, (account: ChannelAccountView) => void>();

    const channelSettings: ChannelSettingsClient = {
      listChannels: vi.fn(async () => currentChannels),
      startQrOnboarding: vi.fn(),
      pollQrOnboarding: vi.fn(),
      cancelQrOnboarding: vi.fn(),
      connectTelegram: vi.fn(),
      connectChannel: vi.fn(async (req) => {
        if (req.platform === "feishu") {
          expect(req).toEqual({
            platform: "feishu",
            appId: "cli_lark_123",
            appSecret: "sec_lark_456",
            domain: "lark",
          });
          const created: ChannelAccountView = {
            channelId: "ch-feishu-1",
            platform: "feishu",
            label: "Lark",
            domain: "lark",
            enabled: true,
            state: "pairing_owner",
            ownerBound: false,
            dmPolicy: "owner_only",
            allowedPeerIds: [],
            allowGroups: false,
            supportsProactivePush: true,
            createdAt: 1,
            updatedAt: 2,
            ownerPairing: {
              pairCode: "884422",
              expiresAt: Date.now() + 600_000,
            },
          };
          currentChannels = [...currentChannels, created];
          return created;
        }
        expect(req).toEqual({
          platform: "wecom",
          botId: "aib_wecom_1",
          secret: "sec_wecom_2",
        });
        const createdWecom: ChannelAccountView = {
          channelId: "ch-wecom-1",
          platform: "wecom",
          label: "企业微信",
          enabled: true,
          state: "pairing_owner",
          ownerBound: false,
          dmPolicy: "owner_only",
          allowedPeerIds: [],
          allowGroups: false,
          supportsProactivePush: true,
          createdAt: 3,
          updatedAt: 4,
          ownerPairing: {
            pairCode: "551090",
            expiresAt: Date.now() + 600_000,
          },
        };
        currentChannels = [...currentChannels, createdWecom];
        return createdWecom;
      }),
      refreshOwnerPairing: vi.fn(),
      waitOwnerPairing: vi.fn(
        ({ channelId }) =>
          new Promise<ChannelAccountView>((resolve) => {
            pairingResolvers.set(channelId, resolve);
          }),
      ),
      updateChannel: vi.fn(),
      sendTestMessage: vi.fn(),
      disconnectChannel: vi.fn(),
    };

    const host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);

    await act(async () => {
      root!.render(
        <AppLanguageProvider locale="zh-CN">
          <ChannelsSection channels={channelSettings} snapshot={makeSnapshot()} />
        </AppLanguageProvider>,
      );
    });

    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-ui-connect-channel="feishu"]')!.click();
    });
    expect(
      document.querySelector('[data-ui-channel-connect-platform="feishu"]'),
    ).not.toBeNull();

    // Switch domain to Lark
    const larkOption = [
      ...document.querySelectorAll<HTMLButtonElement>("button[aria-pressed]"),
    ].find((btn) => btn.textContent?.trim() === "Lark")!;
    expect(larkOption).toBeDefined();
    await act(async () => {
      larkOption.click();
    });

    const primaryInput = document.querySelector<HTMLInputElement>("[data-ui-channel-primary-input]")!;
    const secretInput = document.querySelector<HTMLInputElement>("[data-ui-channel-secret-input]")!;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;

    await act(async () => {
      setter.call(primaryInput, "cli_lark_123");
      primaryInput.dispatchEvent(new Event("input", { bubbles: true }));
      setter.call(secretInput, "sec_lark_456");
      secretInput.dispatchEvent(new Event("input", { bubbles: true }));
    });

    await act(async () => {
      document.querySelector<HTMLButtonElement>("[data-ui-channel-connect-submit]")!.click();
    });

    expect(document.querySelector('[data-ui-channel-pair-step="feishu"]')).not.toBeNull();
    expect(document.querySelector("[data-ui-channel-pair-code]")?.textContent).toBe("884 422");

    const listCountAfterFeishu = vi.mocked(channelSettings.listChannels).mock.calls.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6_000);
    });
    expect(channelSettings.listChannels).toHaveBeenCalledTimes(listCountAfterFeishu);
    expect(pairingResolvers.has("ch-feishu-1")).toBe(true);
    await act(async () => {
      const bound: ChannelAccountView = {
        ...currentChannels.find((ch) => ch.channelId === "ch-feishu-1")!,
        state: "online",
        ownerBound: true,
        ownerLabel: "ou_alice",
      };
      currentChannels = currentChannels.map((ch) => (ch.channelId === "ch-feishu-1" ? bound : ch));
      pairingResolvers.get("ch-feishu-1")!(bound);
      await Promise.resolve();
    });
    expect(document.querySelector('[data-ui-channel-pair-status="bound"]')).not.toBeNull();
    expect(document.querySelector('[data-ui-channel-row="ch-feishu-1"]')).not.toBeNull();

    // Close Feishu dialog and verify WeCom guided setup reaches Step 2 pairing cleanly
    const doneBtn = [...document.querySelectorAll<HTMLButtonElement>("button")].find(
      (btn) => btn.textContent?.trim() === "完成",
    )!;
    await act(async () => {
      doneBtn.click();
    });

    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-ui-connect-channel="wecom"]')!.click();
    });
    expect(document.querySelector('[data-ui-channel-connect-platform="wecom"]')).not.toBeNull();
    const wecomPrimary = document.querySelector<HTMLInputElement>("[data-ui-channel-primary-input]")!;
    const wecomSecret = document.querySelector<HTMLInputElement>("[data-ui-channel-secret-input]")!;
    await act(async () => {
      setter.call(wecomPrimary, "aib_wecom_1");
      wecomPrimary.dispatchEvent(new Event("input", { bubbles: true }));
      setter.call(wecomSecret, "sec_wecom_2");
      wecomSecret.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      document.querySelector<HTMLButtonElement>("[data-ui-channel-connect-submit]")!.click();
    });
    expect(document.querySelector('[data-ui-channel-pair-step="wecom"]')).not.toBeNull();
    expect(document.querySelector("[data-ui-channel-pair-code]")?.textContent).toBe("551 090");
    expect(document.querySelector('[data-ui-channel-row="ch-wecom-1"]')).not.toBeNull();
  });
});
