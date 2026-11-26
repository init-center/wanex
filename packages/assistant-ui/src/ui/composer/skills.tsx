import { useEffect, useState } from "react";
import type { ComposerSkill, SkillLibraryPort } from "@wanex/assistant/skills";
import { BookOpen, UserRound, X } from "../icons/index.js";
import { useAppTranslation } from "../../i18n/provider.js";
import type { ComposerCommand } from "./commands.js";
import styles from "./styles.module.css";

import type { DraftSkill, SkillTarget } from "../../client/contracts.js";

export function useSkillCommands(library: SkillLibraryPort | undefined, targets: readonly SkillTarget[], active: boolean,
  select: (skill: DraftSkill) => void, token = "") {
  const scope = active && library?.composer ? JSON.stringify(targets) : "";
  const [choosing, setChoosing] = useState<{ scope: string; token: string; id: string }>();
  const [result, setResult] = useState<{ scope: string; rows: readonly (ComposerSkill & SkillTarget)[]; failed?: boolean }>();
  useEffect(() => {
    if (!scope || !library?.composer) { setResult(undefined); setChoosing(undefined); return; }
    let current = true;
    const read = library.composer.bind(library);
    const selection: SkillTarget[] = JSON.parse(scope);
    void Promise.all(selection.map(async target => {
      const catalog = await read({ assistantId: target.assistantId, ...(target.sessionId ? { sessionId: target.sessionId } : {}) });
      return catalog.skills.map(skill => ({ ...skill, ...target }));
    })).then(groups => { if (current) setResult({ scope, rows: groups.flat() }); },
      () => { if (current) setResult({ scope, rows: [], failed: true }); });
    return () => { current = false; };
  }, [library, scope]);
  const rows = result?.scope === scope ? result.rows : [];
  const bySkill = new Map<string, typeof rows[number][]>();
  const nameCounts = new Map<string, number>();
  for (const row of rows) {
    const group = bySkill.get(row.id);
    if (group) group.push(row);
    else {
      bySkill.set(row.id, [row]);
      nameCounts.set(row.name, (nameCounts.get(row.name) ?? 0) + 1);
    }
  }
  const chooseMember = choosing?.scope === scope && choosing.token === token ? bySkill.get(choosing.id) : undefined;
  const commands: ComposerCommand[] = chooseMember ? chooseMember.map(row => ({
    id: row.participantId!, slash: "/" + row.name, label: row.member!, title: row.name, description: "/" + row.name,
    icon: <UserRound size={16}/>, select: () => select(row),
  })) : Array.from(bySkill.values(), group => {
    const row = group[0]!;
    return { section: "skills", id: row.id, slash: "/" + row.name, title: row.name,
      description: [(nameCounts.get(row.name) ?? 0) > 1 ? row.source : undefined, row.description].filter(Boolean).join(" · "), icon: <BookOpen size={16}/>,
      select: () => group.length === 1 ? select(row) : setChoosing({ scope, token, id: row.id }) };
  });
  return { commands, loading: !!scope && result?.scope !== scope, failed: !!scope && result?.scope === scope && result.failed };
}

export function SkillChip({ skill, remove }: { skill: DraftSkill; remove: () => void }) {
  const { t } = useAppTranslation("commands");
  return <button type="button" className={styles["skill-chip"]} onClick={remove} aria-label={t("removeSkill", { name: skill.name })}>
    <BookOpen size={14}/><span>{[skill.member, skill.name].filter(Boolean).join(" · ")}</span><X size={13}/>
  </button>;
}
