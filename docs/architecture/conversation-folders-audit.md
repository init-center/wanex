# Conversation folders: audit and replacement

This audit precedes the folder refactor in lunar-settings-implementation.md.
The product has one folder concept. A folder's identity, its group association,
and permission to execute against it are three different facts.

## Current owners

| Use | Current source | Identity and retained data | Replacement |
| --- | --- | --- | --- |
| Conversation folders | assistant/workspace-folders.ts; assistant-host/workspace/folders.ts and access-coordinator.ts | Session grants with canonical path, device, inode, effects, revision and expiry | Keep immutable grants as authorization. Share folder identity; group grants for presentation only. |
| Group knowledge project | assistant/projects.ts; assistant-host/assistants/projects.ts; UI team/project.tsx and sources.tsx | assistant.knowledge-project.* and assistant.project-link.*; path/device/inode digest, group link CAS | Group-associated conversation folder, sharing the folder catalog. Association never creates a Session grant. |
| Coding workspace | assistant-host/workspace/task-directory.ts, controller.ts and context.ts | Task-owned grants; root selection and frozen context generations | Keep task ownership and Git capability. Register/show its folder identity without exposing task grants as reusable user authorization. |
| Imported project Skills | assistant-host/skills/library.ts; assistant/skills.ts; UI settings/skills.tsx, use-skills.ts and assistant-capabilities.tsx | assistant.skills.index.projectSkills plus immutable package directories | Retire new project imports. Preserve any existing artifacts and execution generations; do not promote them to personal Skills. |
| Discovered folder Skills | assistant-host/workspace/context.ts; runtime/context/skill discovery | Authorized execution filesystem, source digest/path and frozen Skill generation | Reuse the same scanner and source identities for Settings and Coding lazy loading. |
| Folder knowledge | assistant-host/assistants/memory.ts, memory-context.ts, memory-evidence.ts and conversation-memory.ts | Project-scoped records/versions, link revision, source message, used-memory evidence | Folder scope under the same folder identity. Preserve old admitted evidence; migrate current indexes explicitly, never rewrite a frozen request. |
| Public transport | assistant Surface model/descriptor/dispatch/client/results; assistant-ui action/output contracts and Host agent policy | Validated opaque IDs, command policy and output shapes | One folder API. Remove the project API when all callers and validators move together. |
| Desktop pickers | desktop/main.ts; workspace/model.ts | Two callbacks for directory selection | One trusted directory picker with task-specific presentation. Selection alone is not authorization. |

## Identity and authorization

Use the Host's canonical real path, device and inode for directory identity.
Never identify a folder by its label or path alone: replacing the directory at
the same path must invalidate old identity. Selecting a symlink resolves to the
same actual directory; discovery still uses its authorized filesystem boundary.
The catalog identifies folders and retains display metadata; it grants no file,
shell, network, group-member or Skill execution permission.

Conversation grants retain their exact Session, principal, scope, revision,
effects and expiry. A group link is independently revisioned. Unlinking changes
future group context; it does not delete knowledge, historic usage or files.
Task-owned roots remain owned by their task and cannot appear as reusable recent
user grants. Multiple authorized conversation folders remain distinct; no guessed
single current working directory replaces them.

## Migration and removal order

1. Share directory identity inspection between the existing grant and association
   owners; verify same-path replacement and actual directory deduplication.
2. Share the existing catalog between trusted group selection and successful
   conversation grants. Retain its version-one on-disk schema and opaque IDs:
   these already encode canonical path/device/inode. No second registry or
   startup rewrite is required. Task-owned grants are not published as reusable
   user roots.
3. Preserve current links, revisions and admitted memory/Skill evidence under
   their existing durable keys. Map the one schema to folder contracts at the
   storage boundary. C/D own the remaining memory/Skill scope presentation.
4. Switch application, Surface, Host policy, Desktop and UI callers together;
   remove old project commands and the second picker contract. Update exported
   API reports and consumers after the final contract is stable.
5. Retire project Skill imports only after a read-only check of actual configured
   stores. If imports exist, report/preserve their original scope and artifacts;
   never infer that a folder link permits moving them into the personal library.
6. Move folder Skill presentation onto the shared discovery owner. Settings
   enables sources; assistant selection further restricts them. Neither setting
   supplies an execution grant. Source content/revision is frozen at admission.

## Acceptance

Test two groups linked to the same directory, several conversation roots, symlink
deduplication, unavailable/replaced directories, unlink/relink CAS, old data mapping,
restart during migration and no extra permissions. Test retained task/Turn bindings
and same-name Skills in separate roots. Check the approved group details and Skills
pages at desktop/390px, keyboard/touch, light/dark and reduced motion using the real
renderer and controlled Client. Hidden Electron is reserved for actual Host-picker
or filesystem boundaries; a browser fixture cannot prove those boundaries.

## Store audit status

The active development store was inspected through SQLite mode=ro at
`target/development/desktop/profile/profiles/development/state.db`. Its exact
`assistant.skills.index` key is absent (personal/imported-project counts zero).
This establishes no imported project Skills in that profile only. Other profiles
or remote hosts are not assumed empty; removal must retain a bounded audit for
unexpected existing imports. No user store was opened for writing or migrated.
