# Relatório de Resolução de Dívida Técnica: momai-whatsapp

Data: 2026-12-16
Repositório: `C:\Users\wesle\dev\00 - Momai Extensions\momai-whatsapp`
Base inicial: `main` em `b2c8ff28` (merge do PR #2), com alterações locais não commitadas preservadas.
Estado final: `main` local 47 commits à frente de `origin/main`, sem push. Worktrees e branches das threads permanecem disponíveis.
Arquivos de referência (untracked): `TECHNICAL_DEBT_AUDIT.md` (auditoria completa, 133 achados catalogados com referências cruzadas) e este relatório.

## O que foi feito

### 1. Auditoria com subagentes

- Seis subagentes em paralelo (Muse Ember 1.1 max) cobriram runtime/Baileys, segurança/credenciais/privacidade, manifesto/contrato/docs, UI do chat, página/share/widgets/utils e testes/build/CI/dependências.
- Consolidação e deduplicação manual geraram `TECHNICAL_DEBT_AUDIT.md` com 133 entradas: 3 P0 (2 únicos), 32 P1, 69 P2, 29 P3, plano de threads, decisões pendentes e notas sobre a árvore local suja.

### 2. Threads criadas e executadas

Projeto T3 registrado: `momai-whatsapp` (`mcp:53f4764a-73bc-49be-8e69-94a0343fb720`). Treze threads em worktrees isolados, todas concluídas:

| Thread | Modelo principal | Escopo |
|---|---|---|
| T01 credenciais e vault | DeepSeek V4.1 Flash 1214 high | RT-02/03/04/11/14/22, SEC-18/20 |
| T02 envio, mídia e patch Baileys | DeepSeek V4.1 Flash 1214 high | RT-05..10/13/17..20/25, SEC-19 |
| T03 privacidade, conta e storage | DeepSeek V4.1 Flash 1214 high | SEC-01/03/06/07/09/12/13/15/22, RT-12/15/16/21/23/24, MF-13/14/15 |
| T04 manifesto e contrato | DeepSeek V4.1 Flash 1214 high | MF-01/02/03/05..11/16/22 |
| T05 UI chat confiabilidade/IA | DeepSeek V4.1 Flash 1214 high | UI-01..05/09/10..13/15/25, PG-15 |
| T06 UI chat performance/mídia | DeepSeek V4.1 Flash 1214 high | UI-06/08/23 |
| T07 página, storage e confiabilidade | DeepSeek V4.1 Flash 1214 high | PG-02/03/04/10/11/12/14, UI-20 |
| T08 i18n, locales e docs | Muse Ember 1.1 max | MF-04/17..21, PG-17/18, UI-14/19, PG-24 |
| T09 testes, tipagem e harness | DeepSeek V4.1 Flash 1214 high | TS-04/06/07/10/15, PG-21, UI-24, MF-23 |
| T10 release, build e CI | Muse Ember 1.1 max | RT-01, TS-01/03/05/08/09/11/12/14/18/20 |
| T11 segurança renderer/API | DeepSeek V4.1 Flash 1214 high | PG-01/05..09, MF-12, UI-21, SEC-25 |
| T12 a11y, tema e overlays | Muse Ember 1.1 max | PG-19/20/22/23/25, UI-07/16/17/18/22 |
| T13 deps, pnpm e higiene | Muse Ember 1.1 max | TS-02/13/19/21/22, SEC-23 |

Subagentes das threads mantiveram o padrão Muse Ember 1.1.

### 3. Integração e reconciliação

- Merge sequencial das 13 branches em `main`, com resolução manual de conflitos em runtime, `background-worker.ts`, `worker-utils.ts`, `manifest.json`, `panel.tsx`, `page.tsx`, `share.tsx`, `widgets`, locales, `package.json`/lockfile e testes.
- Commit de integração `30edf188` (`fix: integrate technical debt threads and reconcile contracts`) reconciliou contratos, testes e tipagem entre as frentes:
  - `manifest.json` sincronizado com 44 tools e 15 eventos, todos localizados nas 6 línguas, sem o campo fantasma `imageDataUri`.
  - `panel.tsx` unificou a identidade de mensagens por stanzaId (T05), a extração `MessageBubble`/`MessageMedia` (T06), a persistência via SDK (T07), i18n (T08), cliente API canonical (T11) e acessibilidade/tema (T12).
  - `session-files-auth.ts` incluído no packager; lockfile regenerado com o hash do patch do Baileys e `pnpm install --frozen-lockfile` verde.
  - Testes de contrato e integração do worker adaptados ao novo auth state via `sessionFiles`, ao `show_connection_qr` sem QR no transcript e aos novos helpers de teste.
  - `src/components/ContextMenu.tsx` ganhou fallback local mínimo quando o host não expõe `sdk.ContextMenu`.
  - `MessageBubble` passou a expor `data-msg-id` e `MessageMedia` recebeu botões focáveis, rótulos e reset do player de áudio.

### 4. Preservação do trabalho local não commitado

- As alterações locais da feature de assistente de IA foram preservadas como trabalho não commitado: `src/components/MessageAiPanel.tsx`, `src/hooks/useMessageAi.ts`, `src/services/messageAi.ts`, `src/services/sdkSurfaces.ts`, `src/utils/textDiff.ts`, seus testes, `README*.md` (linha sobre o botão de IA), `locales/*.json` (chaves `panel.ai_*`), `src/panel.tsx`, `src/hooks/useReplySuggestions.ts`, `src/services/replySuggestions.ts` e `tests/reply-suggestions.test.ts`.
- O teste local de `useReplySuggestions` (placeholder/fallback) colidia de nome com o teste rastreado criado pela T05; seus dois casos foram preservados em `tests/use-reply-suggestions-placeholder.test.tsx` (untracked) e passam junto com o teste rastreado.
- O diff local de `manifest.json` foi reconciliado e absorvido pelo manifesto integrado (as tools e permissões locais estão presentes, com as decisões de contrato das threads aplicadas); não há mais diff local nesse arquivo.
- O stash de segurança `local-wip-before-td-merge-20261216` permanece na lista de stashes como cópia extra de recuperação.

## Dívidas corrigidas por área

### Segurança e credenciais
- P0 de empacotamento: `presence-privacy.ts` incluído no ZIP de release e no packager local, com validação do grafo de `require` e smoke de staging.
- Credenciais: vault/round-trip verificado antes de apagar plain, retorno tri-state com backoff do latch de safeStorage, aborto de `connect()` em falha de decrypt, adapter de auth state sobre `momai.sessionFiles` com criptografia no write, migração única do diretório legado, remoção de plain após verificação, endurecimento de nomes/tamanho/checksum do vault e permissões 0600 desde a criação.
- Envio e mídia: resolução exata de destinatário/grupo (sem substring), allowlist de JID, sem retry em timeout incerto, rate limit em todos os envios, patch Baileys com batches paralelos limitados e falha explícita quando ninguém pode descriptografar, validação de mídia antes do download (com limite/stream e extensão por assinatura), allowlist de extensões em `open_document`, proteção SSRF reforçada (IPv6 mapeado, redirects, DNS, porta, credenciais), URLs estáticas sem token, logs redigidos, QR bearer fora de resultados de tool e presença fail-closed com exceções `@lid` corrigidas.
- Renderer: cliente API central com base/token validados (fail-closed), fim do import relativo de `ContextMenu`, compartilhamento genérico entre extensões com TTL/limite/origem validada, allowlist de URLs de mídia, e envio de todos os arquivos do share pelo contrato real.
- Privacidade: view-once/ephemeral não persistem como mídia comum, LID não é vinculado por pushName, isolamento fail-closed por telefone, storage com TTL/filtragem e tombstones com expurgo.

### Contrato, manifesto e documentação
- `restart_auth` com handler real e default do switch retornando erro explícito; tools/aliases e `uiOnly` alinhados; eventos internos declarados (`message_reaction`, `conversation_read`, `badge_update`); campos de `whatsapp_message` e `presence_update` completos; `imageDataUri` removido de manifesto, locales e automações; `media_path_policy` marcado `uiOnly`.
- Permissões do manifesto atualizadas (`filesystem:write`, `process`, e `ask`/`policyTool` em tools destrutivas), docs/SKILL/AUTOMATION alinhados, privacidade dos READMEs corrigida para o modelo opt-out real, 6 locales completos para tools/eventos/widgets e paridade de chaves.
- UI: persistência migrada para o contrato de storage do SDK com migração das chaves legadas, limpeza única em desconexão (avatares, pins, estrelas, não lidas, tombstones, share), identidade canônica de mensagens (stanzaId/chave composta), restauração de draft/anexos/citação em falha, reset de composer na troca de conversa, rollback de exclusão sem perder mensagens novas, filtro de eventos por conversa, cancelamento de envios e de sugestões de IA, cache LRU de sugestões e prompt delimitado contra injeção.
- Acessibilidade/tema: diálogo de exclusão portalizado com `alertdialog`, foco inicial/trap/Escape e restauração; previews com foco e zoom por teclado; mídias como botões; rótulos/estado expandido em pickers; cores mapeadas para tokens semânticos; locale via SDK com fallback.

### Testes, build, CI e dependências
- `pnpm typecheck`, `pnpm test` voltaram a funcionar com pnpm 12 (`pnpm-workspace.yaml` como fonte de overrides/patch, `packageManager` pinado, `autoInstallPeers` explícito, react/react-dom/@types em devDependencies); Baileys e libsignal fixados com integridade no lockfile.
- Packager único em staging isolado, sem prune na árvore dev, com `presence-privacy.ts`, `session-files-auth.ts` e `LICENSE`; build limpa `dist/`, falha em entrada de manifesto sem fonte e remove sourcemaps do artefato de release; CI em push/PR, validação de tag bloqueante no release, actions pinadas e timeouts/permissões.
- Tipagem: `tsconfig.runtime.json` estrito com `@types/node`, `tsconfig.tests.json`, shim local reduzido e tipos do SDK declarados; testes de contrato comportamentais, harness compartilhado e teste de integração do worker com Baileys/storage IPC mockados.

## Validação final observada (árvore principal com trabalho local preservado)

- `pnpm install --frozen-lockfile`: passou.
- `pnpm typecheck` (3 configs: app, runtime estrito, testes): passou.
- `vitest run`: 77 arquivos, 711 testes, todos passando.
- `node build.mjs`: passou (page 524 KB, panel 735 KB, share 190 KB, widgets ~284-290 KB; avisos apenas do shim do SDK do monorepo).
- `node scripts/package-extension.mjs --validate-only`: fonte válida (lista de pacote, requires internos, entradas de UI e licença coerentes).

## Pendências e decisões explícitas

- Refatorações estruturais amplas de monólitos (`PG-13`, `TS-17`, decomposição completa de `page.tsx` e extração total de `background-worker.ts`) ficam para rodada dedicada; `MessageBubble`/`MessageMedia` já foram extraídos e o painel foi reduzido.
- `SEC-01`/`MF-13`: credenciais usam `sessionFiles` criptografado; mídias ainda usam `storageDir` direto, com confinamento e tetos, porque o SDK público não oferece upload/escrita de mídia; migrar mídias exigirá superfície do host.
- Contratos que dependem do host: `policyTool`/`permission: ask`, `momai.sessionFiles`, `sdk.ui.overlayRoot()` e `getApiBaseUrl`/`getSessionToken` falham fechado quando ausentes; hosts antigos precisam expor essas superfícies.
- `MD`/automação: o catálogo de automações do host precisa consumir `eventTypes.fields` para expor os novos campos; `AUTOMATION.md` já documenta o contrato atual.
- Workflows de release/CI dependem dos secrets e do checkout pinado configurados pela T10; não foi feito push nem abertura de PR.
- O stash de recuperação e os worktrees das threads permanecem no disco.
