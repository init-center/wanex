import { createRoot, type Root } from "react-dom/client";
import { App } from "../ui/shell/app.js";
import type { AppProps } from "./contracts.js";

export interface MountClientOptions extends AppProps {
  readonly root: HTMLElement;
}

export interface MountedClient {
  readonly root: Root;
  unmount(): void;
}

export function mountClient(
  options: MountClientOptions,
): MountedClient {
  const root = createRoot(options.root);
  root.render(
    <App
      client={options.client}
      {...(options.initialSnapshot === undefined
        ? {}
        : { initialSnapshot: options.initialSnapshot })}
      {...(options.onThemeChange === undefined
        ? {}
        : { onThemeChange: options.onThemeChange })}
      {...(options.openSettingsRequest === undefined
        ? {}
        : { openSettingsRequest: options.openSettingsRequest })}
      {...(options.clientLanguages === undefined ? {} : { clientLanguages: options.clientLanguages })}
      {...(options.onLanguageChange === undefined ? {} : { onLanguageChange: options.onLanguageChange })}
      {...(options.composerContext === undefined ? {} : { composerContext: options.composerContext })}
    />,
  );
  return { root, unmount: () => root.unmount() };
}
