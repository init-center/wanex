import { useEffect, useRef, useState, type ReactNode } from "react";
import type { SkillDetail, SkillLibraryPort, SkillSummary } from "@wanex/assistant/skills";
import { useAppTranslation } from "../../i18n/provider.js";
import { Download, Plus } from "../icons/index.js";
import { EditorDialog } from "../primitives/editor-dialog.js";
import { StatusToast } from "../primitives/toast.js";
import type { SettingsNavigationGuard } from "./assistants.js";
import { SettingsHeading } from "./heading.js";
import { SettingsConfirmation } from "./confirmation.js";
import { SkillDialog } from "./skill-dialog.js";
import { SkillRows } from "./skill-row.js";
import { skillSources } from "./skill-sources.js";
import { stripSkillFrontmatter, useSkills } from "./use-skills.js";
import styles from "./skills.module.css";
import actions from "../primitives/styles.module.css";
import fields from "./assistants.module.css";

interface SkillEditorDraft {
  readonly mode: "create" | "edit";
  readonly name: string;
  readonly description: string;
  readonly body: string;
  readonly initialDescription?: string;
  readonly initialBody?: string;
  readonly expectedRevision?: number;
}

function isSkillDraftDirty(draft: SkillEditorDraft | undefined): boolean {
  if (!draft) return false;
  if (draft.mode === "create") return Boolean(draft.name || draft.description || draft.body);
  return draft.description !== draft.initialDescription || draft.body !== draft.initialBody;
}

