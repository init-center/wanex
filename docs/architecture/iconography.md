# Product icons

Assistant UI owns the common icon entry at `src/ui/icons/index.ts`; Desktop uses
`@wanex/assistant-ui/icons`. Product components import named roles from this entry,
so the same action has the same shape in navigation, Settings and conversations.
Do not import vendor icons directly in product components.

The main family is **Hugeicons Stroke Rounded** (`@hugeicons/core-free-icons`
4.3.5), rendered by the official `@hugeicons/react` 1.1.10 adapter. Each shape has a
static subpath import; unused icons are removed by the existing Vite+ build.
There is no runtime name lookup, external font, remote icon fetch or SVG markup
injection. Both packages are MIT; their published license notices are included
by the existing browser license bundler in shared UI and Desktop assets.

The deliberate exceptions follow the approved design:

- **Assistant** is the original Wanex rounded face with two eyes and separate
  shoulders. It identifies the assistant library and assistant participants.
  Human participants keep `UserRound`; groups use `UsersRound`.
- **Model response** retains Lucide `Atom`. Only this module imports Lucide.
  The existing model-label sweep remains on text, with a stationary icon.
- **Permission modes** use one official Hugeicons `Shield01` outline with centered
  eye, pencil and exclamation symbols. These are Wanex adaptations, not unmodified
  vendor icons. The private `permission-shields.ts` module owns all three shapes;
  the bundled Hugeicons MIT notice also covers their shared imported outline.

New conversation and new group retain a plain `Plus`. Project knowledge uses the
rounded library-folder shape, while file tools use ordinary folders. Memory uses
the rounded brain; provider brand marks retain their own verified paths.

Model setup uses the text action “Connect a model”. `Atom` identifies the Models
Settings section as well as model response. Custom provider marks use the neutral
rounded links of `ProviderEndpoint`, never a disconnected plug or a borrowed
provider brand. A provider mark does not assert connection health.

Permission presets each have a distinct symbol: `ShieldEye` for View only,
`ShieldPencil` for Edit workspace (可修改工作区), and `ShieldAlert` for Full
access. The closed trigger and open menu share this mapping. The separate trailing
check identifies the selected mode. Icons stay decorative; names, capability
descriptions and full-access confirmation own the meaning and choice. The 15px
trigger and 16px menu use the same stroke and neutral color as other controls.
The eye has a single round pupil and the pencil a short cap division to remain
recognizable at those sizes. Symbols sit centrally inside the shared shield;
do not replace them with corner badges or a different outer silhouette. Extension
permission notices also use the same shared `ShieldAlert`.

Coordinated mode uses the three connected circular nodes of `Coordination`.
The coordinator remains an `Assistant`, with its role
expressed in text; crowns imply ownership or privilege and are not used.
Member management uses one always-discoverable ellipsis menu with named actions,
including Make coordinator, Mute/Reactivate and Remove. Coordinator restrictions
and the existing expected-identity mutation remain enforced. Muting is not audio
volume, so it is expressed as a text action rather than a speaker icon.
Add member uses `Plus` with its text label; normal and group message sending use
the same 18px `ArrowUp`. Assistant identity belongs to members, not the add action.

All shapes use a 24-unit grid, round stroke caps/joins and a default stroke of
1.75. Callers select sizes appropriate to their controls, usually 14–20px;
changing a symbol does not change its control's hit area.
Icons inherit current text color; themes and forced colors need no alternate
assets. The wrapper forwards SVG refs, class names, sizing and accessibility
attributes. Decorative icons are hidden from assistive technology by default;
explicit labels or `aria-labelledby` expose meaningful icons. Controls retain
their own accessible names.

`data-ui-icon` identifies the product role, and `data-ui-icon-source` records
`hugeicons`, `wanex` or `lucide`. Tests assert role and control behavior rather
than vendor-generated CSS classes. Do not add product controls for changing icon
families; the side-by-side switch belongs only to the design prototype.
