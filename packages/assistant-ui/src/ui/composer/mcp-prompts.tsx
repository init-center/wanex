import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import type { McpCatalog, McpSettingsClient } from "../../client/contracts.js";
import { useAppTranslation } from "../../i18n/provider.js";
import { FileText, Sparkles } from "../icons/index.js";
import { EditorDialog } from "../primitives/editor-dialog.js";
import actionStyles from "../primitives/styles.module.css";
import type { ComposerCommand } from "./commands.js";
import styles from "./mcp-prompts.module.css";

const MAX_READY_SERVERS = 8;
const CATALOG_CACHE_TTL_MS = 30_000;

interface CachedServerCatalog {
  readonly serverId: string;
  readonly serverLabel: string;
  readonly catalog: McpCatalog;
}

export interface PendingMcpPrompt {
  readonly serverId: string;
  readonly serverLabel: string;
  readonly prompt: McpCatalog["prompts"][number];
  readonly tokenRange: { readonly start: number; readonly end: number };
}

interface CatalogCacheEntry {
  readonly loadedAt: number;
  readonly catalogs: readonly CachedServerCatalog[];
}

const catalogCache = new WeakMap<McpSettingsClient, CatalogCacheEntry>();

export function clearMcpComposerCatalogCache(client: McpSettingsClient): void {
  catalogCache.delete(client);
}

function slugToken(value: string): string {
  return value
    .trim()
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}_:.-]+/gu, "-")
    .replace(/^-+|-+$/g, "") || "item";
}