interface SkillsProps {
  readonly library: SkillLibraryPort;
  readonly navigationGuard: SettingsNavigationGuard;
}
export function SkillsSection(props: SkillsProps): ReactNode {
  const [owner, setOwner] = useState({ library: props.library, generation: 0 });
  if (owner.library !== props.library)
    setOwner({ library: props.library, generation: owner.generation + 1 });
  return <SkillsContent key={owner.generation} {...props} />;
}
function SkillsContent({ library, navigationGuard }: SkillsProps): ReactNode {
  const { t } = useAppTranslation("settings");
  const model = useSkills(library);
  const [query, setQuery] = useState("");
  const [discard, setDiscard] = useState<{ next: () => void }>();
  const [editor, setEditor] = useState<SkillEditorDraft>();
  const input = useRef<HTMLInputElement>(null),
    add = useRef<HTMLButtonElement>(null);
  const editorReturn = useRef<HTMLElement | null>(null),
    confirmationReturn = useRef<HTMLElement | null>(null);
  const current = useRef({ model, editor });
  current.current = { model, editor };
  function remember() {
    editorReturn.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : add.current;
  }
  function guard(next: () => void) {
    if (current.current.model.isBusy()) return;
    if (current.current.model.preview || isSkillDraftDirty(current.current.editor)) {
      confirmationReturn.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setDiscard({ next });
    } else next();
  }
  useEffect(() => {
    navigationGuard.current = guard;
    return () => {
      if (navigationGuard.current === guard) navigationGuard.current = undefined;
    };
  }, [navigationGuard]);
  const groups = skillSources(
    model.data,
    { personal: t("mySkills"), builtin: t("builtinSkills") },
    query,
  );
  const modal = !!(model.preview || model.selected) && !editor;
  const errorText = model.error
    ? t(
        model.error === "import"
          ? "skillImportFailed"
          : model.error === "conflict"
            ? "skillChanged"
            : model.error === "detail"
              ? "skillDetailFailed"
              : "skillOperationFailed",
      )
    : undefined;
  const confirmation = discard ? (
    <SettingsConfirmation
      title={t("discardServerDraft")}
      description={t("discardServerDraftHint")}
      confirmLabel={t("discardChanges")}
      cancelLabel={t("cancel")}
      busy={false}
      isBusy={model.isBusy}
      returnFocus={confirmationReturn}
      fallbackFocus={add}
      qa="skill-discard"
      onCancel={() => setDiscard(undefined)}
      onConfirm={() => {
        const next = discard.next;
        confirmationReturn.current = editorReturn.current;
        setDiscard(undefined);
        next();
      }}
    />
  ) : null;
  function requestRemoval(row: SkillSummary, opener: HTMLElement | null) {
    confirmationReturn.current = opener;
    model.beginRemoval(row);
  }
  function beginEdit(detail: SkillDetail) {
    const body = stripSkillFrontmatter(detail.instructions);
    model.close();
    setEditor({
      mode: "edit",
      name: detail.name,
      description: detail.description,
      body,
      initialDescription: detail.description,
      initialBody: body,
      expectedRevision: detail.revision,
    });
  }
  function rows(skills: readonly SkillSummary[]) {
    return (
      <SkillRows
        skills={skills}
        query={query}
        loading={model.loading}
        disabled={(model.busy || model.loading) && !modal}
        onView={(row, opener) => {
          editorReturn.current = opener;
          void model.show(row);
        }}
        onToggle={(row) => void model.enabled(row, !row.enabled)}
        onRemove={requestRemoval}
      />
    );
  }
  return (
    <section className={styles.page} data-ui-skills-settings>
      <input
        ref={input}
        type="file"
        multiple
        {...{ webkitdirectory: "" }}
        hidden
        onChange={(event) => {
          void model.choose(event.currentTarget.files);
          event.currentTarget.value = "";
        }}
        aria-label={t("importFolder")}
      />
      <SettingsHeading title={t("skills")}>
        <div className={styles.headingActions}>
          <button
            type="button"
            className={actions.button}
            data-ui-skill-create
            disabled={model.busy && !modal}
            onClick={() => {
              remember();
              model.close();
              setEditor({ mode: "create", name: "", description: "", body: "" });
            }}
          >
            <Plus size={16} />
            {t("newSkill")}
          </button>
          <button
            ref={add}
            type="button"
            className={actions.button}
            data-primary="true"
            data-ui-skill-add
            disabled={model.busy && !modal}
            onClick={() => {
              remember();
              input.current?.click();
            }}
          >
            <Download size={16} />
            {t("importSkill")}
          </button>
        </div>
      </SettingsHeading>
      <div className={styles.sources} data-ui-skill-group>
        {(model.data?.skills.length ?? 0) > 0 || query ? (
          <input
            className={styles.search}
            data-ui-field
            type="search"
            placeholder={t("searchSkills")}
            aria-label={t("searchSkills")}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        ) : null}
        {model.loadError ? (
          <div className={styles.feedback} role="alert">
            <p>{t("skillLoadFailed")}</p>
            <button
              className={actions.button}
              disabled={model.busy}
              data-ui-skill-list-retry
              onClick={model.refresh}
            >
              {t("retry")}
            </button>
          </div>
        ) : null}
        <div className={styles.sources}>
          {!model.data ? (
            model.loading ? (
              <p className={styles.muted} role="status">
                {t("skillsLoading")}
              </p>
            ) : null
          ) : groups.length ? (
            groups.map((group) => (
              <section
                key={group.id}
                className={styles.group}
                data-ui-skill-source={group.id}
                data-ui-list-item={group.id}
                data-ui-skill-folder={group.folderId}
              >
                <h3 className={styles.sourceHeading}>{group.title}</h3>
                {rows(group.skills)}
              </section>
            ))
          ) : (
            <p className={styles.muted} role="status">
              {t(query.trim() ? "skillNoMatches" : "skillEmpty")}
            </p>
          )}
        </div>
      </div>
      {model.data?.retainedImports?.length ? (
        <section className={styles.group} role="status">
          <p className={styles.muted}>{t("retainedSkillImports")}</p>
          {model.data.retainedImports.map((item) => (
            <p className={styles.muted} key={`${item.folderId}:${item.name}`}>
              {item.name}
              <br />
              {item.path}
            </p>
          ))}
        </section>
      ) : null}
      {!modal && !editor && !model.removing && errorText ? (
        <div role="alert" className={styles.feedback}>
          <p>{errorText}</p>
        </div>
      ) : null}
      {modal ? (
        <SkillDialog
          model={model}
          error={errorText}
          returnFocus={editorReturn}
          fallbackFocus={add}
          onClose={() => guard(model.close)}
          onRemove={requestRemoval}
          onEdit={(detail) => beginEdit(detail)}
          confirmation={confirmation}
        />
      ) : null}
      {model.removing ? (
        <SettingsConfirmation
          title={t("skillRemoveTitle", { name: model.removing.name })}
          description={t("skillRemoveHint")}
          confirmLabel={t("skillRemove")}
          cancelLabel={t("cancel")}
          busy={model.busy}
          isBusy={model.isBusy}
          confirmDisabled={model.removeBlocked}
          returnFocus={confirmationReturn}
          fallbackFocus={add}
          qa="skill-remove"
          error={
            errorText ? (
              <div className={styles.feedback}>
                <p>{errorText}</p>
                {model.removeBlocked ? (
                  <button
                    className={actions.button}
                    disabled={model.busy}
                    data-ui-skill-remove-refresh
                    onClick={() => void model.refreshRemoval()}
                  >
                    {t("retry")}
                  </button>
                ) : null}
              </div>
            ) : undefined
          }
          onCancel={model.cancelRemoval}
          onConfirm={() => {
            editorReturn.current = add.current;
            confirmationReturn.current = add.current;
            void model.remove();
          }}
        />
      ) : null}
      {editor ? (
        <EditorDialog
          title={t(editor.mode === "edit" ? "editSkill" : "newSkill")}
          closeLabel={t("close")}
          busy={model.busy}
          returnFocus={editorReturn}
          onClose={() => guard(() => setEditor(undefined))}
        >
          <form
            className={styles.frame}
            data-ui-skill-create-form={editor.mode === "create" ? "" : undefined}
            data-ui-skill-edit-form={editor.mode === "edit" ? "" : undefined}
            onSubmit={(event) => {
              event.preventDefault();
              if (model.isBusy()) return;
              const markdown = `---\nname: ${editor.name}\ndescription: ${JSON.stringify(editor.description)}\n---\n${editor.body}\n`;
              if (editor.mode === "edit" && editor.expectedRevision !== undefined) {
                void model.updatePersonal(markdown, editor.expectedRevision, () =>
                  setEditor(undefined),
                );
              } else {
                void model.create(markdown, () => setEditor(undefined));
              }
            }}
          >
            <div className={styles.body}>
              <label className={fields.field}>
                {t("skillName")}
                <input
                  data-ui-field
                  value={editor.name}
                  required
                  pattern="[a-z0-9]+(-[a-z0-9]+)*"
                  maxLength={64}
                  disabled={model.busy || editor.mode === "edit"}
                  readOnly={editor.mode === "edit"}
                  onChange={(event) => setEditor({ ...editor, name: event.target.value })}
                />
              </label>
              <label className={fields.field}>
                {t("skillDescription")}
                <input
                  data-ui-field
                  value={editor.description}
                  required
                  maxLength={8192}
                  disabled={model.busy}
                  onChange={(event) => setEditor({ ...editor, description: event.target.value })}
                />
              </label>
              <label className={fields.field}>
                {t("skillInstructions")}
                <textarea
                  data-ui-field
                  value={editor.body}
                  rows={8}
                  required
                  maxLength={60000}
                  disabled={model.busy}
                  onChange={(event) => setEditor({ ...editor, body: event.target.value })}
                />
              </label>
            </div>
            <footer className={styles.footer}>
              {model.error ? (
                <p role="alert" className={styles.feedback}>
                  {t(model.error === "conflict" ? "skillChanged" : "skillCreateFailed")}
                </p>
              ) : null}
              <button
                type="button"
                className={actions.button}
                disabled={model.busy}
                onClick={() => guard(() => setEditor(undefined))}
              >
                {t("cancel")}
              </button>
              <button className={actions.button} data-primary="true" disabled={model.busy}>
                {t(editor.mode === "edit" ? "saveChanges" : "skillPreview")}
              </button>
            </footer>
          </form>
          {confirmation}
        </EditorDialog>
      ) : null}
      {model.notice ? (
        <StatusToast
          message={t(model.notice === "removed" ? "skillRemovedToast" : "skillSaved")}
          onDismiss={model.clearNotice}
          dataAttr="data-ui-skill-status"
        />
      ) : null}
    </section>
  );
}
