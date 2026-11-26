# Bundled Provider Marks

`../../ui/settings/provider-mark.tsx` embeds the OpenAI, Anthropic, and DeepSeek
marks as typed JSX. This directory contains their attribution and license, not
runtime image imports. No new dependency, remote runtime URL, injected SVG markup,
or image-loader configuration is required.

## Provenance

- Upstream: [LobeHub lobe-icons](https://github.com/lobehub/lobe-icons).
- Pinned version: v6.0.0.
- Pinned commit: `8a1b2821bb768c484fe8da20c5e1838b6bf551a9`.
- Retrieved: 2026-10-19, using HTTPS GETs of the raw files below. The GitHub commit
  API identified this commit as the v6.0.0 release dated 2026-10-15.
- License: MIT, copyright (c) 2023 LobeHub. The complete, unmodified upstream
  license is in [LICENSE](./LICENSE). Brand names and marks identify their
  respective providers; no endorsement or ownership of those trademarks is claimed.

Pinned original sources and SHA-256 hashes of their complete UTF-8 response bytes:

| File | SHA-256 |
| --- | --- |
| [openai.svg](https://raw.githubusercontent.com/lobehub/lobe-icons/8a1b2821bb768c484fe8da20c5e1838b6bf551a9/packages/static-svg/icons/openai.svg) | `a595df6b423920c67a7f8f73c063e4bfb72d415948097b6cac063a2366bb5186` |
| [anthropic.svg](https://raw.githubusercontent.com/lobehub/lobe-icons/8a1b2821bb768c484fe8da20c5e1838b6bf551a9/packages/static-svg/icons/anthropic.svg) | `e833fdfa7e7187a86a05b870925067556a506dcd4239089aed73e1e58c9366a3` |
| [deepseek.svg](https://raw.githubusercontent.com/lobehub/lobe-icons/8a1b2821bb768c484fe8da20c5e1838b6bf551a9/packages/static-svg/icons/deepseek.svg) | `8f9443e351b6dacce71871790201b799d92e8bf96a45ef79aeb5e9bf4db423e2` |
| [gemini.svg](https://raw.githubusercontent.com/lobehub/lobe-icons/8a1b2821bb768c484fe8da20c5e1838b6bf551a9/packages/static-svg/icons/gemini.svg) | `87d5b3c4be75a66f54c1936482a263df68185545b741129badd1b7c2449c18d3` |
| [siliconcloud.svg](https://raw.githubusercontent.com/lobehub/lobe-icons/8a1b2821bb768c484fe8da20c5e1838b6bf551a9/packages/static-svg/icons/siliconcloud.svg) | `50025587d401e07f7d82a2977146176bd8c9d9f52c54c452f31bb49c16d0cf3c` |
| [groq.svg](https://raw.githubusercontent.com/lobehub/lobe-icons/8a1b2821bb768c484fe8da20c5e1838b6bf551a9/packages/static-svg/icons/groq.svg) | `078d5cf6e7a54905040c15ddacf5ea33c13042fe7739e820cedc2096e4406651` |
| [LICENSE](https://raw.githubusercontent.com/lobehub/lobe-icons/8a1b2821bb768c484fe8da20c5e1838b6bf551a9/LICENSE) | `add9d7531d1b21646317a8958e38fc727506fa39d24bdecb44154d943c82753a` |

For example, retrieve and verify without adding files to the repository:

```sh
curl -fsSL https://raw.githubusercontent.com/lobehub/lobe-icons/8a1b2821bb768c484fe8da20c5e1838b6bf551a9/packages/static-svg/icons/openai.svg | shasum -a 256
```

## Adaptation And Integration

Each inspected source has exactly one path. Its `d` attribute is copied verbatim;
the `0 0 24 24` viewBox, `currentColor` fill, and even-odd fill rule are retained.
No geometry was redrawn, simplified, or inferred. The source `title`, `xmlns`, and
inline flex/line-height styles are omitted. The decorative JSX SVG instead has
`aria-hidden="true"` and `focusable="false"`; the surrounding UI owns its label.
Numeric width and height come from `size` (default 20), and `className` is forwarded.

The production browser builder embeds this complete LICENSE as an explicit banner
inside `CLIENT_SCRIPT`, not just a source comment that minification can remove.
Host and Desktop distribute this same script string. A generated-asset regression
test verifies the full notice survives; source-only attribution is insufficient.

`data-ui-provider-mark` is `openai`, `anthropic`, `deepseek`, or `custom`. All marks
inherit text color so external CSS can supply accessible light/dark/forced-color
styling, including DeepSeek blue when appropriate. No inline color overrides
prevent theme adjustments. Layout CSS should prevent shrinking if used in flex
rows. The shared product icon entry supplies `ProviderEndpoint` (Hugeicons rounded
`Link04`) for `openai-compatible`, missing, and unrecognized preset IDs; they never borrow an
OpenAI brand mark just because their protocol is compatible.
This neutral endpoint mark does not indicate connection health.

This is a presentation-only module in the existing Assistant UI owner. It adds
no package, public export, state, resource lifecycle, or provider authority.
Integration, styles, and production-boundary tests remain with the parent task.

## Verification

On 2026-10-19, a focused in-memory check transformed this TSX with the installed
esbuild and rendered it with React DOM server. Happy DOM parsed both the rendered
SVG and newly fetched pinned sources. All three source hashes and exact rendered
path strings matched, as did the viewBox, fill rule, color, default dimensions,
and accessibility attributes. Missing, custom, unknown, and `toString` IDs used
Lucide Unplug; custom size/className forwarding and rounded strokes passed.
The bundled LICENSE SHA-256 matched the upstream hash above. No full build,
generated-artifact update, or desktop run was performed for this scoped module.