export function useMcpComposerCommands(options: {
  readonly mcpSettings: McpSettingsClient | undefined;
  readonly active: boolean;
  readonly tokenRange: { readonly start: number; readonly end: number } | undefined;
  readonly onInsertText: (
    text: string,
    range?: { readonly start: number; readonly end: number },
  ) => void;
  readonly onError: (message: string) => void;
}) {
  const { mcpSettings, active, tokenRange, onInsertText, onError } = options;
  const { t } = useAppTranslation("commands");
  const [catalogs, setCatalogs] = useState<readonly CachedServerCatalog[]>([]);
  const [loading, setLoading] = useState(false);
  const [pendingPrompt, setPendingPrompt] = useState<PendingMcpPrompt>();
  const [busy, setBusy] = useState(false);
  const [dialogError, setDialogError] = useState<string>();
  const requestSeq = useRef(0);

  useEffect(() => {
    if (!active || !mcpSettings?.catalog) {
      setLoading(false);
      return;
    }
    const cached = catalogCache.get(mcpSettings);
    if (cached && Date.now() - cached.loadedAt < CATALOG_CACHE_TTL_MS) {
      setCatalogs(cached.catalogs);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    void mcpSettings
      .listServers()
      .then(async (list) => {
        const ready = list.servers
          .filter(
            (server): server is typeof server & { readonly serverId: string } =>
              server.enabled === true &&
              server.runtimeState === "ready" &&
              typeof server.serverId === "string" &&
              server.serverId.length > 0,
          )
          .slice(0, MAX_READY_SERVERS);
        const loaded = await Promise.all(
          ready.map(async (server): Promise<CachedServerCatalog | undefined> => {
            try {
              const catalog = await mcpSettings.catalog!({ serverId: server.serverId });
              return {
                serverId: server.serverId,
                serverLabel: server.label?.trim() || server.serverId,
                catalog,
              };
            } catch {
              return undefined;
            }
          }),
        );
        const valid = loaded.filter(
          (entry): entry is CachedServerCatalog => entry !== undefined,
        );
        catalogCache.set(mcpSettings, { loadedAt: Date.now(), catalogs: valid });
        if (!cancelled) {
          setCatalogs(valid);
          setLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [active, mcpSettings]);

  const promptNameCounts = new Map<string, number>();
  const resourceNameCounts = new Map<string, number>();
  for (const entry of catalogs) {
    for (const prompt of entry.catalog.prompts) {
      const slug = slugToken(prompt.name);
      promptNameCounts.set(slug, (promptNameCounts.get(slug) ?? 0) + 1);
    }
    for (const resource of entry.catalog.resources) {
      const slug = slugToken(resource.name);
      resourceNameCounts.set(slug, (resourceNameCounts.get(slug) ?? 0) + 1);
    }
  }

  async function resolvePrompt(
    serverId: string,
    name: string,
    args: Readonly<Record<string, string>>,
    range: { readonly start: number; readonly end: number } | undefined,
    fromDialog: boolean,
  ): Promise<boolean> {
    if (!mcpSettings?.previewPrompt) return false;
    const seq = ++requestSeq.current;
    setBusy(true);
    if (fromDialog) setDialogError(undefined);
    try {
      const preview = await mcpSettings.previewPrompt({
        serverId,
        name,
        arguments: args,
      });
      if (seq !== requestSeq.current) return false;
      onInsertText(preview.text, range);
      if (fromDialog) setPendingPrompt(undefined);
      return true;
    } catch {
      if (seq === requestSeq.current) {
        if (fromDialog) setDialogError(t("mcpPromptLoadFailed"));
        else onError(t("mcpPromptLoadFailed"));
      }
      return false;
    } finally {
      if (seq === requestSeq.current) setBusy(false);
    }
  }

  async function resolveResource(
    serverId: string,
    serverLabel: string,
    resource: McpCatalog["resources"][number],
    range: { readonly start: number; readonly end: number } | undefined,
  ): Promise<void> {
    if (!mcpSettings?.previewResource) return;
    const seq = ++requestSeq.current;
    setBusy(true);
    try {
      const preview = await mcpSettings.previewResource({
        serverId,
        uri: resource.uri,
      });
      if (seq !== requestSeq.current) return;
      const formatted = `[MCP resource ${serverLabel} · ${resource.name} (${resource.uri})]\n${preview.text}`;
      onInsertText(formatted, range);
    } catch {
      if (seq === requestSeq.current) {
        onError(t("mcpResourceLoadFailed"));
      }
    } finally {
      if (seq === requestSeq.current) setBusy(false);
    }
  }

  const commands: ComposerCommand[] = [];
  if (mcpSettings?.previewPrompt) {
    for (const entry of catalogs) {
      for (const prompt of entry.catalog.prompts) {
        const slug = slugToken(prompt.name);
        const qualified = (promptNameCounts.get(slug) ?? 0) > 1
          ? `${slugToken(entry.serverId)}:${slug}`
          : slug;
        const argHint =
          prompt.arguments.length > 0
            ? t("mcpPromptArgCount", { count: prompt.arguments.length })
            : undefined;
        const currentRange = tokenRange;
        commands.push({
          section: "prompts",
          id: `mcp-prompt:${entry.serverId}:${prompt.name}`,
          slash: `/${qualified}`,
          title: prompt.name,
          description: [entry.serverLabel, prompt.description, argHint]
            .filter(Boolean)
            .join(" · "),
          icon: <Sparkles size={16} />,
          select: () => {
            if (prompt.arguments.length === 0) {
              void resolvePrompt(entry.serverId, prompt.name, {}, currentRange, false);
              return;
            }
            setDialogError(undefined);
            setPendingPrompt({
              serverId: entry.serverId,
              serverLabel: entry.serverLabel,
              prompt,
              tokenRange: currentRange ?? { start: 0, end: 0 },
            });
          },
        });
      }
    }
  }
  if (mcpSettings?.previewResource) {
    for (const entry of catalogs) {
      for (const resource of entry.catalog.resources) {
        const slug = slugToken(resource.name);
        const qualified = (resourceNameCounts.get(slug) ?? 0) > 1
          ? `${slugToken(entry.serverId)}:${slug}`
          : slug;
        const currentRange = tokenRange;
        commands.push({
          section: "resources",
          id: `mcp-resource:${entry.serverId}:${resource.uri}`,
          slash: `/${qualified}`,
          title: resource.name,
          description: [entry.serverLabel, resource.uri, resource.description]
            .filter(Boolean)
            .join(" · "),
          icon: <FileText size={16} />,
          select: () => {
            void resolveResource(entry.serverId, entry.serverLabel, resource, currentRange);
          },
        });
      }
    }
  }

  return {
    commands,
    loading,
    busy,
    pendingPrompt,
    dialogError,
    closePromptDialog: () => {
      setPendingPrompt(undefined);
      setDialogError(undefined);
    },
    submitPromptArguments: async (args: Readonly<Record<string, string>>) => {
      if (!pendingPrompt) return;
      const missingRequired = pendingPrompt.prompt.arguments.some(
        (arg) => arg.required && !(args[arg.name]?.trim()),
      );
      if (missingRequired) {
        setDialogError(t("mcpPromptRequiredError"));
        return;
      }
      const filtered: Record<string, string> = {};
      for (const arg of pendingPrompt.prompt.arguments) {
        const value = args[arg.name];
        if (value !== undefined && value.length > 0) {
          filtered[arg.name] = value;
        }
      }
      await resolvePrompt(
        pendingPrompt.serverId,
        pendingPrompt.prompt.name,
        filtered,
        pendingPrompt.tokenRange,
        true,
      );
    },
  };
}

export function McpPromptArgumentsDialog(props: {
  readonly pending: PendingMcpPrompt | undefined;
  readonly busy: boolean;
  readonly error: string | undefined;
  readonly returnFocus?: () => HTMLElement | null;
  readonly onClose: () => void;
  readonly onSubmit: (args: Readonly<Record<string, string>>) => Promise<void> | void;
}): ReactNode {
  const { pending, busy, error, returnFocus, onClose, onSubmit } = props;
  const { t } = useAppTranslation("commands");
  const [values, setValues] = useState<Record<string, string>>({});

  useEffect(() => {
    setValues({});
  }, [pending?.serverId, pending?.prompt.name]);

  if (!pending) return null;

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    void onSubmit(values);
  };

  return (
    <EditorDialog
      title={`${pending.serverLabel} · /${pending.prompt.name}`}
      closeLabel={t("close")}
      busy={busy}
      onClose={onClose}
      {...(returnFocus ? { returnFocus } : {})}
    >
      <form className={styles["form"]} data-ui-mcp-prompt-dialog onSubmit={handleSubmit}>
        {pending.prompt.description ? (
          <p className={styles["description"]}>{pending.prompt.description}</p>
        ) : null}
        {pending.prompt.arguments.map((arg, idx) => (
          <label key={arg.name} className={styles["field"]}>
            <span className={styles["label"]}>
              <span>{arg.name}</span>
              {arg.required ? (
                <span className={styles["required"]}>{t("mcpPromptRequired")}</span>
              ) : null}
            </span>
            {arg.description ? (
              <span className={styles["hint"]}>{arg.description}</span>
            ) : null}
            <input
              type="text"
              className={styles["input"]}
              data-ui-mcp-prompt-arg={arg.name}
              autoFocus={idx === 0}
              required={arg.required}
              disabled={busy}
              value={values[arg.name] ?? ""}
              onChange={(event) =>
                setValues((prev) => ({ ...prev, [arg.name]: event.target.value }))
              }
            />
          </label>
        ))}
        {error ? (
          <div role="alert" className={styles["error"]}>
            {error}
          </div>
        ) : null}
        <div className={actionStyles.dialogActions}>
          <button
            type="button"
            className={actionStyles.button}
            disabled={busy}
            onClick={onClose}
          >
            {t("mcpPromptCancel")}
          </button>
          <button
            type="submit"
            className={actionStyles.button}
            data-tone="primary"
            data-ui-mcp-prompt-submit
            disabled={busy}
          >
            {t("mcpPromptInsert")}
          </button>
        </div>
      </form>
    </EditorDialog>
  );
}
