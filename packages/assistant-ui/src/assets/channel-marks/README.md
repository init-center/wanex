# Bundled Channel Marks

`../../ui/settings/channel-mark.tsx` embeds authentic monochrome bare silhouettes
for all 6 supported messaging channels as typed JSX with uniform `currentColor`
ink weight and optically normalized `viewBox` framing (no outer circles baked into
any mark). No runtime image fetch, external dependency, or raw SVG injection is
required.

## Provenance

| Platform | Upstream Source | License | Notes |
| --- | --- | --- | --- |
| `wechat` | Simple Icons v16.38.1 (`801eaab5b70f4933137069397ebbd2ce5f9ad56e`) `icons/wechat.svg` | CC0-1.0 | Bare dual speech-bubble mark, `viewBox="-0.5 -0.5 25 25"` |
| `wecom` | Tencent TDesign Icons (`tdesign:logo-wecom`) | MIT | Bare speech-bubble + 5-node mark (replaces circular `logo-wecom-filled`), `viewBox="-0.3 -0.3 24.6 24.6"` |
| `feishu` | Modern Feishu / Lark 3-ribbon origami bird geometry | Brand mark (identification only) | 100% solid `currentColor` with crisp per-instance negative-space seam mask (`useId()`), `viewBox="2 2 44 44"` |
| `dingtalk` | Alibaba Ant Design Icons (`ant-design:dingtalk`) | MIT | Bare wing silhouette optically scaled (`viewBox="80 60 880 880"`) |
| `qq` | Simple Icons v16.38.1 (`simple-icons:qq`) | CC0-1.0 | Bare penguin silhouette optically balanced (`viewBox="-2.5 -2.5 29 29"`) |
| `telegram` | Simple Icons v16.38.1 (`801eaab5b70f4933137069397ebbd2ce5f9ad56e`) `icons/telegram.svg` (inner paper-plane path only) | CC0-1.0 | Bare paper-plane silhouette (outer circle removed), `viewBox="2.6 4.8 16.6 16.6"` |
