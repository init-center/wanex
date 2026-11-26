import type { SkillSummary } from "@wanex/assistant/skills";
import { useRef } from "react";
import { useAppTranslation } from "../../i18n/provider.js";
import { useListLayoutMotion } from "../primitives/use-list-layout-motion.js";
import { Ellipsis, Trash2 } from "../icons/index.js";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "../primitives/menu.js";
import styles from "./skills.module.css";
import shared from "../shared/styles.module.css";

export function SkillRows({ skills, query, loading, disabled, onView, onToggle, onRemove }: {
  readonly skills: readonly SkillSummary[];
  readonly query: string;
  readonly loading: boolean;
  readonly disabled: boolean;
  readonly onView: (skill: SkillSummary, opener: HTMLElement | null) => void;
  readonly onToggle: (skill: SkillSummary) => void;
  readonly onRemove: (skill: SkillSummary, opener: HTMLElement | null) => void;
}) {
  const listMotion = useListLayoutMotion(query);
  return <ul ref={listMotion} className={styles.list} data-ui-skill-list aria-busy={loading}>
    {skills.map(skill => <SkillRow key={skill.id} skill={skill} disabled={disabled}
      onView={opener => onView(skill, opener)} onToggle={() => onToggle(skill)} onRemove={opener => onRemove(skill, opener)}/>)}
  </ul>;
}

function SkillRow({ skill, disabled, onView, onToggle, onRemove }: {
  readonly skill: SkillSummary;
  readonly disabled: boolean;
  readonly onView: (opener: HTMLElement | null) => void;
  readonly onToggle: () => void;
  readonly onRemove: (opener: HTMLElement | null) => void;
}) {
  const { t } = useAppTranslation("settings");
  const menu = useRef<HTMLButtonElement>(null);
  return <li className={styles.row} data-ui-skill-row data-ui-list-item={skill.id}>
    <button type="button" className={styles.rowMain} data-ui-skill-id={skill.id} aria-label={skill.name} disabled={disabled} onClick={event => onView(event.currentTarget)}>
      <strong>{skill.name}</strong>{skill.description ? <span>{skill.description}</span> : null}
    </button>
    {!skill.enabled ? <span className={styles.muted} data-ui-skill-disabled>{t("skillDisabled")}</span> : null}
    <Menu><MenuTrigger disabled={disabled}><button ref={menu} type="button" className={`${shared["icon-button"]} ${styles.more}`} data-ui-skill-menu={skill.id} aria-label={t("skillActions", { name: skill.name })}><Ellipsis size={16}/></button></MenuTrigger>
      <MenuContent label={t("skillActions", { name: skill.name })} side="bottom" align="end">
        <MenuItem title={t("skillView")} onSelect={() => onView(menu.current)}/>
        <MenuItem title={t(skill.enabled ? "skillDisable" : "skillEnable")} data-ui-skill-toggle disabled={disabled} onSelect={onToggle}/>
        {skill.scope === "personal" ? <MenuItem title={t("skillRemove")} icon={<Trash2 size={16}/>} tone="danger" disabled={disabled} onSelect={() => onRemove(menu.current)}/> : null}
      </MenuContent>
    </Menu>
  </li>;
}
