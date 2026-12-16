# MomAI WhatsApp

Connect WhatsApp to MomAI to follow conversations and reply without picking up your phone. All contacts and groups are monitored by default — ignore the ones you don't want followed.

## What you can do

- Monitor all contacts and groups by default, and ignore specific ones you don't want followed.
- Send messages and replies by voice or text.
- Use the sparkles button to fix or rewrite your message with AI and preview the changes before applying.
- Send photos and screenshots from your computer. The first time you use a folder, MomAI asks for confirmation.
- Give contacts nicknames such as Mom, Love, or Boss.
- Ask for a summary of long audio messages and texts.
- Connect with a QR code in the panel or in chat.

## Examples

- "Send a WhatsApp message to Mom saying I finished work."
- "Any new WhatsApp messages?"
- "Reply that I confirm lunch."
- "Send John the photo I indicated."
- "Ignore John's messages."

## How to connect

1. Open MomAI and click the WhatsApp icon.
2. On your phone, open WhatsApp and go to Linked devices > Link a device.
3. Point the camera at the QR code on your computer screen.
4. All contacts and groups are monitored by default; ignore any you don't want followed in the panel.

## Privacy

The connection goes from your computer straight to WhatsApp, with no server in between. Conversations and the contact list stay on your computer. By default, MomAI monitors all your contacts and groups; ignore specific contacts in the WhatsApp panel to exclude them.

## Permissions

- **Network:** to connect to WhatsApp.
- **Files (read/write):** to save received media and send images and screenshots you choose.
- **Process:** to open received documents in your default app.

## Development

Prerequisites are pinned in the repo so every machine resolves the same toolchain:

- Node.js 22 or newer (see `.nvmrc` and the `engines` field in `package.json`).
- pnpm, pinned via the `packageManager` field in `package.json` (run `corepack enable`, or install pnpm 12.29.0 directly).

```bash
pnpm install --frozen-lockfile
pnpm typecheck
pnpm test
pnpm build
```

Notes:

- pnpm settings (`overrides`, `patchedDependencies`, `autoInstallPeers`) live in `pnpm-workspace.yaml`; pnpm no longer reads a `pnpm` field in `package.json`.
- There is no lint or formatter configured yet; `pnpm typecheck` and `pnpm test` are the gates before opening a PR.
