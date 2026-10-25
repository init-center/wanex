# Build toolchain

Wanex uses the workspace-pinned Vite+ catalog for JavaScript/TypeScript
transformation, application bundling, package bundling and tests. No global CLI
installation is required. pnpm owns installation and the lockfile; Cargo owns
Rust compilation; Electron tooling owns native application packaging.

## Commands

- `pnpm dev`: build the native service and start Vite renderer development with
  a temporary, Fake-provider Assistant Host. React Fast Refresh preserves state;
  CSS Modules update through HMR. Ctrl+C closes the dev server and owned backend.
- `pnpm check`: Vite+ import-policy lint plus all existing TypeScript project
  checks, including test projects and generated browser-asset freshness.
- `pnpm test`: build the native service once, run Runtime and Host in isolated
  lanes, then run other package suites through Vite+ with bounded concurrency.
- `pnpm build`: project checks, compiled SDK staging and the native service.
- `pnpm build:sdk`, `pnpm build:desktop`, `pnpm build:server`, `pnpm build:tui`:
  the respective owned production artifacts.
- `pnpm verify`: the complete source and distribution gate. Tests and installed
  acceptance execute without task caching.
- `pnpm proof:renderer-dev`: Chrome proof of real UI startup, React state
  preservation, CSS HMR and CSP, including development process cleanup.
- `pnpm proof:desktop`: packaged native Desktop acceptance with controlled local
  providers and isolated application data.

These project tasks can also run through `pnpm exec vp run <task>`.
Vite+'s `vp build` is an application build, not the whole-project/native release
command; `vp run build` invokes Wanex's build orchestration.

## Ownership

`scripts/toolchain/browser-build.mjs` configures Vite for the browser and Desktop
renderers and the isolated diagram module. CSS Modules remain the authoring
format. Same-origin, standalone production assets keep the existing Host delivery
contract. Asset checks use independently owned temporary directories. Provider
mark licenses are added after minification, and package notices come from the
actual build graph. No production dependency or remote asset is injected.
JavaScript targets ES2022; CSS separately targets Chrome 123, Firefox 120 and
Safari 17.5, preserving the existing native `light-dark()` theme contract.
Browser acceptance checks actual light/dark colors after changing the shell theme.
Browser and Node production builds explicitly disable JSX development transforms;
Node builds also bind the production environment. Invoking a build from a test
runner must not put development JSX or absolute source filenames into artifacts.

`scripts/toolchain/node-build.mjs` uses the supported `vite-plus/pack` tsdown API
for SDK JS/declarations, Electron main/preload, Server, TUI and consumer/boundary
measurements. Platform formats and dependency rules are explicit. Desktop keeps
its injected credential binding and exact workspace allowlist. TUI retains its
read-only Workspace closure. The SDK keeps exact published entries, explicit
externals and internally bundled Protocol types. Declaration generation gives
Protocol an internal TypeScript path so a workspace symlink is not accidentally
treated as an external declaration library.

`scripts/toolchain/graph.mjs` reads Rolldown's parsed module graph and retained
chunk modules. Boundary checks distinguish those two forms of evidence. Paths
are normalized against real directories; source-path debug comments are disabled
so running a build from a different package directory does not change artifacts.
Measurements record Vite+, Rolldown and tsdown versions; a tool change requires
reviewed measurements and never authorizes a broader dependency closure.

Test configurations are `vite.config.ts`, using `vite-plus` and
`vite-plus/test`. Package suites retain their existing environments, native
isolation and deadlines. The migration does not retain Vitest v4 compatibility
settings. TypeScript 6 remains the authoritative project checker and declaration
compiler used with API Extractor. Adopting the TypeScript Go checker is a separate
compiler decision; transpilation is not a substitute for checking.

The root catalog owns tool versions. Upstream packages can retain their own
internal dependencies (including esbuild/tsx inside Vite+); Wanex has no direct
esbuild, Rollup, rollup-plugin-dts or tsx build/loader pipeline. Repository scripts
run through Vite+'s `vpx`; Node consumers use emitted JavaScript.

## Development security and lifecycle

The development entry binds both servers to loopback and uses a temporary Fake
provider store. The existing Host still owns tokens and requests. Vite owns source
transforms and HMR; an explicitly owned HTTP server runs its middleware so Vite
cannot terminate the process before the Host closes. Production CSP is unchanged.
Only the development document admits per-process nonce-bearing refresh and style
code. Radix viewports use the document nonce when it exists. The diagram sandbox
keeps its separate opaque origin and network restrictions.
