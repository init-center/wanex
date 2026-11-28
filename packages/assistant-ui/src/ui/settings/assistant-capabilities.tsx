import { useEffect, useState } from "react";
import type { AssistantDefinition } from "@wanex/assistant/assistants";
import type { SkillLibraryReadModel } from "@wanex/assistant/skills";
import type { Client, McpServerList } from "../../client/contracts.js";
import { useAppTranslation } from "../../i18n/provider.js";
import { Segmented } from "../primitives/segmented.js";
import { skillSources } from "./skill-sources.js";
import sourceStyles from "./skills.module.css";
import styles from "./capabilities.module.css";
import actions from "../primitives/styles.module.css";
import assistantStyles from "./assistants.module.css";
import { cx } from "../cx.js";

export function AssistantCapabilities({
  client,
  definition,
  disabled,
  onChange,
}: {
  readonly client: Pick<Client, "skillLibrary" | "mcpSettings">;
  readonly definition: AssistantDefinition;
  readonly disabled: boolean;
  readonly onChange: (definition: AssistantDefinition) => void;
}) {
  const { t } = useAppTranslation("settings");
  const [skills, setSkills] = useState<SkillLibraryReadModel>(),
    [servers, setServers] = useState<McpServerList>();
  const [failed, setFailed] = useState(false),
    [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setFailed(false);
    setSkills(undefined);
    setServers(undefined);
    void Promise.all([client.skillLibrary?.list(), client.mcpSettings?.listServers()])
      .then(([a, b]) => {
        if (active) {
          setSkills(a);
          setServers(b);
        }
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [client.skillLibrary, client.mcpSettings, attempt]);
  const selected = definition.skills?.mode === "selected" ? definition.skills.ids : undefined;
  const groups = skillSources(skills, { personal: t("mySkills"), builtin: t("builtinSkills") });
  return (
    <div
      className={cx(styles.page, assistantStyles.library)}
      data-ui-assistant-library-capabilities
    >
      {client.skillLibrary ? (
        <fieldset className={styles.selection} disabled={disabled}>
          <legend>{t("skills")}</legend>
          <Segmented
            label={t("skills")}
            value={selected ? "selected" : "automatic"}
            disabled={disabled}
            onChange={(mode) =>
              onChange({
                ...definition,
                skills: mode === "automatic" ? { mode } : { mode, ids: selected ?? [] },
              })
            }
            options={[
              { value: "automatic", label: t("skillsAutomatic") },
              { value: "selected", label: t("skillsSelected") },
            ]}
          />
          {selected ? (
            <>
              {groups.map((group) => (
                <section
                  key={group.id}
                  className={cx(styles.selection, assistantStyles.skillSource)}
                  data-ui-assistant-skill-source={group.id}
                >
                  <h3 className={sourceStyles.sourceHeading}>{group.title}</h3>
                  {group.skills.map((skill) => (
                    <label className={styles.check} key={skill.id}>
                      <input
                        type="checkbox"
                        checked={selected.includes(skill.id)}
                        disabled={!skill.enabled && !selected.includes(skill.id)}
                        onChange={(e) =>
                          onChange({
                            ...definition,
                            skills: {
                              mode: "selected",
                              ids: e.currentTarget.checked
                                ? [...selected, skill.id]
                                : selected.filter((id) => id !== skill.id),
                            },
                          })
                        }
                      />
                      <span>
                        {skill.name}
                        <small>{skill.description}</small>
                        {!skill.enabled ? <small>{t("skillDisabled")}</small> : null}
                      </span>
                    </label>
                  ))}
                </section>
              ))}
              {skills
                ? selected
                    .filter((id) => !skills.skills.some((skill) => skill.id === id))
                    .map((id) => (
                      <label className={styles.check} key={id}>
                        <input
                          type="checkbox"
                          checked
                          onChange={() =>
                            onChange({
                              ...definition,
                              skills: {
                                mode: "selected",
                                ids: selected.filter((value) => value !== id),
                              },
                            })
                          }
                        />
                        <span>
                          {t("selectedSkillOutsideScope")}
                          <small>{id}</small>
                        </span>
                      </label>
                    ))
                : null}
              {skills && !skills.skills.length ? (
                <p className={styles.muted}>{t("skillEmpty")}</p>
              ) : null}
            </>
          ) : (
            <p className={styles.muted}>{t("skillsAutomaticHint")}</p>
          )}
        </fieldset>
      ) : null}
      {client.mcpSettings ? (
        <fieldset className={styles.selection} disabled={disabled}>
          <legend>{t("assistantServers")}</legend>
          <label className={styles.check}>
            <input
              type="checkbox"
              checked={definition.mcpServerIds === undefined}
              onChange={(e) => {
                if (e.currentTarget.checked) {
                  const { mcpServerIds: _, ...next } = definition;
                  onChange(next);
                } else onChange({ ...definition, mcpServerIds: [] });
              }}
            />
            {t("assistantServersAll")}
          </label>
          {definition.mcpServerIds === undefined
            ? null
            : servers?.servers
                .filter((s) => s.serverId)
                .map((server) => (
                  <label className={styles.check} key={server.serverId}>
                    <input
                      type="checkbox"
                      checked={definition.mcpServerIds?.includes(server.serverId!) ?? false}
                      onChange={(e) =>
                        onChange({
                          ...definition,
                          mcpServerIds: e.currentTarget.checked
                            ? [...definition.mcpServerIds!, server.serverId!]
                            : definition.mcpServerIds!.filter((id) => id !== server.serverId),
                        })
                      }
                    />
                    {server.label ?? server.serverId}
                  </label>
                ))}
          {servers && definition.mcpServerIds
            ? definition.mcpServerIds
                .filter((id) => !servers.servers.some((server) => server.serverId === id))
                .map((id) => (
                  <label className={styles.check} key={id}>
                    <input
                      type="checkbox"
                      checked
                      onChange={() =>
                        onChange({
                          ...definition,
                          mcpServerIds: definition.mcpServerIds!.filter((value) => value !== id),
                        })
                      }
                    />
                    <span>
                      {id}
                      <small>{t("selectedServerUnavailable")}</small>
                    </span>
                  </label>
                ))
            : null}
          {servers?.servers.length === 0 ? <p className={styles.muted}>{t("noServers")}</p> : null}
        </fieldset>
      ) : null}
      {failed ? (
        <div role="alert">
          <p className={styles.error}>{t("skillLoadFailed")}</p>
          <button type="button" className={actions.button} onClick={() => setAttempt((n) => n + 1)}>
            {t("retry")}
          </button>
        </div>
      ) : null}
    </div>
  );
}
