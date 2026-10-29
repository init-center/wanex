import { useState } from "react";
import { createRoot } from "react-dom/client";
import { AppLanguageProvider } from "../../../../packages/assistant-ui/src/i18n/provider.js";
import { PortalContainerProvider } from "../../../../packages/assistant-ui/src/ui/primitives/portal.js";
import { ConfirmDialog } from "../../../../packages/assistant-ui/src/ui/primitives/confirm-dialog.js";
import { Menu, MenuTrigger, MenuContent, MenuItem } from "../../../../packages/assistant-ui/src/ui/primitives/menu.js";
import { Select } from "../../../../packages/assistant-ui/src/ui/primitives/select.js";
import { ModelSelect } from "../../../../packages/assistant-ui/src/ui/settings/model-select.js";
import navigation from "../../../../packages/assistant-ui/src/ui/navigation/styles.module.css";
import shell from "../../../../packages/assistant-ui/src/ui/shell/styles.module.css";
import settings from "../../../../packages/assistant-ui/src/ui/settings/styles.module.css";
import "../../../../packages/assistant-ui/src/assets/styles.css";
import "./fixture.css";

function Fixture() {
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [menu, setMenu] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const [value, setValue] = useState("a");
  const [selected, setSelected] = useState(0);
  const locale = new URLSearchParams(location.search).get("locale") === "zh-CN" ? "zh-CN" : "en";
  return <AppLanguageProvider locale={locale}>
    <div ref={setContainer} className={shell.shell} data-ui-assistant-shell data-theme={new URLSearchParams(location.search).get("theme") ?? "light"}>
      <PortalContainerProvider value={container}>
        <main data-ui-settings-panel className="motion-fixture">
          <h1>{locale === "zh-CN" ? "交互动效验证" : "Interaction motion verification"}</h1>
          <p>{locale === "zh-CN" ? "使用实际菜单、确认弹窗和模型选择器。" : "Production menus, confirmation dialog and model selector."}</p>
          <Menu open={menu} onOpenChange={setMenu}>
            <MenuTrigger data-menu-trigger>Menu</MenuTrigger>
            <MenuContent label="Actions" side="bottom" data-motion-menu>
              <MenuItem title="Select" onSelect={() => setSelected(n => n + 1)} />
            </MenuContent>
          </Menu>
          <button data-confirm-trigger onClick={() => setConfirm(true)}>Confirm</button>
          <ConfirmDialog open={confirm} title="Remove connection?" description="A controlled fixture. No connection is changed."
            confirmLabel="Remove" cancelLabel="Cancel" onConfirm={() => setSelected(n => n + 1)} onCancel={() => setConfirm(false)} qa="motion" />
          <Select name="choice" label="Choice" value={value} onValueChange={setValue} options={[{ value: "a", label: "Alpha" }, { value: "b", label: "Beta" }]} />
          <ModelSelect name="model" label="Model" options={[{ value: "a", label: "Alpha" }, { value: "b", label: "Beta" }]}
            value={value} placeholder="Choose" searchLabel="Search" emptyLabel="No models" disabled={false} onValueChange={setValue} />
          <button data-after-model>Next field</button>
          <details className={settings["settings-advanced"]} data-motion-details><summary>Details</summary><p>Bounded details revealed by the reader.</p><button>Detail action</button></details>
          <div data-ui-layout data-ui-sidebar-open={String(drawer)}>
            <button data-drawer-trigger onClick={() => setDrawer(open => !open)}>Drawer</button>
            <aside data-motion-drawer className={navigation.sidebar} inert={!drawer}><button onClick={() => setDrawer(false)}>Close drawer</button><p>Conversation navigation</p></aside>
          </div>
          <output data-selections>{selected}</output>
        </main>
      </PortalContainerProvider>
    </div>
  </AppLanguageProvider>;
}

createRoot(document.getElementById("root")!).render(<Fixture />);
