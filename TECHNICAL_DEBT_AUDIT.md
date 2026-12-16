# Auditoria de Dívida Técnica: momai-whatsapp

Data: 2026-12-16
Repositório: `C:\Users\wesle\dev\00 - Momai Extensions\momai-whatsapp`
Base analisada: `main` em `b2c8ff28` (merge do PR #2) com alterações locais não commitadas no working tree.
Método: auditoria somente leitura em seis frentes paralelas com subagentes Muse Ember 1.1 max (runtime/Baileys, segurança/credenciais/privacidade, manifesto/contrato/docs, UI do chat, página/share/widgets, testes/build/CI/deps), consolidação e deduplicação pelo agente principal.

## Resumo executivo

- 133 achados catalogados após consolidar seis relatórios: 3 P0 (2 únicos), 32 P1, 69 P2, 29 P3.
- P0 confirmados: ZIP de release e packager local omitem `presence-privacy.ts` exigido no topo do worker (`RT-01`/`TS-01`), quebrando a extensão instalada; e `pnpm typecheck`/`pnpm test` falham com `ERR_PNPM_VERIFY_DEPS_BEFORE_RUN` no pnpm atual por causa de `pnpm.overrides`/`patchedDependencies` em `package.json` versus `pnpm-workspace.yaml` (`TS-02`).
- Baseline: `tsc --noEmit` passou nos dois tsconfigs usando binário local; `vitest run` passou com 51 arquivos e 483 testes (0 falhas); `pnpm typecheck`/`pnpm test` falham antes de rodar (TS-02). O working tree está sujo com a feature local de assistente de IA (`MessageAiPanel`, `messageAi`, `useMessageAi`, `sdkSurfaces`, `textDiff`, mudanças em `panel.tsx`, `manifest.json`, locales, READMEs e sugestões de resposta).
- O repositório é extensão separada do monorepo `momai`, com remoto `WesleyQDev/momai-whatsapp`. As threads trabalham em worktrees próprios do projeto T3 `momai-whatsapp` criados a partir de `main` (`b2c8ff28`), sem as alterações locais não commitadas. Essas alterações são preservadas fora dos commits e restauradas no merge final.
- Decisões de produto/host e refatorações estruturais amplas ficam registradas como pendências explícitas, não como correções automáticas.

## Como este arquivo foi usado

Plano de 13 threads no T3 Code, cada uma em worktree isolado e branch próprio, com escopo sem sobreposição intencional de achados:

- Tarefas complexas (decisão, refatoração, segurança, concorrência): agente principal `DeepSeek V4.1 Flash 1214` (`opencode-go/deepseek-v4.1-flash`) variante `high` (T01, T02, T03, T04, T05, T06, T07, T09, T11).
- Tarefas mecânicas/simples (docs, i18n, build/CI, tema/acessibilidade pontual, deps/higiene): agente principal `Muse Ember 1.1` (`opencode-go/muse-ember-1.1`) variante `max` (T08, T10, T12, T13).
- Subagentes das threads mantidos no padrão `Muse Ember 1.1`.
- Worktrees baseados em `b2c8ff28` (HEAD), portanto achados que citam linhas da árvore local com alterações não commitadas devem ser localizados pelo conteúdo no código da base; arquivos novos não commitados não existem no worktree e ficam como pendência local.

### Mapa de threads

| Thread | Modelo principal | Escopo principal | Achados |
|---|---|---|---|
| T01 credentials-vault-lifecycle | DeepSeek high | Credenciais, vault, shutdown, lock e ciclo de auth | RT-02, RT-03, RT-04, RT-11, RT-14, RT-22, SEC-18, SEC-20 |
| T02 runtime-messaging-reliability | DeepSeek high | Envio, retry, mídia recebida, patch Baileys, rate limit, TTS, URLs remotas | RT-05, RT-06, RT-07, RT-08, RT-09, RT-10, RT-13, RT-17, RT-18, RT-19, RT-20, RT-25, SEC-19 |
| T03 privacy-storage-account | DeepSeek high | Privacidade de presença, conta, storage SDK, paginação, view-once, logs, storage paths | SEC-01, SEC-03, SEC-06, SEC-07, SEC-09, SEC-12, SEC-13, SEC-15, SEC-22, RT-12, RT-15, RT-16, RT-21, RT-23, RT-24, MF-13, MF-14, MF-15 |
| T04 manifest-tool-contract | DeepSeek high | Manifesto, tools/handlers, permissões declaradas, eventos, docs de contrato | MF-01, MF-02, MF-03 (manifesto), MF-05, MF-06, MF-07, MF-08, MF-09, MF-10, MF-11, MF-16, MF-22 |
| T05 ui-chat-reliability-ai | DeepSeek high | Identidade de mensagem, envio/rollback, troca de conversa, corridas de hooks, IA/prompt, clipboard, cache de sugestões | UI-01, UI-02, UI-03, UI-04, UI-05, UI-09 (parte rastreada), UI-10, UI-11, UI-12, UI-13, UI-15, UI-25, PG-15 |
| T06 ui-chat-performance | DeepSeek high | Renderização/memoização do chat, URLs de mídia do painel, deduplicação de bolhas | UI-06, UI-08, UI-23 |
| T07 page-storage-reliability | DeepSeek high | Persistência UI via SDK, corrida de QR, limpeza de desconexão, efeitos/timers, widgets, modal morto | PG-02, PG-03, PG-04, PG-10, PG-11, PG-12, PG-14, UI-20 |
| T08 i18n-docs | Ember max | Traduções, locales, READMEs, SKILL, AUTOMATION, copy de privacidade, textos literais | MF-04, MF-17, MF-18, MF-19, MF-20, MF-21, PG-17, PG-18, UI-14, UI-19, PG-24 |
| T09 tests-typing-harness | DeepSeek high | Cobertura do worker, typecheck de testes, runtime strict, shim/SDK tipado, harness de testes | TS-04, TS-06, TS-07, TS-10, TS-15, PG-21, UI-24, MF-23 |
| T10 release-build-ci | Ember max | Pacote/release, packagers, build determinístico, CI, licença, hardening de workflow | RT-01, TS-01, TS-03, TS-05, TS-08, TS-09, TS-11, TS-12, TS-14, TS-18, TS-20 |
| T11 renderer-security-api | DeepSeek high | Import cruzado, share entre extensões, API/token/base URL, mídia remota do renderer, id legado de rotas, share multiarquivo | PG-01, PG-05, PG-06, PG-07, PG-08, PG-09, MF-12, UI-21, SEC-25 |
| T12 a11y-theme-misc | Ember max | Overlays/foco/teclado, pickers, tema, linkify, i18n de widget | PG-19, PG-20, PG-22, PG-23, PG-25, UI-07, UI-16, UI-17, UI-18, UI-22 |
| T13 deps-repo-hygiene | Ember max | pnpm config/lock, dependências, .gitignore, engines/Node, higiene de repo | TS-02, TS-13, TS-19, TS-21, TS-22, SEC-23 |
| Pendente estrutural | N/A | Refatorações amplas e trabalho local não commitado | PG-13, TS-16, TS-17, SEC-01 (parte auth-state completa), UI-23 (parte estrutural) |

---

## 1. Runtime e backend (RT)

### RT-01: ZIP de release e packager local omitem `presence-privacy.ts`
- Severidade: P0. Categoria: reliability. Também em TS-01.
- Evidência: `background-worker.ts:157-168` exige `./presence-privacy.ts` no topo; `.github/workflows/release.yml:103-117` e `scripts/package-extension.mjs:27-41` não incluem o arquivo.
- Impacto: extensão instalada do release falha ao iniciar o worker (`MODULE_NOT_FOUND`), quebrando conexão, envio e tools.
- Correção: incluir o arquivo nas duas listas e derivar a lista de runtime de uma fonte única (requires relativos/manifesto); adicionar smoke test do ZIP.
- Complexidade: simples. Arquivos: `.github/workflows/release.yml`, `scripts/package-extension.mjs`, `background-worker.ts`.

### RT-02: `safeStorageAvailable` desarma backup criptografado e vault no caso normal
- Severidade: P1. Categoria: security.
- Evidência: `background-worker.ts:190-203` trata `false` de `_decryptCredsForBaileys` como indisponibilidade quando `creds.json.enc` existe; `baileys-cred-migration.ts:96-113` retorna `false` sem erro quando `creds.json` já existe (caso normal). `reEncryptCredsAfterBaileys` (`background-worker.ts:205-212`) e `vaultAuthDir` (`:216-224`) viram no-op.
- Impacto: com sessão pareada, recriptografia periódica e vault de shutdown nunca executam; segredos Signal ficam em plain.
- Correção: retorno tri-state (sucesso/nada-a-fazer/falha real) e só desarmar latch em falha real; não desarmar quando não há plain.
- Complexidade: simples. Arquivos: `background-worker.ts`, `baileys-cred-migration.ts`.

### RT-03: Deleção do plain no shutdown nunca acontece sem `NODE_ENV=production` explícito
- Severidade: P1. Categoria: security.
- Evidência: `background-worker.ts:5470-5471` define `isDev = MOMAI_IS_DEV === '1' || NODE_ENV !== 'production'` e `deletePlain: !isDev`.
- Impacto: em produção sem `NODE_ENV`, `creds.json`/`session-*.json` permanecem em texto puro após shutdown.
- Correção: considerar dev somente quando `MOMAI_IS_DEV === '1'`.
- Complexidade: simples. Arquivos: `background-worker.ts`.

### RT-04: Falha ao descriptografar creds prossegue e cria creds novas sobrescrevendo backup bom
- Severidade: P1. Categoria: data-integrity.
- Evidência: `background-worker.ts:3024-3047` promete abortar no comentário mas loga WARN e chama `useMultiFileAuthState(authDir)`, criando `creds.json` fresco; `restoreAuthVault` nunca sobrescreve existentes (`baileys-cred-migration.ts:203-205`).
- Impacto: falha transitória de safeStorage destrói a sessão válida e força novo pareamento QR.
- Correção: se `.enc`/vault existe, plain não existe e decrypt falhou, abortar `connect()` sem criar plain e emitir evento de erro/logout para o host.
- Complexidade: simples. Arquivos: `background-worker.ts`, `baileys-cred-migration.ts`.

### RT-05: Resolução de destinatário por substring pode enviar para pessoa errada
- Severidade: P1. Categoria: security. Também em SEC-21.
- Evidência: `worker-utils.ts:845-855` retorna primeiro contato cujo nome contém o termo; `background-worker.ts:4962-4969` usa `includes` bidirecional para grupos, usado no envio em `:5075-5081`.
- Impacto: envio para destinatário errado com nomes parecidos/comuns.
- Correção: no caminho de envio, exigir match exato normalizado e falhar com lista de candidatos em ambiguidade; allowlist de domínios de JID de destino.
- Complexidade: simples. Arquivos: `worker-utils.ts`, `background-worker.ts`.

### RT-06: Timeout no envio Baileys vira retry e duplica mensagens entregues
- Severidade: P1. Categoria: reliability.
- Evidência: `withTimeout` (`worker-utils.ts:23-36`) não aborta; loop `background-worker.ts:5276-5321` repete `sock.sendMessage` em qualquer erro até 3x/4x, inclusive timeout e erros permanentes.
- Impacto: mensagem entregue mas sem ack em 15s é reenviada com novo stanza id, duplicando envio.
- Correção: não repetir em timeout/resultado incerto; repetir só erros anteriores ao envio; não tentar erros permanentes.
- Complexidade: complexa. Arquivos: `background-worker.ts`, `worker-utils.ts`.

### RT-07: Patch do Baileys envia sem distribuir chave de grupo e worker reporta sucesso
- Severidade: P1. Categoria: data-integrity.
- Evidência: `patches/@whiskeysockets__baileys.patch:56-75` loga `group send will not deliver` e continua; `background-worker.ts:5288-5295,5434` aceita retorno com `key` e retorna `{ ok: true }`.
- Impacto: falso sucesso em envio de grupo que ninguém consegue descriptografar.
- Correção: no patch, lançar erro quando nenhum destinatário foi criptografado; propagar falha parcial relevante.
- Complexidade: simples. Arquivos: `patches/@whiskeysockets__baileys.patch`, `background-worker.ts`.

### RT-08: `open_document` abre qualquer extensão, incluindo executáveis
- Severidade: P1. Categoria: security. Também em SEC-02.
- Evidência: `saveIncomingDocument` preserva extensão do remetente (`background-worker.ts:4754-4756,4795`); `resolveDocumentPath` (`worker-utils.ts:937-948`) aceita qualquer nome; `openDocumentWithDefaultApp` (`background-worker.ts:4892-4920`) usa `cmd /c start` sem allowlist.
- Impacto: anexo malicioso (`.exe`, `.bat`, `.lnk`, `.hta`, `.scr`) pode ser aberto/executado; ferramenta exposta com `permission: allow`.
- Correção: allowlist de extensões seguras ao salvar e ao abrir; negar executáveis/scripts/links independentemente do mimetype; confirmação explícita do usuário.
- Complexidade: simples. Arquivos: `background-worker.ts`, `worker-utils.ts`, `manifest.json`, `src/panel.tsx`.

### RT-09: Download de mídia recebida é ilimitado até o buffer inteiro chegar em memória
- Severidade: P1. Categoria: security. Também em SEC-10.
- Evidência: salvadores em `background-worker.ts:4541-4568,4614-4636,4689-4713,4772-4795,4847-4877` chamam `downloadMediaMessage(..., 'buffer')` e só checam `buffer.length` depois; Baileys usa `maxBodyLength: Infinity`.
- Impacto: remetente força download/RAM arbitrários antes do limite; timeout não cancela o download.
- Correção: pré-checar `fileLength` do proto e baixar em stream com teto e abort; derivar extensão por magic bytes.
- Complexidade: complexa. Arquivos: `background-worker.ts`, `worker-utils.ts`.

### RT-10: Leitura de imagem fora do storage é liberada pela presença de `threadId`
- Severidade: P1. Categoria: security. Também em SEC-14.
- Evidência: `background-worker.ts:5611-5616` define `allowExternalImagePaths = Boolean(msg.threadId || msg.payload?.threadId)`; `worker-utils.ts:302-335` lê qualquer `.jpg/.jpeg/.png/.webp` até 10MB.
- Impacto: `threadId` não é consentimento por arquivo; automações/turnos com prompt injection podem exfiltrar imagens locais para contato.
- Correção: exigir lista explícita de caminhos/pastas aprovados pelo host para aquela chamada; nunca derivar de `threadId`.
- Complexidade: complexa. Arquivos: `background-worker.ts`, `worker-utils.ts`.

### RT-11: Lock de instância único tem corrida check-then-write e atropela processo vivo
- Severidade: P2. Categoria: reliability.
- Evidência: `acquireLock` (`background-worker.ts:545-605`) lê, decide e escreve com `writeFileSync` comum; após ~5s sobrescreve o lock mesmo com PID vivo (`:587-591`).
- Impacto: duas instâncias Baileys sobre o mesmo `baileys-auth` corrompem sessão.
- Correção: criar lock com `openSync(..., 'wx')` e só reaproveitar lock de PID comprovadamente morto.
- Complexidade: simples. Arquivos: `background-worker.ts`.

### RT-12: Caminhos de collections assumem limite que o host não entrega (500 linhas)
- Severidade: P2. Categoria: data-integrity.
- Evidência: `list(limit: 500)` sem filtro e filtro por `_phone` em memória (`worker-utils.ts:1145-1153`); `loadContacts`/`deleteHistoryMessages`/`syncContacts` pedem 5000 (`:1331-1352,1236-1238,1549-1559`); host clampa `list` em 500.
- Impacto: histórico/contatos além da janela somem; deleções antigas não aplicam; contatos removidos ressuscitam.
- Correção: paginar com `limit`/`offset` e passar `where: { _phone }` ao `list`.
- Complexidade: simples. Arquivos: `worker-utils.ts`, `background-worker.ts`.

### RT-13: Patch serializa criptografia de grupo (perdedor em `Promise.all` vira loop sequencial)
- Severidade: P2. Categoria: performance.
- Evidência: `patches/@whiskeysockets__baileys.patch:36-71` troca `Promise.all` por `for` sequencial com `await` por destinatário e retry sequencial de `assertSessions` em todo envio de grupo.
- Impacto: grupos grandes estouram timeout de 15s, alimentando retries/duplicação.
- Correção: manter batch paralelo com `Promise.allSettled` e tratar por destinatário só falhas; limitar concorrência.
- Complexidade: complexa. Arquivos: `patches/@whiskeysockets__baileys.patch`, `background-worker.ts`.

### RT-14: `request_qr` forçado apaga a sessão antes de fechar o socket e briga com `connect()` em voo
- Severidade: P2. Categoria: reliability.
- Evidência: `background-worker.ts:6328-6356` executa `rmSync(authDir)` antes de `sock.end()`, zera `isConnecting` e chama `connect()`; `connect()` anterior pode criar segundo socket.
- Impacto: dois sockets sobre o mesmo `baileys-auth`, corrupção de sessão.
- Correção: serializar ciclo de vida com promise/token de geração; fechar e aguardar socket antigo antes do wipe.
- Complexidade: complexa. Arquivos: `background-worker.ts`.

### RT-15: Mídia é baixada antes dos gates de descarte e bloqueia emissão ao vivo em sequência
- Severidade: P2. Categoria: performance. Também em SEC-05.
- Evidência: download em `background-worker.ts:3950-3976` antecede supressão status/canal (`:3991-3995`), conversa apagada (`:4031-4044`) e backlog/desabilitado (`:4305-4322`); loop aguarda `groupMetadata`/`profilePictureUrl` em sequência.
- Impacto: downloads descartados, disco/banda/CPU, atraso em lote e exceção derruba o restante.
- Correção: aplicar filtros antes de baixar; baixar sob demanda ou com concorrência limitada; try/catch por mensagem.
- Complexidade: complexa. Arquivos: `background-worker.ts`.

### RT-16: Vínculo de identidade LID↔telefone criado a partir de `pushName` não autenticado
- Severidade: P2. Categoria: security. Também em SEC-08.
- Evidência: `background-worker.ts:4010-4023` associa LID ao contato com `notify`/`name` igual ao `pushName` e persiste; heurísticas semelhantes em `:3513-3528,3642-3656`.
- Impacto: remetente forja nome de contato e herda identidade/histórico/roteamento.
- Correção: usar apenas mapeamento LID fornecido pelo servidor/sync autenticado; pushName só como rótulo transitório.
- Complexidade: simples. Arquivos: `background-worker.ts`, `worker-utils.ts`.

### RT-17: Validação anti-SSRF aceita IPv6 mapeado para loopback e preserva userinfo/porta
- Severidade: P2. Categoria: security. Também em SEC-04.
- Evidência: `worker-utils.ts:162-190` só trata IPv4-mapped pontilhado; `[::ffff:7f00:1]` passa como público; `sanitizeRemoteMediaUrl` (`:198-209`) preserva credenciais e porta; redirects/DNS não são validados.
- Impacto: SSRF para loopback/rede interna via URL de sticker/GIF.
- Correção: normalizar IPv6 mapeado, rejeitar userinfo/porta não padrão, validar redirects/DNS resolvido, só HTTPS/443.
- Complexidade: complexa. Arquivos: `worker-utils.ts`, `background-worker.ts`.

### RT-18: Rate limit de envio vale só para `send_message` e é chaveado pelo texto cru do contato
- Severidade: P2. Categoria: reliability.
- Evidência: `_allowSend` (`background-worker.ts:5520-5538`) só é chamado em `send_message` (`:5572`); `send_voice_note`, `send_reaction`, `responda` não passam; chave é string crua do contato.
- Impacto: flood contornável por outros caminhos ou aliases do mesmo contato; risco de restrição da conta.
- Correção: aplicar limitador dentro de `sendMessage`/demais envios, chaveado pelo JID resolvido.
- Complexidade: simples. Arquivos: `background-worker.ts`.

### RT-19: `send_voice_note` sintetiza e envia áudio sem timeout nem teto de tamanho
- Severidade: P2. Categoria: reliability. Também em SEC-17.
- Evidência: texto sem limite (`background-worker.ts:5682-5683`); fetch TTS sem abort/timeout (`:5711-5721`); `audioBase64` decodificado sem teto (`:5733`) e enviado sem `MAX_AUDIO_BYTES` (`:5777-5785`). GIF `resp.json()` sem teto (`:6570-6576,6674-6680`).
- Impacto: tool pendura ou infla memória; token enviado a `MOMAI_API_URL` sem validar scheme/host.
- Correção: `AbortController` com timeout real, tetos de texto/bytes, validar API URL (loopback/HTTPS) antes do token.
- Complexidade: simples. Arquivos: `background-worker.ts`, `worker-utils.ts`.

### RT-20: Deduplicação de documentos por nome devolve arquivo de outro remetente
- Severidade: P2. Categoria: data-integrity. Também em SEC-16.
- Evidência: `saveIncomingDocument` (`background-worker.ts:4754-4762`) retorna arquivo existente pelo nome sanitizado, sem vínculo com mensagem/conversa; imagem/sticker/vídeo deduplicam só por `msg.key.id` (`:4597-4604,4672-4678,4830-4837`); `worker-utils.ts:638-643` remove não-ASCII gerando colisões.
- Impacto: segundo "boleto.pdf" não baixa e abre arquivo do primeiro; remetente sequestra nome comum.
- Correção: deduplicar por chat+remetente+id ou hash do conteúdo; nome original só como displayName.
- Complexidade: simples. Arquivos: `background-worker.ts`, `worker-utils.ts`.

### RT-21: Tombstones e estruturas auxiliares crescem sem expurgo e degradam filtros
- Severidade: P2. Categoria: performance.
- Evidência: `deletedConversations` nunca é podado (`background-worker.ts:6734,6901-6903`), objeto regravado a cada operação (`:6773-6774`) e varrido por mensagem (`:1833-1842,1859-1868`); `MessageRetryCache` sem teto (`:503-524`), `lastSessionReset`/`lastDecryptErrorLog`/`receivedJids` sem poda (este nunca lido).
- Impacto: memória/storage monotônicos e filtros O(historico × tombstones).
- Correção: expurgar na janela de retenção (90d), indexar chaves candidatas, teto com evicção e remover `receivedJids`.
- Complexidade: complexa. Arquivos: `background-worker.ts`, `worker-utils.ts`.

### RT-22: Vault apaga plains sem verificar ciphertext e não repara estado parcial
- Severidade: P2. Categoria: data-integrity.
- Evidência: `vaultAuthDir` (`baileys-cred-migration.ts:145-191`) apaga plain após rename sem descriptografar; erros de unlink engolidos; `flush_credentials` chama vault com socket vivo (`background-worker.ts:6936-6944`); restauração para se `creds.json` existe mesmo sem sessões (`baileys-cred-migration.ts:203-205`).
- Impacto: ciphertext corrompido perde sessão definitivamente; estado parcial não é reparado.
- Correção: validar decrypt/hash antes de apagar plain; vault com deleção só no shutdown após `sock.end()`; restaurar sessões ausentes quando identidade bater.
- Complexidade: complexa. Arquivos: `baileys-cred-migration.ts`, `background-worker.ts`, `secure-storage-bridge.ts`.

### RT-23: Aquecimento de presença assina conversas mais antigas; presença de grupo pode bloquear
- Severidade: P3. Categoria: performance.
- Evidência: `_recentPresenceTargets` (`background-worker.ts:2764-2777`) itera lista mais-recente-primeiro do fim ao início; `get_group_presence` (`:7060`) assina até 250 alvos sem prazo total e responde sem aguardar stanzas.
- Impacto: desperdiça assinaturas com contatos obsoletos e pode pendurar a tool.
- Correção: iterar do início; prazo total único e aguardar stanzas como `get_presence`.
- Complexidade: simples. Arquivos: `background-worker.ts`.

### RT-24: Com `_currentPhone` nulo, histórico e contatos de outra conta vazam para a sessão nova
- Severidade: P3. Categoria: security. Também em SEC-11.
- Evidência: `loadHistoryMessages`/`loadContacts` só filtram por telefone quando `pickPhone !== null` (`worker-utils.ts:1145-1153,1331-1352`); `_resetSessionState` zera `_currentPhone` (`background-worker.ts:991`) sem limpar linhas; `get_history` carrega se memória vazia (`:6424-6428`).
- Impacto: antes de novo pareamento, exibe histórico/contatos da conta anterior.
- Correção: fail-closed quando telefone desconhecido; migrar/apagar chaves legadas sem escopo; particionar/limpar stores na troca de conta.
- Complexidade: complexa. Arquivos: `worker-utils.ts`, `background-worker.ts`.

### RT-25: Sticker por URL HTTPS nunca funciona (fallback inalcançável)
- Severidade: P3. Categoria: reliability.
- Evidência: `buildMessageContent` (`worker-utils.ts:466-474`) chama `readConfinedFile` antes do fallback de URL; `readConfinedFile` lança para caminho fora do storage (`:234-236`).
- Impacto: contrato de sticker por URL quebrado e sem teste.
- Correção: testar `sanitizeRemoteMediaUrl` antes da leitura confinada para `http(s)://` e retornar `{ sticker: { url } }`.
- Complexidade: simples. Arquivos: `worker-utils.ts`.

---

## 2. Segurança, credenciais e privacidade (SEC, itens não presentes em RT/PG/TS)

### SEC-01: Credenciais Signal em texto claro durante toda a execução e em crash/parada dev
- Severidade: P1. Categoria: credentials.
- Evidência: `baileys-cred-migration.ts:42-52,96-113` mantém plain e usa `.enc` como backup; `background-worker.ts:3047` usa `useMultiFileAuthState(authDir)`; `background-worker.ts:5466-5473` só apaga plain no shutdown limpo com `!isDev`; `fs-permissions.ts:8-14` escreve antes do `chmod`, ignorando falha no Windows.
- Impacto: cópia da pasta de dados, crash/kill ou parada em dev rende sessão WhatsApp completa e utilizável.
- Correção: implementar `AuthState`/keystore sobre `momai.sessionFiles` com encrypt-on-write via host, sem plain persistente; mitigação imediata: apagar plain em qualquer saída, ACL via host e erro visível se vault falhar.
- Complexidade: complexa. Arquivos: `baileys-cred-migration.ts`, `fs-permissions.ts`, `background-worker.ts`.

### SEC-03: Presença: exceções/`perContact` por telefone falham abertas para sujeitos `@lid`
- Severidade: P1. Categoria: privacy.
- Evidência: `background-worker.ts:2503-2521` usa `phone = digits(raw)` (para `@lid` vira dígitos do LID); `presence-privacy.ts:95-140` casa exceções só por jid/local/phone; emissão também para alias `@lid` (`background-worker.ts:2528-2539,2586-2592`).
- Impacto: contato excluído em "Meus contatos exceto..." continua vendo presença quando stanza chega por `@lid`.
- Correção: incluir JID telefônico resolvido e LID vinculado nas chaves comparáveis; teste de regressão.
- Complexidade: simples. Arquivos: `presence-privacy.ts`, `background-worker.ts`.

### SEC-06: View-once/ephemeral são desembrulhados, salvos em disco e mantidos no histórico
- Severidade: P2. Categoria: privacy.
- Evidência: `background-worker.ts:3915-3920` desembrulha sem marcação e salva como mídia comum (`:4583-4586,4658-4661,4740-4743,4816-4819`); retenção 30d mídia/90d histórico.
- Impacto: conteúdo de visualização única/expiração fica permanente e reabrível.
- Correção: não persistir/baixar view-once/ephemeral, marcar na UI e excluir após exibição.
- Complexidade: simples. Arquivos: `background-worker.ts`.

### SEC-07: Presença fail-open: padrão "all", categoria desconhecida vira "all" e cache persiste `lastSeen` negado
- Severidade: P2. Categoria: privacy.
- Evidência: `presence-privacy.ts:193-221` mapeia desconhecido/padrão para `all`; `background-worker.ts:1012,2740-2760` mantém padrão se fetch falhar; assina recentes mesmo após falha (`:2823-2835`); persiste `lastSeen` sem refiltrar (`:2637-2656`) e carrega cache sem TTL (`:2659-2680`); preserva `lastSeen` antigo após negado (`:2605-2608`).
- Impacto: antes do primeiro sync ou em falha, age como "todos"; lastSeen negado persiste.
- Correção: padrão inicial `none` até política conhecida/salva; desconhecido/falha = `none`; filtrar persistência pela política e aplicar TTL.
- Complexidade: simples. Arquivos: `presence-privacy.ts`, `background-worker.ts`.

### SEC-09: QR de pareamento (segredo bearer) exposto em resultados de tool além da UI autenticada
- Severidade: P2. Categoria: data-exposure.
- Evidência: QR emitido em evento `qr_code` (`background-worker.ts:1235-1245`), retornado cru em `get_stats` (`:6261-6276`) e `request_qr` (`:6315-6317`), e em `structuredResponse` do card (`worker-utils.ts:110-132`) com TTL 65s.
- Impacto: transcript/logs/tool calls podem entregar QR a quem escanear primeiro.
- Correção: entregar QR só à UI autenticada; remover de `get_stats`/resultados ao LLM; card efêmero não persistido.
- Complexidade: simples. Arquivos: `background-worker.ts`, `worker-utils.ts`.

### SEC-12: Worker com FS/processo irrestritos apesar de manifesto mínimo e SDK `sessionFiles` não usado
- Severidade: P2. Categoria: process.
- Evidência: `manifest.json:489-492` declara só `network` e `filesystem:read`; código usa `fs`/`path` direto no worker e `child_process.execFile` (`background-worker.ts:4913`); `momai.sessionFiles` não é usado; `runtime.ts:27-32` usa `fs.rmSync` direto.
- Impacto: parser de conteúdo não confiável roda com escrita/processo no Node do usuário; permissões dão falsa contenção.
- Correção: mover abertura/sessão para APIs do host, declarar permissões reais se algo ficar no worker, sandbox do host.
- Complexidade: complexa. Arquivos: `background-worker.ts`, `runtime.ts`, `worker-utils.ts`, `manifest.json`.

### SEC-13: Logs do host recebem trechos de mensagens, nomes/telefones/JIDs e stacks
- Severidade: P2. Categoria: data-exposure.
- Evidência: `background-worker.ts:5016-5020,5108-5111` logam contato/JID e 40 chars de mensagens enviadas; `:4929` loga cada resolução contato→JID; `:5306-5310` loga stack; `:5948` loga reação/destino.
- Impacto: logs de suporte vazam conteúdo privado, números e caminhos locais além da retenção do chat.
- Correção: redigir logs (tamanho/hash, mascarar JID/telefone), remover stack em produção, debug detalhado atrás de flag.
- Complexidade: simples. Arquivos: `background-worker.ts`.

### SEC-15: Classificação "Meus contatos" aceita `verifiedName` e nome vindo de chat, não só agenda
- Severidade: P3. Categoria: privacy.
- Evidência: `background-worker.ts:2513-2520` define `isContact = savedName || entry.verifiedName`, incluindo `entry.name`; `name` pode vir de chats (`:3566-3576`) e `verifiedName` de negócio (`:3539-3544`).
- Impacto: empresas verificadas/estranhos que conversaram contam como contatos em políticas `contacts`/`except`.
- Correção: rastrear proveniência e considerar contato só quem veio da agenda (`contacts.upsert`) ou nome salvo.
- Complexidade: complexa. Arquivos: `background-worker.ts`.

### SEC-18: Latch do safeStorage rebaixa para texto claro após falha transitória por toda a vida do worker
- Severidade: P3. Categoria: credentials. Relacionado a RT-02.
- Evidência: `secure-storage-bridge.ts:41-60` resolve `null` em timeout/falha; `background-worker.ts:205-212` desliga `safeStorageAvailable` para sempre quando `reEncryptCredsAfterBaileys` retorna `false`, inclusive sem arquivo plain; `baileys-cred-migration.ts:81,132` registram skip sem aviso persistente.
- Impacto: keychain bloqueado ou timeout de 5s desativa vault/encrypt até reiniciar, em silêncio.
- Correção: distinguir nada-para-criptografar de erro real, retry com backoff/reset do latch em sucesso, aviso persistente de degradação.
- Complexidade: simples. Arquivos: `background-worker.ts`, `secure-storage-bridge.ts`, `baileys-cred-migration.ts`.

### SEC-19: Chave pública de exemplo do GIPHY embutida e enviada na query string
- Severidade: P3. Categoria: credentials.
- Evidência: `background-worker.ts:8-11` define `GIPHY_EXAMPLE_KEY`; `:6561-6569` usa fallback com `api_key=` na URL.
- Impacto: qualquer um extrai a chave do pacote e abusa da cota; chave aparece em logs de proxy.
- Correção: remover chave do pacote, usar env do host ou fallback keyless; se houver chave, enviar por header.
- Complexidade: simples. Arquivos: `background-worker.ts`.

### SEC-20: Restauração do vault aceita nomes sem allowlist e escrita apaga vault anterior antes do rename
- Severidade: P3. Categoria: filesystem.
- Evidência: `baileys-cred-migration.ts:212-222` só rejeita `/`, `\`, `..` sem exigir `.json`, sem barrar `:`, sem teto decodificado; `:170-181` apaga `auth-vault.enc` antes de renomear temporário.
- Impacto: vault adulterado pode escrever arquivo inesperado; crash entre unlink/rename destrói única cópia.
- Correção: allowlist de nomes, teto por arquivo/total, versão/integridade do payload e rename atômico sobre destino.
- Complexidade: simples. Arquivos: `baileys-cred-migration.ts`.

### SEC-22: Uninstall apaga árvore inteira com `extId` não sanitizado
- Severidade: P3. Categoria: filesystem.
- Evidência: `runtime.ts:24-36` monta `path.join(dataDir, 'extensions', extId)` e executa `rmSync(..., { recursive: true, force: true })` sem validar separadores/`..`.
- Impacto: `extId` adulterado pode apagar diretórios fora da extensão; hardening de defesa em profundidade.
- Correção: validar `extId` (`^[a-z0-9-]+$`) e exigir caminho resolvido exatamente sob `extensions/<id>`.
- Complexidade: simples. Arquivos: `runtime.ts`.

### SEC-23: Dependências tarball do Baileys/libsignal sem integridade no lockfile
- Severidade: P3. Categoria: process.
- Evidência: `pnpm-lock.yaml:1258-1260` resolve `libsignal` por tarball GitHub sem `integrity`; `:773-775` idem `@whiskeysockets/eslint-config`; `:2286-2303` são dependências do Baileys.
- Impacto: instalação confia em tarball dinâmico sem hash justamente na biblioteca que manipula chaves.
- Correção: fixar artefato com sha512 no lock ou pacote npm equivalente; verificar hash do `node_modules` patcheado no CI.
- Complexidade: complexa. Arquivos: `pnpm-lock.yaml`, `package.json`, `patches/@whiskeysockets__baileys.patch`.

---

## 3. Manifesto, contrato, docs e locales (MF)

### MF-01: `restart_auth` declarado sem handler; botão Reconectar nunca reconecta
- Severidade: P1. Categoria: contract.
- Evidência: `manifest.json:1322-1330` declara tool uiOnly `restart_auth`; `src/panel.tsx:5141-5144` chama `restart_auth`; `background-worker.ts` não tem `case 'restart_auth'` (default em `:7255-7285` cai em `getPanelData()` sem `ok`). `restart` e `request_qr` compartilham handler (`:6308-6309`) e leem `args.force` não declarado (`:6310`).
- Impacto: botão Reconectar sempre mostra erro e nunca força QR; typo de tool é mascarado pelo default.
- Correção: adicionar `case 'restart_auth'` (ou trocar chamada para `request_qr { force: true }` e remover tool fantasma); declarar `force`; default deve retornar erro explícito de tool desconhecida.
- Complexidade: simples. Arquivos: `background-worker.ts`, `manifest.json`, `src/panel.tsx`.

### MF-02: Switch do worker diverge do manifesto e checker de contrato é cego
- Severidade: P1. Categoria: contract.
- Evidência: cases sem tool no manifesto: `react_to_message` (`background-worker.ts:5871`), `flush_credentials` (6936), `logout` (7161), `panel` (7213); `runtime.ts:7-10` exporta `tools: manifest.tools`; checker resolve runtime preferindo `runtime.ts` sem inspecionar `backgroundScript`.
- Impacto: checker verde enquanto worker aceita comandos fora do catálogo e manifesto declara tools sem handler.
- Correção: declarar/remover aliases e uiOnly (`panel`, `flush_credentials`), adicionar teste de paridade entre `case '...'` do worker e `manifest.tools`.
- Complexidade: complexa. Arquivos: `manifest.json`, `background-worker.ts`, `runtime.ts`, `tests/*`.

### MF-03: Permissões subdeclaradas: `process` e escrita/apagamento de arquivos sem declaração
- Severidade: P1. Categoria: security.
- Evidência: `manifest.json:489-492` declara só `network` e `filesystem:read`; worker usa `child_process.execFile` com `cmd /c start`/`open`/`xdg-open` (`background-worker.ts:4907-4913`), `writeFileSync` em mídias (`:4568,4636,4713,4795,4877`), `rmSync` sobre `baileys-auth` (`:6334,7185`) e `unlinkSync` (`:807`); READMEs repetem só leitura (`README.md:36-37`).
- Impacto: consentimento do usuário desinformado e possível quebra se host impor declarações.
- Correção: declarar `filesystem:write` e `process` (ou rotear `open_document` por capability do host) e atualizar seção Permissões dos 6 READMEs (a parte de README fica na T08).
- Complexidade: simples. Arquivos: `manifest.json`, `README*.md`.

### MF-04: Copy de privacidade diz opt-in, mas o modelo real é opt-out (todos monitorados)
- Severidade: P1. Categoria: docs.
- Evidência: `README.md:3,32` e traduções afirmam que só lê contatos escolhidos/autorizados; `locales/pt-BR.json:44` repete "autorizar expressamente"; `SKILL.md:28` diz opt-out e worker usa lista de desabilitados (`background-worker.ts:6099-6100,6113-6117`).
- Impacto: texto de loja/privacidade induz consentimento errado.
- Correção: reescrever privacidade nos 6 READMEs e `locales/*.json` para o modelo opt-out real (ou mudar default do produto) e alinhar nomenclatura de allowlist.
- Complexidade: simples. Arquivos: `README*.md` (6), `locales/*.json` (6).

### MF-05: Campo fantasma `imageDataUri` no contrato de evento, ação e automação
- Severidade: P1. Categoria: contract.
- Evidência: `manifest.json:601-604` declara campo de evento `imageDataUri` e `:670` usa `"{event.imageDataUri}"` como default de `send_message.image`; `AUTOMATION.md:12` promete token; worker nunca emite (payload real traz `image` com nome salvo em `background-worker.ts:4473,4430`); `src/page.tsx:591,674-683` ainda oferece token legado.
- Impacto: automações enviam texto sem imagem silenciosamente; ações antigas perdem imagem ao editar.
- Correção: remover campo/default fantasmas ou emitir valor real; declarar campo `image` (filename no storage), corrigir `AUTOMATION.md` e token em `src/page.tsx` com migração.
- Complexidade: complexa. Arquivos: `manifest.json`, `background-worker.ts`, `AUTOMATION.md`, `src/page.tsx`.

### MF-06: Tools destrutivas/de efeito externo com `permission: "allow"`; policyTool só cobre imagem externa
- Severidade: P1. Categoria: security.
- Evidência: `delete_message` `allow` (`manifest.json:1140`) apaga todo histórico da conversa (`background-worker.ts:6704-6735`); `remove_contact` (848), `send_reaction` (1157), `send_voice_note` (1183), `set_presence_privacy` (973) e `open_document` (1032, que spawna opener em `background-worker.ts:4913`) também `allow`. `policyTool` só decide imagem fora do storage em `send_message` (`manifest.json:646-648`).
- Impacto: prompt injection em mensagem recebida pode enviar, apagar histórico, mudar privacidade e abrir documentos sem confirmação.
- Correção: `ask`/`policyTool` para `delete_message`, `set_presence_privacy` e `open_document`; envios `allow` só em automação com decisão no chat interativo.
- Complexidade: complexa. Arquivos: `manifest.json`, `background-worker.ts`.

### MF-07: `media_path_policy` visível ao modelo e ao catálogo de automações (falta `uiOnly`)
- Severidade: P2. Categoria: security.
- Evidência: `manifest.json:712-728` declara hook com `permission: allow` e sem `uiOnly`; descrição diz "não use diretamente"; host só filtra tools `uiOnly` do catálogo público (`momai/apps/server/src/api/routes/extensions.routes.ts:93-95`); modal de automações só exclui `get_actions`/`set_actions` (`src/page.tsx:743`).
- Impacto: modelo pode invocar avaliador de política como ação; usuário pode salvar automação inútil.
- Correção: adicionar `"uiOnly": true` mantendo `permission: "allow"`; validar que `policyTool` continua funcionando.
- Complexidade: simples. Arquivos: `manifest.json`.

### MF-08: Quatro eventos emitidos e não declarados; `history_updated` sem consumidor e payload de badge inconsistente
- Severidade: P2. Categoria: contract.
- Evidência: manifesto declara 12 eventos (`manifest.json:561-640`); worker emite `badge_update` (`background-worker.ts:2074,2092`), `message_reaction` (3904,5977), `conversation_read` (6511), `history_updated` (6813,6926). Consumidores reais: `src/page.tsx:2837,2844`, `src/panel.tsx:2285`; `history_updated` sem consumidor. Payload de badge diverge: inclusão manda `count: true`+`contactJid`, remoção manda `count: size > 0` sem `contactJid`.
- Impacto: UI depende de contrato não declarado; automações não veem reação/leitura; evento morto gera ruído.
- Correção: declarar eventos internos em `eventTypes` (ou documentar UI-internal), remover/ligar `history_updated`, unificar payload de badge.
- Complexidade: simples. Arquivos: `manifest.json`, `background-worker.ts`.

### MF-09: `fields` de `whatsapp_message` incompletos frente ao payload real
- Severidade: P2. Categoria: contract.
- Evidência: `manifest.json:583-605` declara só 4 campos; payload emitido tem ~20 (`background-worker.ts:4461-4485`: senderName, contactJid, senderJid, id, quoted, audio, sticker, image, document, documentName, video, recentMedia, contactAvatar, isGroup, isStatus, statusContext, groupName, defaultContact). Catálogo de automações do host é montado de `eventTypes`; `AUTOMATION.md:23-34` documenta campos não declarados.
- Impacto: construtor de automações não oferece `isGroup`, `senderJid` etc.
- Correção: declarar campos usados com tipos corretos (options source em JIDs) e remover `imageDataUri`.
- Complexidade: simples. Arquivos: `manifest.json`, `AUTOMATION.md`.

### MF-10: Parâmetros lidos pelo runtime não declarados; tools uiOnly com schema vazio
- Severidade: P2. Categoria: contract.
- Evidência: `send_message` lê `statusContext` (`background-worker.ts:5580-5582`) e `quoted`/`quotedMessage`/`quotedMessageId` (`:5583-5590`), fora das properties (`manifest.json:656-707`); `send_voice_note` lê `args.jid`/`args.message` (`:5682-5683`); `send_reaction` lê `args.jid`/`args.id` (`:5873-5874`). Todas uiOnly têm `properties: {}` (`manifest.json:1211-1360`), mas worker lê `force` (6310), `actions` (6151), `contact` (6078), `query`/`limit` (6554-6555), `jid`/`messages`/`deleteForEveryone` (6819-6821), `notificationsDisabled` (7199-7204), mídias (7217-7222), `jid`/`state` (6520-6521).
- Impacto: schema enviado ao provedor não ensina reply citado; validação por chamada futura quebra UI.
- Correção: declarar campos/aliases (marcando legados ou removendo) e preencher properties das uiOnly com tipos/required reais.
- Complexidade: complexa. Arquivos: `manifest.json`, `background-worker.ts`.

### MF-11: Semântica de `required` diverge do handler em três tools
- Severidade: P2. Categoria: contract.
- Evidência: (a) `send_message` exige `contact,message` (`manifest.json:651-654`), mas ramo sticker envia `message: ''` e só valida `contact` (`background-worker.ts:5561-5564,5631-5632`); (b) `set_presence_privacy` sem `required` (`manifest.json:976-1028`), worker exige one-of (`:7096-7134`); (c) `get_conversation` exige `jid` (`manifest.json:780-782`), mas com `jid` vazio devolve histórico completo (`background-worker.ts:6461,6500`).
- Impacto: provedor força `message` dummy em sticker; chamada vazia de privacidade desperdiça turno; `get_conversation` sem jid vaza 100 mensagens.
- Correção: remover `message` de required/documentar condicional; descrever one-of de privacidade; exigir `jid` no worker de `get_conversation`.
- Complexidade: simples. Arquivos: `manifest.json`, `background-worker.ts`, `SKILL.md`.

### MF-12: Rotas declaradas sem chamador e id legado `whatsapp` espalhado na UI
- Severidade: P2. Categoria: contract.
- Evidência: id canônico `momai-whatsapp` (`manifest.json:2`); UI chama `/extensions/whatsapp/command` em mais de 20 pontos (`src/page.tsx:708,769,1554`, `src/hooks/usePresence.ts:60,174`, `src/services/qrRequest.ts:72`, `src/widgets/services/widgetApi.ts:102,219,234`); `src/panel.tsx:591,5141`, `src/share.tsx:83,93`, `src/services/tenorService.ts:39` usam id canônico; 5 rotas do manifesto (`manifest.json:1362-1388`) sem chamador em `src/`.
- Impacto: dependência de alias legado não documentado; quebra se host apertar roteamento; três mecanismos de endereçamento.
- Correção: constante única de id em `src/services/api.ts`, migrar call sites; remover rotas mortas ou usá-las.
- Complexidade: simples. Arquivos: `src/services/api.ts`, `src/page.tsx`, `src/panel.tsx`, `src/hooks/usePresence.ts`, `src/services/qrRequest.ts`, `src/widgets/services/widgetApi.ts`, `manifest.json`.

### MF-13: `storage.sessionFiles` declarado e nunca usado; fs direto via `storageDir` inventado
- Severidade: P2. Categoria: storage.
- Evidência: `manifest.json:1419` declara `sessionFiles: true` sem nenhuma chamada `sessionFiles.read/write/list/remove` no repo; worker usa `path.join(momai.storage.storageDir, 'baileys-auth')` (`background-worker.ts:546,608,775`) e `fs.writeFileSync` sob `storageDir` (`:4562-4877`); `storageDir` é shim local (`:373`, `worker-utils.ts:1655`), ausente do SDK público, sem limites/confinamento do host.
- Impacto: declaração falsa; mídias/credenciais fora de quota/confinamento.
- Correção: implementar auth state sobre `momai.sessionFiles` e mover mídias para contrato de arquivos; ou remover declaração e documentar exceção com justificativa.
- Complexidade: complexa. Arquivos: `background-worker.ts`, `worker-utils.ts`, `manifest.json`.

### MF-14: Dual-write de chaves KV legadas sem escopo ao lado de collections
- Severidade: P2. Categoria: storage.
- Evidência: escritas duplicadas escopada + legada em `background-worker.ts:6129-6130,6773-6774,6904-6905` e blob completo de histórico em KV nos deletes (`:6804-6806`, `.catch(() => {})`), apesar de collection `messages` (`worker-utils.ts:1128`); leitura funde fontes com legada `phone: null` (`background-worker.ts:1986-1992`), backfill em `worker-utils.ts:1164-1176`.
- Impacto: duplicação permanente, risco de estourar limite de chave KV (5 MB) com falha silenciosa, fallback sem escopo vaza histórico entre contas.
- Correção: parar de escrever legadas após migração; ler legado uma vez com `storage.delete` após backfill; logar `errorCode`.
- Complexidade: complexa. Arquivos: `background-worker.ts`, `worker-utils.ts`.

### MF-15: Fallbacks de caminho de storage derivados de `MOMAI_DATA_DIR`/`__dirname` e uninstall por id não canônico
- Severidade: P2. Categoria: storage.
- Evidência: `background-worker.ts:346-355` usa `_skillId` default `'whatsapp'` e deriva `path.resolve(__dirname, '..','..','..','..','data')` sem env do host; `runtime.ts:25-32` repete e apaga `extensions/<extId>`; docs mandam usar `MOMAI_EXTENSION_STORAGE_DIR`; host canonicaliza storage removendo prefixo `momai-`.
- Impacto: dados em diretório paralelo sem env; uninstall pode deixar pasta canônica real com credenciais/histórico órfãos.
- Correção: usar `MOMAI_EXTENSION_STORAGE_DIR` como única fonte; varrer as duas variantes de id no uninstall; remover fallback `__dirname`.
- Complexidade: simples. Arquivos: `runtime.ts`, `background-worker.ts`.

### MF-16: Hooks mortos declarados: `persistOnQuit` e `voiceHooks.reply`
- Severidade: P2. Categoria: manifest-hygiene.
- Evidência: `manifest.json:1427` declara `persistOnQuit: "flush_credentials"` e `:1421-1426` declara `voiceHooks.reply` com template PT; host não executa nenhum (docs `manifest.md:78,178`, `permissions.md:126`); flush real é no shutdown interno (`background-worker.ts:5464-5466`) e resposta por voz via comando `responda` (`:7262-7274`).
- Impacto: revisor/usuário supõe comportamento que host nunca invoca; template PT fixo quebraria em outros idiomas.
- Correção: remover `persistOnQuit` e `voiceHooks` do manifesto (ou substituir pelos mecanismos reais suportados).
- Complexidade: simples. Arquivos: `manifest.json`.

### MF-17: Locales do manifesto cobrem 7-8 de 42 tools; pt-BR sem seções; widgets em PT fixo
- Severidade: P2. Categoria: i18n.
- Evidência: `manifest.json:17-29` (pt-BR) só nome/descrição/categoria/tags sem `tools`/`eventTypes`; en-US localiza 8 tools (`:87-120`); es/fr/de/it localizam 7 sem `send_voice_note` (`:179-208`); eventos `presence_update`/`presence_privacy_updated` faltam em todos os `locales.*.eventTypes` (10 de 12); widgets têm `galleryPreview` em PT fixo (`:508-509,514-557`) e nenhuma seção `locales.widgets`.
- Impacto: loja/catálogo/galeria mostram PT em vários idiomas na maioria das tools e widgets.
- Correção: gerar `tools`/`eventTypes` completos nas 6 locales (incluindo pt-BR e eventos de presença) e copy localizada de widgets/galleryPreview por idioma.
- Complexidade: complexa. Arquivos: `manifest.json`.

### MF-18: `SKILL.md` omite 5 tools do modelo e parâmetros de mídia/quoted
- Severidade: P2. Categoria: docs.
- Evidência: lista `SKILL.md:12-24` não inclui `get_conversation`, `mark_conversation_read`, `get_unread`, `send_reaction`, `open_document`; `:12` resume `send_message(contact, message, image?)` omitindo `documents/images/media/document/sticker/gif` (`manifest.json:672-707`) e citação (`background-worker.ts:5583-5590`); `:19` omite `page/perPage` de `get_wa_contacts` (`manifest.json:1084-1091`).
- Impacto: modelo guiado pelo load_skill não descobre capacidades existentes.
- Correção: adicionar as 5 tools e notas de parâmetros mantendo o ponteiro para `manifest.json`.
- Complexidade: simples. Arquivos: `SKILL.md`.

### MF-19: Toasts em PT hardcoded contornando chaves existentes
- Severidade: P3. Categoria: i18n. Também em PG-18/UI-19.
- Evidência: `src/page.tsx:4139` e `src/panel.tsx:4815` usam `showToast('Copiado para a área de transferência')` apesar de existir `page.copied_clipboard`; `src/page.tsx:4192`/`src/panel.tsx:4867` usam `'Pronto para encaminhar'` apesar de `page.ready_to_forward`; `src/page.tsx:4291` usa `'Conversa apagada'` sem chave.
- Impacto: usuários de outros idiomas veem PT nesses feedbacks.
- Correção: usar chaves existentes e criar `page.conversation_deleted` nos 6 locales.
- Complexidade: simples. Arquivos: `src/page.tsx`, `src/panel.tsx`, `locales/*.json`.

### MF-20: Chaves mortas nos locales e duplicata `recents`/`recentes`
- Severidade: P3. Categoria: i18n.
- Evidência: `locales/pt-BR.json` tem 388 chaves e a varredura de `t('...')` acha 263 usos estáticos; sem referência localizada groups como `voice.*` (`:308-314`), `media_status.*` (`:383-395`), `notification.message_from/dismiss/reply` (`:371-382`) e keys legadas de whitelist (`:57-65`); `media.recents` e `media.recentes` duplicam "Recentes" (`:336-337`).
- Impacto: custo de tradução 6x sobre copy morta e risco de atualizar cópia errada.
- Correção: auditar chaves dinâmicas restantes e remover mortas nas 6 locales, incluindo `media.recentes`.
- Complexidade: simples. Arquivos: `locales/*.json` (6).

### MF-21: `AUTOMATION.md` omite parâmetros e campos reais; unidade de `lastSeen` imprecisa
- Severidade: P3. Categoria: docs.
- Evidência: lista de parâmetros `AUTOMATION.md:7-15` omite `images`, `media`, `document` singular (`manifest.json:687-699`) e `quoted` (`background-worker.ts:5583-5590`); payload `:23-34` omite `quoted`/`defaultContact` (`:4469,4484`); `:39` diz `lastSeen` em ms, worker repassa `Number(entry.lastSeen)` bruto (`:2575`).
- Impacto: automações não descobrem mídias plurais nem reply citado; unidade ambígua.
- Correção: complementar parâmetros/campos e precisar unidade real de `lastSeen`.
- Complexidade: simples. Arquivos: `AUTOMATION.md`, `manifest.json`.

### MF-22: `storage.locations` desatualizado e `description` só em PT
- Severidade: P3. Categoria: storage.
- Evidência: `manifest.json:1391-1395` lista `baileys-auth/`, `extension.db`, `*.json`; worker também grava `audio/` (`:4562`), `stickers/` (`:4592`), `images/` (`:4667`), `documents/` (`:4749`), `videos/` (`:4825`); comentário do bridge diz JSON substituído por SQLite (`:357-359`); `description` (`:1390`) só PT.
- Impacto: painel de privacidade subdeclara mídias e descreve formato antigo; usuários não-PT leem PT.
- Correção: listar diretórios reais de mídia, remover `*.json`, avaliar descrição neutra/curta.
- Complexidade: simples. Arquivos: `manifest.json`.

### MF-23: Tipos do SDK anulados por `any` e shim de `react-dom` no `.d.ts` local
- Severidade: P3. Categoria: contract. Também em PG-21/UI-24.
- Evidência: `src/types/momai-sdk.d.ts:2` declara `const sdk: any`; `:94-98` redeclara `react-dom` com `createPortal: any`; `:100-102` declara `Window.api?: any`; `package.json:39-42` só tem peer de react sem `momai-sdk` tipado.
- Impacto: typecheck não pega typos/drift em `sdk.api`, storage e eventos.
- Correção: usar tipos públicos do `momai-sdk` ou declarar superfície mínima tipada; remover redeclaração de `react-dom`.
- Complexidade: complexa. Arquivos: `src/types/momai-sdk.d.ts`, `package.json`.

---

## 4. UI do chat (UI)

### UI-01: Mensagens identificadas só por timestamp apagam, fixam e rolam para a errada
- Severidade: P1. Categoria: reliability.
- Evidência: `src/panel.tsx:1490-1587` (pin/star/select guardam só timestamp), `:1596-1608` (delete filtra por timestamp OU id), `:4510-4514` (seleção expande para todo mesmo timestamp), `:3356` (`id="msg-${timestamp}"`), `:1481-1489` (`getElementById`), `:3279` (key `timestamp-i`).
- Impacto: rajadas no mesmo segundo colidem; apagar 1 apaga vizinhas, pin/estrela/scroll/highlight erram o alvo.
- Correção: usar stanzaId como chave canônica (fallback composto jid|timestamp|direction|senderJid|hash(texto)); selecionar objetos exatos, nunca por timestamp.
- Complexidade: complexa. Arquivos: `src/panel.tsx`.

### UI-02: Falha de envio descarta texto, anexos e citação sem restauração
- Severidade: P1. Categoria: reliability.
- Evidência: `src/panel.tsx:2474-2479` limpa `customText`, `replyingTo`, `pastedImages`, `attachedDocuments` antes do fetch; `:2530-2534` em `!ok` só mostra erro; `:2580-2587` catch só seta `sendError`; `:2447-2449` salva histórico antes da guarda de geração.
- Impacto: erro transitório apaga mensagem longa, imagens coladas e documentos; usuário precisa redigitar.
- Correção: capturar snapshot e restaurar draft/anexos/citação em `!res.ok` e catch sem sobrescrever texto novo digitado.
- Complexidade: simples. Arquivos: `src/panel.tsx`.

### UI-03: Casamento de evento por nome de contato injeta mensagem na conversa errada
- Severidade: P1. Categoria: security.
- Evidência: `src/panel.tsx:2257-2271` aceita evento como conversa atual quando `chatName === eventName` mesmo sem JID igual; filtro protege appends em `:2330-2363,2397-2427`.
- Impacto: contatos homônimos ou remetente forjando pushname fazem mensagem aparecer na conversa aberta da vítima; citar/respnder envia contexto para pessoa errada.
- Correção: remover fallback por nome; exigir igualdade de JID via `isSameChat` sobre aliases (`altJids`/`replyJid`/`lid` em `:2204-2215`).
- Complexidade: simples. Arquivos: `src/panel.tsx`.

### UI-04: Trocar grupo para DM (e trocar conversa no mesmo mount) não limpa anexos, citação, seleção nem pin/star
- Severidade: P1. Categoria: reliability.
- Evidência: `src/panel.tsx:1950-1974` trocam destinatário limpando só `customText`; reset por `contactJid` (`:2019-2044`) só limpa draft/`sending`/mediaPicker; `replyingTo`, `pastedImages`, `attachedDocuments`, seleção só são limpos no envio (`:2476-2478`); pin/star lidos uma vez no mount (`:1490-1505`) e escritos sob chave do `contactJid` atual (`:1562,1575`).
- Impacto: anexo/citação preparados para grupo são enviados ao participante na DM; pins da conversa A aparecem na B e são gravados na chave de B.
- Correção: `resetComposer()` nas trocas de destinatário/`contactJid` limpando draft, mídias, citação, seleção, menus e recarregando pin/star pela nova chave.
- Complexidade: complexa. Arquivos: `src/panel.tsx`.

### UI-05: Rollback de exclusão restaura snapshot obsoleto e perde mensagens recebidas durante a requisição
- Severidade: P1. Categoria: reliability.
- Evidência: `src/panel.tsx:1599` captura `snapshot = localHistory` do fechamento do render; aguarda rede (`:1620-1655`); em falha faz `setLocalHistory(snapshot)` (`:1657-1660`); pin/star/seleção já filtrados (`:1611-1613`) e não restaurados.
- Impacto: mensagem recebida durante delete some no rollback; pins/estrelas removidos não voltam.
- Correção: rollback funcional reinserindo só linhas removidas sobre `prev` atual (por id) e restaurando arrays de pin/star.
- Complexidade: complexa. Arquivos: `src/panel.tsx`.

### UI-06: Cada tecla e cada hover re-renderizam histórico inteiro, sem memo nem virtualização
- Severidade: P1. Categoria: performance.
- Evidência: `customText` (`src/panel.tsx:1284`) e `hoveredMsgTs` (`:1415`) no componente gigante que renderiza `conversationHistory.map` (`:3230`) e `localHistory.map` (`:3883`), sem `memo`; por linha: `pin/star/select.includes` (`:3463,3471,3694`), regex de GIF repetidas (`:3247-3252,3441-3447`), `getOnlyEmojiCount` criando `new Intl.Segmenter` por chamada (`:132`, invocado em `:3254-3264`).
- Impacto: digitar/hover reprocessam 100+ balões com áudio/vídeo; latência cresce com a conversa.
- Correção: extrair `MessageBubble` memoizado com props estáveis, `Set` no lugar de arrays, içar Segmenter/regex, remover hover do estado pai (CSS `group-hover`), virtualizar/limitar linhas.
- Complexidade: complexa. Arquivos: `src/panel.tsx`.

### UI-07: Modal de exclusão usa `fixed inset-0` sem portal, sem semântica de diálogo e sem Escape
- Severidade: P2. Categoria: accessibility.
- Evidência: `src/panel.tsx:5046-5095` backdrop `fixed inset-0 ... z-50` inline sem `role="dialog"`/`aria-modal`, Escape ou foco; `ReactionPicker` portaliza em `document.body` (`src/components/ReactionPicker.tsx:446`) com `fixed z-[9999]` (`:219`).
- Impacto: backdrop cobre chrome do host quando panel é inline; teclado não fecha com Escape nem recebe foco; leitores não anunciam diálogo destrutivo.
- Correção: portal para `sdk.ui.overlayRoot() ?? document.body` com `absolute inset-0`, `role="alertdialog"`, `aria-modal`, foco inicial no botão seguro, Escape e retorno de foco.
- Complexidade: complexa. Arquivos: `src/panel.tsx`, `src/components/ReactionPicker.tsx`.

### UI-08: URLs de mídia aceitam `file:`, `data:` e qualquer `http(s)` vindos de mensagens/eventos
- Severidade: P2. Categoria: security.
- Evidência: `src/panel.tsx:59-68` (`isDirectUrl` aceita `data:`, `blob:`, `file://`, `http(s)`) usada para audio/sticker/image/video (`:70-97`) e GIF (`:3449-3459,3897-3910`); audio/sticker/video só fazem `encodeURIComponent` (`:74,81,96`); thumbs carregam automaticamente (`:181-189,265-272` com `autoPlay`).
- Impacto: evento/mensagem com `file://` ou URL remota arbitrária força renderer a carregar arquivo local ou tracker externo ao abrir conversa.
- Correção: allowlist por tipo/origem; mídia do worker só via `sdk.media.url` com nome validado; `https` só para GIF externo conhecido; `data:` só para anexos locais do usuário.
- Complexidade: complexa. Arquivos: `src/panel.tsx`.

### UI-09: Injeção de prompt por nome do contato e texto não escapado nos delimitadores dos prompts de IA
- Severidade: P2. Categoria: security. Observação: `src/services/messageAi.ts` existe apenas na árvore local não commitada; `src/services/replySuggestions.ts` está na base.
- Evidência: `src/services/messageAi.ts:112-134` interpola `contactName` no header e transcript/draft crus dentro de `<conversa>`/`<mensagem>`; `src/services/replySuggestions.ts:78-105` idem para header, `latestMessage` e histórico; mitigação só textual no system prompt (`messageAi.ts:122`).
- Impacto: remetente controla pushname/texto e sequestra sugestões/revisão; usuário pode enviar texto manipulado.
- Correção: escapar/remover delimitadores (`<`/`>`) de conteúdo não confiável, colocar nome também em bloco delimitado, colapsar quebras em headers.
- Complexidade: simples. Arquivos: `src/services/messageAi.ts`, `src/services/replySuggestions.ts`.

### UI-10: Sugestões de resposta com contexto obsoleto ao trocar destinatário e cache em memória sem teto
- Severidade: P2. Categoria: reliability. Também em PG-15.
- Evidência: `src/panel.tsx:1374-1383` chama `useReplySuggestions` com `contactJid` original e `latestMessage` da notificação; nome/histórico vêm do destinatário ativo; chave em `src/services/replySuggestions.ts:151-155` não inclui nome/`isGroup`/histórico; effect depende só de `[enabled,key]` (`src/hooks/useReplySuggestions.ts:41-68`); cache singleton (`:10`) e `Map` (`replySuggestions.ts:130-149`) nunca expulsa não relidos.
- Impacto: sugestões geradas no grupo continuam clicáveis ao abrir DM do participante e são enviadas para ele; memória cresce com texto integral.
- Correção: incluir `activeRecipient.jid` e hash das últimas linhas na chave, limpar estado na troca e limitar cache (ex.: 50 entradas LRU, podar na escrita).
- Complexidade: simples. Arquivos: `src/panel.tsx`, `src/hooks/useReplySuggestions.ts`, `src/services/replySuggestions.ts`.

### UI-11: Hooks de presença sem guarda de corrida permitem resposta antiga sobrescrever conversa nova
- Severidade: P2. Categoria: reliability.
- Evidência: `src/hooks/usePresence.ts:167-185` `refresh` de grupo faz `setGroup`/`setParticipants` incondicionalmente; effect `:187-195` não cancela requisição anterior ao trocar `jid`; versão direta `:56-75` nunca limpa estado quando `jidsKey` muda e merge preserva chaves antigas.
- Impacto: header mostra online/participantes do grupo anterior; memória acumula contatos antigos.
- Correção: guarda de geração por `jid` e limpeza do estado quando alvo muda.
- Complexidade: simples. Arquivos: `src/hooks/usePresence.ts`.

### UI-12: Cancelamento de voz morto: `abortRef` nunca é atribuído e `stop()` não aborta nada
- Severidade: P2. Categoria: reliability.
- Evidência: `src/panel.tsx:1689` declara `abortRef`; `:2193-2198` `stop()` aborta `abortRef.current`; `:2319-2321` e `:2432-2436` chamam `stop()`; nenhuma atribuição a `abortRef.current`; fetches de envio (`:2488-2525`) sem `signal`.
- Impacto: timeout/erro de voz e unmount não cancelam requisição; envio continua no servidor.
- Correção: criar `AbortController` por envio, guardar em `abortRef` e passar `signal` aos fetches de envio; ou remover mecanismo morto e documentar cancelamento só de UI.
- Complexidade: complexa. Arquivos: `src/panel.tsx`.

### UI-13: Reação otimista sem rollback e eventos de status/reação sem filtro de conversa
- Severidade: P2. Categoria: reliability.
- Evidência: `src/panel.tsx:1433-1445` aplica reação local e `:1449-1474` ignora `res.ok` (só catch loga); `message_reaction` (`:2285-2306`) e `message_status` (`:2367-2391`) não chamam `isEventForCurrentChat`; match de status aceita sufixo mútuo (`endsWith` nos dois sentidos em `:2382-2383`).
- Impacto: reação parece enviada após rejeição; status de outra conversa com id sufixo marca bolha errada como lida.
- Correção: verificar `res.ok`/`resData.ok` e reverter reação em falha; filtrar eventos pela conversa atual e comparar ids exatamente.
- Complexidade: simples. Arquivos: `src/panel.tsx`.

### UI-14: MediaPicker exibe artefato literal `//{count})` ao lado dos contadores traduzidos
- Severidade: P2. Categoria: i18n. Também em PG-24.
- Evidência: `src/components/MediaPicker.tsx:440,497,501` terminam expressões com texto JSX literal `//{...})`; traduções já incluem contador (`locales/en-US.json:334-342`: `"All ({{count}})"`).
- Impacto: botão de stickers e busca mostram algo como `All (12) //12)` em todos os idiomas.
- Correção: remover texto literal após as expressões, deixando só `t(...)`; adicionar teste de renderização.
- Complexidade: simples. Arquivos: `src/components/MediaPicker.tsx`.

### UI-15: Feedback de cópia/encaminhamento afirma sucesso mesmo quando clipboard nega
- Severidade: P2. Categoria: reliability.
- Evidência: `src/utils/clipboard.ts:8-47` retorna boolean (execCommand pode retornar false), chamadores ignoram e mostram toast de sucesso em `src/panel.tsx:4449-4450,4474-4476,4814-4815,4865-4867`.
- Impacto: usuário não encontra texto embora UI diga "Copiado"; encaminhar grava share pendente antes de confirmar cópia.
- Correção: checar boolean e mostrar toast de erro em falha nos dois caminhos.
- Complexidade: simples. Arquivos: `src/panel.tsx`, `src/utils/clipboard.ts`.

### UI-16: Pickers de emoji/stickers renderizam catálogo inteiro sem virtualização
- Severidade: P2. Categoria: performance. Também em PG-16.
- Evidência: `src/components/MediaPicker.tsx:560-591` renderiza todas as categorias (centenas de itens de `src/data/emojis.ts:38-545`) e `:700-737` todos os stickers; `src/components/ReactionPicker.tsx:406-437` repete; bandeiras viram `<img>` para CDN Twemoji (`src/data/emojis.ts:30-36`).
- Impacto: abrir picker cria centenas de nós e requisições SVG; rolagem/busca disputam com render inicial.
- Correção: renderizar só categoria ativa ou virtualizar/observador de interseção; `content-visibility: auto` como mitigação imediata.
- Complexidade: complexa. Arquivos: `src/components/MediaPicker.tsx`, `src/components/ReactionPicker.tsx`, `src/data/emojis.ts`.

### UI-17: Alvos clicáveis que não são botões e ações de hover invisíveis ao teclado
- Severidade: P2. Categoria: accessibility.
- Evidência: miniaturas são `img`/`div` com `onClick` sem teclado (`src/panel.tsx:181-189,217,263,319-327`), citação é `div` clicável (`src/components/QuotedMessage.tsx:92-96`), header abre participantes via `onClick` de div (`src/panel.tsx:2939-2959`); botões de reação/opções com `opacity: 0` + `pointerEvents: none` fora do hover (`:3309-3315,3404-3412,3769-3775,3985-3991`) continuam focáveis invisíveis.
- Impacto: teclado não amplia mídia, não navega para citação nem abre membros do grupo; foco cai em botões invisíveis.
- Correção: usar `<button>`/`role="button"`+`tabIndex`+Enter/Space nas thumbs e citação; revelar botões em `:focus-visible`/`:focus-within`.
- Complexidade: complexa. Arquivos: `src/panel.tsx`, `src/components/QuotedMessage.tsx`.

### UI-18: Previews, painel de IA e menus sem gestão de foco/semântica completa
- Severidade: P2. Categoria: accessibility. Observação: `MessageAiPanel` é arquivo local não commitado; aplicar partes em `MonitoringDropdown`, `ReactionPicker`, `panel.tsx` na base.
- Evidência: `MessageAiPanel` declara `role="dialog"` (`src/components/MessageAiPanel.tsx:144`) mas não move/devolve foco (`:108-130`); previews `absolute inset-0` sem role/foco (`src/panel.tsx:479,2891`); zoom só responde a wheel/mouse (`:414-469`); dropdown de monitoramento sem `aria-expanded`/`aria-haspopup` nem Escape/clique fora (`src/components/MonitoringDropdown.tsx:14-22,72-131`); botões de categoria com só `title` (`src/components/ReactionPicker.tsx:314-331`); vários `focus:outline-none` sem substituto visível (`src/components/ConversationListItem.tsx:155`, `src/panel.tsx:983`).
- Impacto: leitor de tela/teclado não percebem abertura/fechamento, não alcançam zoom e perdem foco.
- Correção: focar primeiro elemento/restaurar ao fechar, zoom por teclado, `aria-expanded`/`aria-haspopup` e Escape/clique fora nos menus, anéis de foco visíveis.
- Complexidade: complexa. Arquivos: `src/components/MessageAiPanel.tsx`, `src/components/MonitoringDropdown.tsx`, `src/components/ReactionPicker.tsx`, `src/components/ConversationListItem.tsx`, `src/panel.tsx`.

### UI-19: Textos visíveis hardcoded em pt-BR fora das chaves de tradução
- Severidade: P2. Categoria: i18n. Também em PG-18.
- Evidência: exemplos em `src/panel.tsx:217,263,309,540,2941,2974-3002,3191,3245,3314,3794-3795,4276-4328,4405,4531,4770,5032`; `src/components/ReactionPicker.tsx:257-258,289,343-347,380`; títulos de status `src/components/MessageStatusIcon.tsx:29,53,76,99`; fallbacks de citação `src/components/QuotedMessage.tsx:72-81`; categorias e "Recentes" em `src/data/emojis.ts:41,201`/`src/components/MediaPicker.tsx:534`.
- Impacto: em en/es/fr/it/de a UI mistura português cru em títulos, tooltips, aria-labels e estados vazios.
- Correção: criar chaves nos 6 locales, mantendo paridade de 388 chaves por idioma.
- Complexidade: complexa. Arquivos: `src/panel.tsx`, `src/components/*`, `src/data/emojis.ts`, `locales/*.json`.

### UI-20: Persistência inteira em `localStorage`/`sessionStorage`, sem uso de `sdk.storage`
- Severidade: P2. Categoria: maintainability. Também em PG-02.
- Evidência: nenhuma ocorrência de `sdk.storage`/`momai.storage` no escopo; persistência direta em `src/panel.tsx:1492-1505,1562-1575,2118-2129`; `src/components/MediaPicker.tsx:154-235`; `src/components/ReactionPicker.tsx:116-125`; `src/hooks/useUnreadConversations.ts:10-35`; `src/utils/recentConversations.ts:386-398`; `src/utils/historySync.ts:79-99`; share pendente `src/services/share-intent.ts:45-69` (campo `at` gravado e nunca validado na leitura).
- Impacto: viola contrato de storage da plataforma, chaves com JID/telefone legíveis por qualquer UI de extensão, share antigo prefaz draft.
- Correção: migrar preferências/listas para `momai.storage` namespaced com TTL; share transitório com TTL validado na leitura; evitar JID em texto claro quando possível.
- Complexidade: complexa. Arquivos: `src/panel.tsx`, `src/components/MediaPicker.tsx`, `src/components/ReactionPicker.tsx`, `src/hooks/useUnreadConversations.ts`, `src/services/share-intent.ts`, `src/utils/recentConversations.ts`, `src/utils/historySync.ts`.

### UI-21: Acoplamentos indevidos: import para fora da extensão e menção a outra extensão no share-intent
- Severidade: P2. Categoria: maintainability. Também em PG-01/PG-06.
- Evidência: `src/components/ContextMenu.tsx:7` importa de `../../../../momai/packages/momai-sdk/src/ContextMenu`; `src/services/share-intent.ts:2` nomeia outra extensão (`momai-biblia-sagrada`) e o contrato é `sessionStorage` + `CustomEvent` compartilhados (`:7-8`).
- Impacto: build standalone/fora do layout quebra; referência cruzada viola zero vazamento entre extensões e qualquer código same-origin pode forjar evento de share.
- Correção: importar `ContextMenu` só de `momai:sdk` (fallback já existe em `:12-15`) e tratar share pelo canal genérico do host sem nomear extensões.
- Complexidade: simples. Arquivos: `src/components/ContextMenu.tsx`, `src/services/share-intent.ts`.

### UI-22: Cores hardcoded fora dos tokens de tema
- Severidade: P3. Categoria: theme. Também em PG-19.
- Evidência: verde WhatsApp fixo em `src/panel.tsx:509,516,3010,3017`; `bg-emerald-500` em `:3110` e `src/components/ConversationListItem.tsx:165`; `text-amber-400` em `:3472`; azul de leitura fixo em `src/components/MessageStatusIcon.tsx:50-59`; `text-black` em `src/components/MonitoringDropdown.tsx:33,94`; verdes de bolha em `src/utils/chatBubble.ts:5-6` e rosa da citação em `src/utils/quoteDisplay.ts:6-8`.
- Impacto: temas customizados/monocromáticos perdem acentos semânticos e a extensão diverge dos tokens.
- Correção: mapear para tokens semânticos existentes ou novos tokens no host em vez de hex/paleta fixa (exceções de QR e bolha documentadas).
- Complexidade: complexa. Arquivos: `src/panel.tsx`, `src/components/MessageStatusIcon.tsx`, `src/components/MonitoringDropdown.tsx`, `src/components/ConversationListItem.tsx`, `src/utils/chatBubble.ts`, `src/utils/quoteDisplay.ts`.

### UI-23: Duplicação massiva entre os dois modos de renderização e componentes repetidos
- Severidade: P3. Categoria: maintainability.
- Evidência: render de mensagens duplicado em modo histórico (`src/panel.tsx:3230-3788`) e notificação (`:3883-4242`), já divergindo (key `:3279` vs `:3914`); `ContactAvatar` duplicado em `src/panel.tsx:1053-1111` e `src/components/ContactAvatar.tsx:25-103` com `getAvatarColor`/`getInitials` repetidos (`:1032-1051` vs `:4-23`); `renderCategoryIcon` duplicado em `ReactionPicker.tsx:22-95` e `MediaPicker.tsx:44-119` com divergência em `symbols`; `waHistoryStore` (`src/panel.tsx:1691`) só recebe `save` (`:2448`), nunca `load`.
- Impacto: correções de bolha precisam ser feitas duas vezes e já divergem.
- Correção: extrair `MessageBubble` único com variante `history|notification`, reutilizar avatar, remover history store morto.
- Complexidade: complexa. Arquivos: `src/panel.tsx`, `src/components/ContactAvatar.tsx`, `src/components/MediaPicker.tsx`, `src/components/ReactionPicker.tsx`.

### UI-24: Tipagem frouxa propagada pelo shim local do SDK e código morto pontual
- Severidade: P3. Categoria: maintainability. Também em PG-21/MF-23.
- Evidência: `src/types/momai-sdk.d.ts:2` declara `const sdk: any` e `any` em eventos/`react-dom` (`:72-97`); payloads `any` em `src/panel.tsx:1113,2280,5109` e `(window as any)` para token/clipboard em `:1258,1457,1747-1754`; `src/services/api.ts:6` mapeia `patch` para `post` sem consumidor; `participantContextMenu` (`src/panel.tsx:1399-1403`, renderizado em `:5025-5044`) nunca recebe `set`.
- Impacto: renomeações de campos do host passam silenciosas (bug de sufixo do UI-13 nasce de `any`); código morto engana manutenção.
- Correção: remover shim local e tipar payloads usados; apagar `patch` e menu de participante inalcançável.
- Complexidade: complexa. Arquivos: `src/types/momai-sdk.d.ts`, `src/panel.tsx`, `src/services/api.ts`, `src/hooks/usePresence.ts`.

### UI-25: Timers sem cleanup e estado obsoleto no player de áudio ao trocar `src`
- Severidade: P3. Categoria: reliability.
- Evidência: timer do toast (`src/panel.tsx:1546-1555`) nunca limpo no unmount; `scrollToMessage` agenda `setTimeout` de 1800ms sem guardar id (`:1487`); `CustomAudioPlayer` reanexa listeners ao trocar `src` (`:917-945`) mas não reseta `currentTime`, `duration`, `isPlaying` nem `playbackRate` (`:912-915`).
- Impacto: highlight some cedo, timer dispara após desmontar e player mostra duração/velocidade do áudio anterior.
- Correção: guardar/limpar ids de timer no unmount e a cada nova chamada; resetar estado do player quando `src` muda.
- Complexidade: simples. Arquivos: `src/panel.tsx`.

---

## 5. Página, share, widgets, utils e serviços (PG)

### PG-01: Import de `ContextMenu` aponta para fora do repositório da extensão
- Severidade: P1. Categoria: maintainability. Também em UI-21.
- Evidência: `src/components/ContextMenu.tsx:7` importa de `../../../../momai/packages/momai-sdk/src/ContextMenu`; fallback `sdk.ContextMenu` já existe em `:12-15`; build só declara aliases `momai:*` em `build.mjs:98-105`.
- Impacto: build isolado/CI/offline sem pasta irmã `momai` quebra; acoplamento indevido ao host.
- Correção: remover import relativo e usar só `momai:sdk` ou alias explícito no builder.
- Complexidade: simples. Arquivos: `src/components/ContextMenu.tsx`, `build.mjs`, `src/types/momai-sdk.d.ts`.

### PG-02: Persistência da UI em `localStorage`, fora do contrato `momai.storage`
- Severidade: P1. Categoria: security. Também em UI-20.
- Evidência: página persiste histórico, contatos, grupos, estatísticas, conversas apagadas, fixadas e favoritas em `localStorage` (`src/page.tsx:1208-1213,1425-1434,1493,1507,1620-1654`); widgets leem mesma chave (`src/widgets/services/widgetApi.ts:61-79`); não lidas em `src/hooks/useUnreadConversations.ts:5,31-40`; ledgers `src/utils/recentConversations.ts:384-400` e `src/utils/historySync.ts:89-101`; sem `momai.storage`/`collections`/`sessionFiles`; vários `catch {}` silenciosos (`src/page.tsx:1493,1507`).
- Impacto: dados sem TTL/erros tipados; quota vira perda silenciosa; cache velho relido; duplicação da fonte de verdade do worker.
- Correção: migrar preferências/caches pequenos para `momai.storage` com `ttlMs`, histórico/contatos via collections do worker; tratar erro de quota; migração única e limpeza de chaves antigas.
- Complexidade: complexa. Arquivos: `src/page.tsx`, `src/widgets/services/widgetApi.ts`, `src/hooks/useUnreadConversations.ts`, `src/utils/recentConversations.ts`, `src/utils/historySync.ts`, `manifest.json`.

### PG-03: Corrida no fluxo de QR entre `beginPairing`, `reconnect` e renderização
- Severidade: P1. Categoria: reliability.
- Evidência: `requestQr` tem guarda em voo (`src/page.tsx:1933-1965`), mas `beginPairing` chama sem aguardar (`:1981-2016`) e `reconnect` dispara segunda com `force: true` (`:2508-2530`); `applyQrString` (`:1915-1931`) aplica `QRCode.toDataURL` sem token de sequência, diferente de `src/components/ConnectionQrCard.tsx:140-167`.
- Impacto: dois `request_qr` concorrentes, promise antiga sobrescreve QR novo com código expirado; usuário escaneia QR morto.
- Correção: fluxo único com `{force, request}` aguardando uma chamada; impedir segunda em voo inclusive no forçado; contador de sequência em `applyQrString`.
- Complexidade: complexa. Arquivos: `src/page.tsx`, `src/services/qrRequest.ts`, `src/components/ConnectionQrCard.tsx`.

### PG-04: Desconexão não limpa avatares, fixados, favoritos, não lidas, nomes apagados e share pendente
- Severidade: P1. Categoria: security.
- Evidência: `beginPairing` limpa sessão, stats, histórico, contatos, grupos, JIDs apagados e ledger (`src/page.tsx:1996-2003`) e parte do `_stateCache` (`:1987-1995`), mas não `_stateCache.avatars` (`:1374`, preenchido `:2026-2056`), `avatarByJid` (`:1608,1801,2566`), `momai_whatsapp_pinned_jids`/`momai_whatsapp_starred_jids` (`:1620-1654`), não lidas (`src/hooks/useUnreadConversations.ts:5,35`), `momai_whatsapp_deleted_names` (`src/utils/historySync.ts:61`) nem `pendingShareText` (`src/page.tsx:1683-1685`); `disconnect` (`:2481-2504`) delega para `beginPairing`.
- Impacto: metadados da conta anterior vazam para nova conta (avatares skipados em `:2029-2036`, fixados, badges, tombstones, share antigo colado).
- Correção: rotina única de limpeza da UI listando todas as chaves/chaves em um lugar, chamada em desconexão explícita e `logged_out` remoto.
- Complexidade: simples. Arquivos: `src/page.tsx`, `src/hooks/useUnreadConversations.ts`, `src/utils/historySync.ts`, `src/services/share-intent.ts`.

### PG-05: Chamadas HTTP diretas com token possivelmente vazio, fora de `sdk.api`
- Severidade: P2. Categoria: security. Também em SEC-25.
- Evidência: `src/share.tsx:81-103,168-190,250-260` fazem `fetch` manual para `/extensions/momai-whatsapp/command` com `(window as any)?.api?.getSessionToken?.() || ''`, engolindo falhas (`.catch(() => null)`/`catch {}`); `src/services/tenorService.ts:35-50` repete; `src/utils/apiBase.ts:8-16` aceita string do host sem validar esquema/destino e tem fallback `http://127.0.0.1:8050` (`:15`); duas grafias de endpoint: `/extensions/momai-whatsapp/command` (`src/share.tsx:83`, `tenorService.ts:39`) vs `/extensions/whatsapp/command` (`src/services/qrRequest.ts:72`, `src/widgets/services/widgetApi.ts:102`).
- Impacto: requisição sem token mostra lista vazia sem distinguir sessão; token pode ir a destino remoto HTTP; duplicação de rota.
- Correção: rotear share/GIF pelo mesmo cliente de `src/services/api.ts` (`sdk.api`) com constante única de comando/token; falhar quando base/token ausentes; aceitar só loopback/HTTPS; remover fallback HTTP puro.
- Complexidade: complexa. Arquivos: `src/share.tsx`, `src/services/tenorService.ts`, `src/utils/apiBase.ts`, `src/services/api.ts`, `src/widgets/services/widgetApi.ts`.

### PG-06: Canal de share entre extensões sem expiração, sem limite de tamanho e sem validação de origem
- Severidade: P2. Categoria: security.
- Evidência: contrato em `sessionStorage` + `CustomEvent` nomeado (`src/services/share-intent.ts:2-11`); `parsePayload`/`readPendingShare` (`:19-52`) aceitam campo `at` sem comparar idade; `writePendingShare` (`:54-64`) sem limite de texto; `parseShareDetail` (`:34-43`) aceita qualquer `source`; listener na página (`src/page.tsx:1709-1718`) grava qualquer evento; consumo cola draft em `:2558-2562,2637-2641`.
- Impacto: qualquer contexto same-window planta texto no compositor; share antigo ressuscita dias depois e pode ser enviado por engano.
- Correção: validar idade máxima curta e limite de tamanho, limpar em desconexão, remover nome de outra extensão; preferir API de share do host.
- Complexidade: simples. Arquivos: `src/services/share-intent.ts`, `src/page.tsx`.

### PG-07: Mídia remota renderizada sem validação de esquema ou host
- Severidade: P2. Categoria: security.
- Evidência: `src/components/ContactAvatar.tsx:58-73` renderiza `src` sem checar esquema; `src/widgets/services/widgetApi.ts:216-231` aceita qualquer string não vazia como URL de avatar (`:228`); `src/services/tenorService.ts:51-55` devolve `data.gifs` sem validar e fallback monta URL de `item.url` (`:103-110`); `src/components/MediaPicker.tsx:639-650,709-717` usa URLs sem validar; `isDirectMediaUrl` aceita `data:`, `blob:`, `http(s)`, `file://` (`src/page.tsx:44-53`, usado em `:55-60,3621`); bandeiras de emoji usam CDN remoto (`src/data/emojis.ts:30-36`).
- Impacto: avatar/GIF/sticker de resposta pode apontar para host interno, HTTP claro ou rastreador, disparando GET involuntário no renderer; `file://` mistura arquivo local com conteúdo de mensagem.
- Correção: `isSafeMediaUrl` único (HTTPS e `data:image/...` comprovado), allowlist de hosts para avatars/GIF/Twemoji; remover `file://` de renderização; aplicar na entrada das respostas.
- Complexidade: simples. Arquivos: `src/components/ContactAvatar.tsx`, `src/widgets/services/widgetApi.ts`, `src/services/tenorService.ts`, `src/components/MediaPicker.tsx`, `src/page.tsx`, `src/data/emojis.ts`.

### PG-08: Fallback de GIFs consulta terceiro diretamente do renderer e vaza o termo de busca
- Severidade: P2. Categoria: security.
- Evidência: falha do worker em `src/services/tenorService.ts:60-62` segue para fallback direto `:64-97` enviando termo para `nekos.best` (`:96-97`), fora do canal do worker; nome do arquivo não corresponde à fonte primária (Nekos/GIPHY via worker, comentário `:26-31`).
- Impacto: termos de busca saem para terceiro sem mediação da permissão de rede/consentimento; troca silenciosa de provedor.
- Correção: remover fallback HTTP direto e manter fonte única via worker; em falha mostrar estado vazio com chave i18n; renomear serviço se mantido.
- Complexidade: simples. Arquivos: `src/services/tenorService.ts`, `src/components/MediaPicker.tsx`.

### PG-09: Share mostra vários anexos, mas envia apenas o primeiro arquivo
- Severidade: P2. Categoria: reliability.
- Evidência: validação aceita envio só com anexo (`src/share.tsx:225-228`); envio lê só `payload.files?.[0]` (`:242-248`) e monta `args.image`; UI exibe contagem plural (`:561-570`).
- Impacto: quem compartilha três arquivos acredita enviar três, mas só o primeiro segue; perda silenciosa.
- Correção: mapear todos os arquivos para parâmetros plurais (`images`/`documents`) separando por mimeType, ou remover plural da UI/bloquear seleção múltipla; teste com dois arquivos.
- Complexidade: complexa. Arquivos: `src/share.tsx`, `manifest.json`.

### PG-10: Cleanup incompleto em widget de não lidas e timers sem cancelamento
- Severidade: P2. Categoria: reliability.
- Evidência: `src/widgets/hooks/useUnreadWidget.ts:53-90` lê `cancelled` nos awaits mas cleanup `:87-89` nunca atribui `cancelled = true` (compare `useLastMessageWidget.ts:63-66`); timer de toast da página (`src/page.tsx:1663-1670`) sem limpeza no unmount; sucesso do share (`src/share.tsx:265-267`) usa `setTimeout` sem guardar id; polling/foco (`src/page.tsx:2722-2745`) chama `loadHistory`/`loadStats` sem guarda de sobreposição (`:2058-2214`).
- Impacto: respostas tardias atualizam componente desmontado; timers disparam após fechar; chamadas lentas gravam estado fora de ordem.
- Correção: `cancelled = true` no cleanup dos widgets, guardar/limpar timers de toast/share, guarda em voo/sequência em `loadHistory`, `loadStats` e widgets.
- Complexidade: simples. Arquivos: `src/widgets/hooks/useUnreadWidget.ts`, `src/page.tsx`, `src/share.tsx`.

### PG-11: `BroadcastChannel` e handler de eventos recriados por dependências voláteis
- Severidade: P2. Categoria: reliability.
- Evidência: efeito do canal em `src/page.tsx:2775-2832` depende de `avatarByJid` (`:2832`), atualizado a cada lote (`:2049`); handler de extensão (`:2834-3118`) depende de página/busca/grupos/callbacks (`:3093-3116`); reconciliação de não lidas (`:3122-3140`) depende de `unreadJids` e chama `markRead` que altera a lista.
- Impacto: cada avatar fecha/reabre canal, criando janela para perder eventos; mudanças de busca/paginação reconstroem handler principal; reconciliação repete `get_unread` em cadeia.
- Correção: criar `BroadcastChannel` uma vez e ler voláteis via refs; estabilizar handler com refs; reconciliar só com conexão/mensagens sem depender da própria lista.
- Complexidade: complexa. Arquivos: `src/page.tsx`, `src/hooks/useUnreadConversations.ts`.

### PG-12: Modal de automações e busca associada estão mortos, sem entrada na UI
- Severidade: P2. Categoria: maintainability.
- Evidência: `AutomationsModal` definido em `src/page.tsx:691-1125` e `SearchableInput` em `:1127-1206`, com helpers `:567-684`; `showAutomations` só declarado em `:1617`, sem instanciação do modal/setter; raiz do modal usa `fixed inset-0 z-[200]` (`:817`), incompatível com overlayRoot.
- Impacto: ~640 linhas inalcançáveis confundem manutenção e mascaram funcionalidade planejada.
- Correção: decidir explicitamente: remover modal/busca/helpers mortos ou religar entrada com portal correto, foco e teste. Não manter meio-termo.
- Complexidade: simples. Arquivos: `src/page.tsx`.

### PG-13: `WhatsAppView` concentra conexão, ledger, presença, automações, polling e renderização em função gigante
- Severidade: P2. Categoria: maintainability.
- Evidência: componente principal `src/page.tsx:1378-4307` inclui agrupamento de conversas (`:147-547`), máquina de conexão/QR (`:1915-2530`), polling/eventos (`:2680-3118`), presença (`:1814-1889,4031-4091`) e render (`:3157-4306`); regra pede páginas de entrada finas com estado/regras em hooks/componentes/serviços.
- Impacto: mudanças em conexão podem quebrar ledger/presença por closures; dependências de efeitos difíceis de auditar; testes precisam montar página inteira.
- Correção: extrair incrementalmente `useWhatsAppConnection`, `useConversationLedger`, `usePaginatedContacts` e componentes de listas, mantendo `WhatsAppView` como composição.
- Complexidade: complexa (refatoração ampla; pendência estrutural). Arquivos: `src/page.tsx`, `src/hooks/usePresence.ts`, `src/utils/recentConversations.ts`, `src/services/disconnectTransition.ts`, `src/services/qrRequest.ts`.

### PG-14: Polling de widgets duplicado a cada 10 segundos, sem pausa quando oculto
- Severidade: P2. Categoria: performance.
- Evidência: cadência em `src/widgets/services/widgetApi.ts:63-64`; cada widget monta intervalo próprio (`useUnreadWidget.ts:84-86`, `useLastMessageWidget.ts:60-62`); cada ciclo busca histórico com limite interno 50 (`widgetApi.ts:120-140`) além de conexão/avatares no de não lidas (`useUnreadWidget.ts:57`); sem checagem `document.hidden` (compare `src/hooks/usePresence.ts:29-31,89-104`).
- Impacto: com dois widgets visíveis, host recebe no mínimo duas buscas de histórico, stats e avatares a cada 10s mesmo oculto.
- Correção: carregamento único compartilhado com TTL curto em módulo, pausa quando `document.hidden`, priorizar sinal ao vivo (`useWidgetLiveSignal`) e intervalo maior como rede de segurança.
- Complexidade: complexa. Arquivos: `src/widgets/services/widgetApi.ts`, `src/widgets/hooks/useUnreadWidget.ts`, `src/widgets/hooks/useLastMessageWidget.ts`, `src/widgets/hooks/useWidgetLiveSignal.ts`.

### PG-15: Cache de sugestões de resposta sem limite de entradas
- Severidade: P2. Categoria: performance. Também em UI-10.
- Evidência: `createReplySuggestionCache` (`src/services/replySuggestions.ts:130-149`) usa `Map` e só remove chave expirada na leitura (`:139-142`); `set` (`:145-147`) nunca poda; chave inclui texto integral da última mensagem (`:151-156`); singleton em `src/hooks/useReplySuggestions.ts:10`.
- Impacto: crescimento sem bound em sessão longa, retendo textos para sugestões obsoletas.
- Correção: teto pequeno com FIFO/LRU (ex.: 50 entradas), podar expirados na escrita e considerar chave por conversa+timestamp/hash em vez de corpo completo.
- Complexidade: simples. Arquivos: `src/services/replySuggestions.ts`, `src/hooks/useReplySuggestions.ts`.

### PG-16: Pickers de emoji renderizam todas as categorias de uma vez
- Severidade: P2. Categoria: performance. Também em UI-16 (mesmo achado).
- Evidência: `src/components/MediaPicker.tsx:560-591` e `src/components/ReactionPicker.tsx:406-437` mapeiam todas as categorias/itens (`src/data/emojis.ts:38-545`) incluindo bandeiras com `loading="lazy"` apenas na rede.
- Impacto: abrir picker monta centenas de nós e trabalho de layout.
- Correção: `content-visibility: auto` como mitigação imediata ou render sob demanda por interseção.
- Complexidade: simples. Arquivos: `src/components/MediaPicker.tsx`, `src/components/ReactionPicker.tsx`, `src/data/emojis.ts`.

### PG-17: Superfície de share inteira em português, sem `useI18n`
- Severidade: P2. Categoria: i18n.
- Evidência: `src/share.tsx:1-14` não importa i18n; literais em erros (`:222,226,235,269,272`), estados (`:284-285,298,323`), busca (`:463`), anexos (`:565-567`) e ações (`:587,608,613`).
- Impacto: usuários em en-US/es/fr/it/de recebem compartilhar inteiro em pt-BR.
- Correção: adicionar chaves `share.*` nos 6 locales e usar `useI18n` em `src/share.tsx`, incluindo placeholders, botões e erros.
- Complexidade: simples. Arquivos: `src/share.tsx`, `locales/*.json` (6).

### PG-18: Textos literais restantes em página, seletor de reações, categorias de emoji e erros de widget
- Severidade: P2. Categoria: i18n. Também em UI-19.
- Evidência: toasts fixos em PT em `src/page.tsx:4139,4192,4207,4228-4232,4272-4276,4291`; `src/components/ReactionPicker.tsx` sem `useI18n` com literais `:257-258,289,314,343,347,380`; `src/components/MediaPicker.tsx:534` exibe `Recentes` literal apesar de chave em `:308`; nomes de categoria em PT em `src/data/emojis.ts:41,201,268,334,377,420,464,506` (exibidos em `MediaPicker.tsx:566` e `ReactionPicker.tsx:412`); widgets exibem `Load failed.` em `src/widgets/hooks/useUnreadWidget.ts:79` e `useLastMessageWidget.ts:53` e propagam `err.message` cru.
- Impacto: mistura de idiomas; erro técnico pode vazar detalhe interno na Home.
- Correção: criar chaves para toasts/reações/categorias/erro de widget nos 6 locales; widgets logam detalhe e exibem mensagem genérica traduzida; categorias por id/key.
- Complexidade: simples. Arquivos: `src/page.tsx`, `src/components/ReactionPicker.tsx`, `src/components/MediaPicker.tsx`, `src/data/emojis.ts`, `src/widgets/hooks/useUnreadWidget.ts`, `src/widgets/hooks/useLastMessageWidget.ts`, `locales/*.json`.

### PG-19: Cores e classes de paleta hardcoded fora dos tokens semânticos
- Severidade: P2. Categoria: theme. Também em UI-22.
- Evidência: exemplos na página: botão desconectar com `border-red-500`/`bg-red-500`/`text-red-400` (`src/page.tsx:3481`); botão QR `bg-emerald-600`/sombra verde (`:3540`); status `bg-green-400`/`bg-amber-400`/`bg-red-400` (`:3573-3576`); bloco de estilos com `rgba(0,0,0,...)` e `#16a34a` (`:3166-3191`); share `#25D366` (`src/share.tsx:300,346,359,367,395` e inline `:601`); widgets `bg-white/5` (`src/widgets/last-message.tsx:42`, `src/share.tsx:517`).
- Impacto: temas claros/monocromáticos/acento diferente destoam e perdem contraste; verde fixo ignora acento do host.
- Correção: substituir por tokens semânticos existentes (`bg-accent`, `text-error`, `bg-error/10`, sucesso) ou adicionar tokens a todos os temas; excluir exceções documentadas de QR e balão.
- Complexidade: simples. Arquivos: `src/page.tsx`, `src/share.tsx`, `src/widgets/last-message.tsx`, `src/panel.tsx`, `src/components/ConversationListItem.tsx`, `src/components/MessageStatusIcon.tsx`, `src/components/MonitoringDropdown.tsx`, `src/utils/chatBubble.ts`, `src/utils/quoteDisplay.ts`.

### PG-20: Sticker clicável por `div` não operável por teclado
- Severidade: P2. Categoria: accessibility.
- Evidência: cada sticker é `div` com `onClick` (`src/components/MediaPicker.tsx:703-716`), sem `role`/`tabIndex`/teclado, com botão de favorito aninhado (`:719-734`); emojis/GIFs são `<button>` (`:506-523,619-652`); contêiner do reaction picker sem semântica de diálogo (`src/components/ReactionPicker.tsx:216-228`) e botão expandir sem `aria-expanded` (`:251-259`).
- Impacto: teclado não envia sticker; leitores não anunciam seletor como diálogo nem estado expandido.
- Correção: sticker como `<button type="button">` com favorito em irmão posicionado; `role="dialog"`+`aria-label` no picker e `aria-expanded` no alternador; preservar Escape existente (`MediaPicker.tsx:166-172`, `ReactionPicker.tsx:168-172`).
- Complexidade: simples. Arquivos: `src/components/MediaPicker.tsx`, `src/components/ReactionPicker.tsx`.

### PG-21: Tipagem estrutural com `any` na declaração do SDK e em pontos centrais
- Severidade: P2. Categoria: maintainability. Também em UI-24/MF-23.
- Evidência: `src/types/momai-sdk.d.ts:1-3` tipa SDK inteiro com `any`, `:94-98` `react-dom` como `any`, `:100-102` `Window.api` como `any`; `replyJid` usado com cast repetido porque `Message` (`src/page.tsx:77-97`) não declara (`:284,463,523`); `useRef<any>` de toast (`:1663`), `presencePolicy` `any` (`:1814-1822`), evento de extensão `any` (`:2836`); `src/share.tsx:22` índice `[key: string]: any` e args `Record<string, any>` (`:237`); `src/services/sdkSurfaces.ts:5-10` retorna `{ llm: any; api: any }`.
- Impacto: erros de contrato entre UI, worker e host não são detectados pelo typecheck; mudanças de payload viram falhas silenciosas.
- Correção: declarar `replyJid` em `Message` e correlatos, tipar presença/toast/evento com uniões mínimas por `eventType`, substituir `any` global do SDK por interfaces das superfícies usadas, `unknown` com narrowing nas fronteiras.
- Complexidade: complexa. Arquivos: `src/types/momai-sdk.d.ts`, `src/page.tsx`, `src/share.tsx`, `src/services/sdkSurfaces.ts`, `src/widgets/services/widgetApi.ts`.

### PG-22: `useI18n` ignora a fonte de locale prometida e duplica resolução nos widgets
- Severidade: P2. Categoria: reliability.
- Evidência: `src/hooks/useI18n.ts:5` promete sincronizar via `sdk.i18n.getLocale()`, importa `sdk` na linha 9, mas lê só `window.__MOMAI_LOCALE__`/`localStorage` (`:56-64,66-90`); normalização aceita `en`→`en-US` (`:29-42`); `translateWidget` em `src/widgets/unreadCustomization.ts:24-44` repete leitura global, exige match exato (`:30`) e trata `en` como pt-BR; constante de customização calcula título/rótulo uma vez na carga (`:59-71`) e não reage à troca de locale.
- Impacto: se host mudar persistência de locale, extensão trava em pt-BR apesar do comentário; painel do widget pode ficar em idioma diferente.
- Correção: usar API de i18n do SDK como fonte primária com globais como fallback; normalizador único; customização avaliada no uso, não congelada; remover import morto se fallback mantido.
- Complexidade: simples. Arquivos: `src/hooks/useI18n.ts`, `src/widgets/unreadCustomization.ts`.

### PG-23: Seletor de reações portalizado direto no `document.body`, sem tentar raiz de overlay do host
- Severidade: P3. Categoria: reliability.
- Evidência: `src/components/ReactionPicker.tsx:446` retorna `createPortal(content, document.body)` incondicional; conteúdo `fixed` com `z-[9999]` (`:216-228`); nenhuma tentativa de `sdk.ui.overlayRoot()` no escopo.
- Impacto: popup fora da árvore isolada, dependente de coordenadas de viewport; posição pode dessincronizar se host transformar/escalar overlays.
- Correção: resolver `sdk.ui.overlayRoot()` na abertura e usar `document.body` só se nulo; recalcular posição relativa à raiz; testar raiz presente/ausente.
- Complexidade: complexa. Arquivos: `src/components/ReactionPicker.tsx`.

### PG-24: MediaPicker renderiza barras e contagem duplicadas após textos traduzidos
- Severidade: P3. Categoria: reliability. Também em UI-14.
- Evidência: `src/components/MediaPicker.tsx:440` chamada traduzida com `count` seguida de texto literal `//` e nova contagem; mesmo padrão em `:497,501`; tradução `all_stickers` já inclui `({{count}})` (ex.: `locales/pt-BR.json:334`).
- Impacto: aba de stickers e busca de emoji exibem `//n)` e contagem repetida em todas as locales.
- Correção: remover trechos literais após expressões; revisar os três pontos e adicionar teste de renderização.
- Complexidade: simples. Arquivos: `src/components/MediaPicker.tsx`.

### PG-25: Linkify abre o mesmo destino duas vezes e duplica regex de URL
- Severidade: P3. Categoria: reliability.
- Evidência: `src/utils/linkify.tsx:3` define `URL_PATTERN`, mas split na linha 13 usa outra regex literal equivalente; link já é âncora `target="_blank"` + `rel="noopener noreferrer"` (`:24-28`); clique `:29-35` só faz `stopPropagation` sem `preventDefault` e ainda chama `window.open(href, '_blank')` (`:32-34`).
- Impacto: dependendo do handler de `_blank` do host, abre duas janelas ou janela e navegação concorrente; regex duplicada pode divergir.
- Correção: um único mecanismo de abertura (preventDefault+window.open controlado ou só âncora) e derivar regex de split de fonte única.
- Complexidade: simples. Arquivos: `src/utils/linkify.tsx`.

---

## 6. Testes, build, CI, dependências e higiene (TS)

### TS-01: ZIP de CI e packager local omitem `presence-privacy.ts` exigido pelo worker
- Severidade: P0. Categoria: build. Também em RT-01 (ver RT-01).
- Evidência: `background-worker.ts:157-168` exige `./presence-privacy.ts`; `.github/workflows/release.yml:103-117` e `scripts/package-extension.mjs:27-41` omitem.
- Impacto: extensão instalada do release quebra na inicialização do worker.
- Correção: incluir nas duas listas, derivar runtime de fonte única e smoke test do ZIP.
- Complexidade: simples. Arquivos: `.github/workflows/release.yml`, `scripts/package-extension.mjs`.

### TS-02: `pnpm typecheck` e `pnpm test` quebrados com `ERR_PNPM_VERIFY_DEPS_BEFORE_RUN` no pnpm atual
- Severidade: P0. Categoria: deps.
- Evidência: saída verificada com pnpm 12.29.0: `installing would drop "pnpm.overrides", "pnpm.patchedDependencies" from the lockfile, because the "pnpm" field in package.json is no longer read by pnpm`; `package.json:20-28` mantém `pnpm.overrides`/`pnpm.patchedDependencies`; `pnpm-workspace.yaml:1-2` só tem `patchedDependencies`, sem `overrides`; lockfile registra os dois em `pnpm-lock.yaml:7-14`.
- Impacto: comandos primários falham antes de rodar verificação; `pnpm install` descuidado pode remover overrides de segurança (axios/follow-redirects); CI mascara por usar pnpm 10 (`release.yml:47-49`).
- Correção: mover `overrides` para `pnpm-workspace.yaml` como campo topo, remover campo `pnpm` do `package.json`, fixar `packageManager` e alinhar pnpm no CI; regenerar lockfile e atualizar `tests/baileys-patch.test.ts:11-13`.
- Complexidade: simples. Arquivos: `package.json`, `pnpm-workspace.yaml`, `pnpm-lock.yaml`, `.github/workflows/release.yml`, `tests/baileys-patch.test.ts`.

### TS-03: Três packagers divergentes produzem artefatos diferentes
- Severidade: P1. Categoria: build.
- Evidência: `package.json:12` aponta para `node ../package-extension.mjs` (packager genérico fora do repo); `scripts/package-extension.mjs:19-23,60` é segundo packager local que roda `node build.mjs`, `pnpm prune --prod` no próprio diretório e `pnpm install` (muta `node_modules` do dev); `release.yml:62-125` é terceiro inline com lista própria. Packager genérico copia quase tudo não ignorado (inclui LICENSE/READMEs/AUTOMATION/patches/runtime-shim), instala com `--no-frozen-lockfile` (`../package-extension.mjs:197`), copia `pkgJson.pnpm` (`:183`).
- Impacto: zip local/script/release divergem; resultado não reproduzível; depuração ambígua.
- Correção: único packager versionado no repo, chamado por script `package` e CI, staging temporário, `install --frozen-lockfile --prod` com `node-linker=hoisted`, lista validada contra manifesto/requires; remover ou delegar o local.
- Complexidade: complexa. Arquivos: `package.json`, `scripts/package-extension.mjs`, `.github/workflows/release.yml`, `../package-extension.mjs` (fora do repo).

### TS-04: `background-worker.ts` (6.815 linhas) nunca é executado pelos testes; cobertura inexistente
- Severidade: P1. Categoria: tests.
- Evidência: `tests/automation-contract.test.ts:8` só lê o worker como texto; nenhum teste importa/executa worker (conexão, envio, credenciais, ciclo de vida); `vitest.config.ts:10-21` sem `coverage`; sem script `coverage` nem `@vitest/coverage-*` (`package.json:9-15,29-38`).
- Impacto: lógica central pode regredir sem teste falhar; suíte cobre UI e utilidades puras.
- Correção: teste de integração carregando grafo do worker com Baileys/storage mockados (handlers principais); configurar coverage V8 com thresholds para `worker-utils.ts`/`presence-privacy.ts` no CI.
- Complexidade: complexa. Arquivos: `background-worker.ts`, `vitest.config.ts`, `package.json`, `tests/`.

### TS-05: Artefato de release sai sem minificação e com sourcemaps completos
- Severidade: P1. Categoria: build. Também em SEC-24.
- Evidência: `build.mjs:87-88` ativa `minify` só com `NODE_ENV=production` e deixa `sourcemap: true` sempre; nenhum caminho de pacote define `NODE_ENV` (`scripts/package-extension.mjs:19`, `release.yml:82`); `dist/` atual soma 1.757.033 bytes JS e 3.059.138 bytes `.js.map` (~64% sourcemap).
- Impacto: zip maior, parsing lento e código-fonte/comentários expostos no artefato.
- Correção: `NODE_ENV=production` nos passos de pacote/CI (ou inverter default), desligar sourcemap no release ou excluir `*.map`.
- Complexidade: simples. Arquivos: `build.mjs`, `scripts/package-extension.mjs`, `.github/workflows/release.yml`.

### TS-06: Testes estão fora do typecheck; erros de tipo em teste nunca são detectados
- Severidade: P1. Categoria: typing.
- Evidência: `tsconfig.json:27` inclui só `src/**/*` + `runtime-shim.d.ts`; `tsconfig.runtime.json:15-24` só runtime; nenhum inclui `tests/**`, stubs ou `vitest.config.ts`; script `typecheck` (`package.json:13`) roda só essas duas configs; testes usam `as any` pesado (`tests/tool-contract.test.ts:5,9,13`).
- Impacto: drift de tipos/mocks/imports em teste só aparece como falha obscura de runtime do vitest.
- Correção: criar `tsconfig.tests.json` incluindo `tests/**/*`, `vitest.config.ts` e stubs com `strict: true`; adicionar ao `typecheck` e CI.
- Complexidade: simples. Arquivos: `tsconfig.json`, `tsconfig.runtime.json`, `package.json`, novo `tsconfig.tests.json`.

### TS-07: Typecheck de runtime é apenas fumaça: `strict: false` + shim todo em `any`, sem `@types/node`
- Severidade: P2. Categoria: typing.
- Evidência: `tsconfig.runtime.json:7-8` tem `strict: false` e `noImplicitAny: false`; `runtime-shim.d.ts:5-28` declara `require(id): any`, `Buffer: any`, `console: any`, `process` com índice `[key: string]: any` (`:17`); `@types/node` ausente de `devDependencies` (`package.json:29-38`); contagem `: any`/`as any`: `background-worker.ts` 107, `src/panel.tsx` 57, `src/page.tsx` 23, `worker-utils.ts` 22.
- Impacto: typecheck de runtime aprova quase qualquer erro nas ~9.137 linhas de worker+utils; shim vira curinga.
- Correção: adicionar `@types/node` devDependency, reduzir shim ao mínimo, ligar `strict: true` corrigindo por arquivo começando por `worker-utils.ts`/`presence-privacy.ts`.
- Complexidade: complexa. Arquivos: `tsconfig.runtime.json`, `runtime-shim.d.ts`, `package.json`, `background-worker.ts`, `worker-utils.ts`.

### TS-08: Nenhuma verificação pós-build do artefato (entradas do manifesto × arquivos gerados × requires)
- Severidade: P2. Categoria: build.
- Evidência: `build.mjs:22-28` procura `src/widgets/<id>.tsx|ts` e apenas não gera entrada se ausente (sem erro); `:32-35` sai 0 sem entries; `release.yml:78-125` vai de build direto a prune/zip sem conferência; validador `checkExtensionSkill` do packager genérico (`../package-extension.mjs:275`) só roda no CLI `all` (`:355`), não em extensão única (`:346-349`).
- Impacto: manifesto apontando para `dist/widget-*.js` inexistente ou require interno sem arquivo (como TS-01) só é descoberto pelo usuário.
- Correção: falhar build se entrada declarada (`ui.page/panel/share/widgets[].entry`, `backgroundScript`) não tiver fonte ou require interno sem arquivo; CI confere todo `entry` do manifesto no zip.
- Complexidade: simples. Arquivos: `build.mjs`, `.github/workflows/release.yml`, `scripts/package-extension.mjs`, `manifest.json`.

### TS-09: Build depende de checkout irmão/não pinado do monorepo MomAI
- Severidade: P2. Categoria: build.
- Evidência: `build.mjs:64-76` procura fonte do renderer em três caminhos relativos e sai 1 se não achar; aliases `:97-105`. CI `release.yml:26-31` faz checkout de `WesleyQDev/MomAI` sem `ref` (branch default móvel) com `secrets.MOMAI_PAT` e copia extensão para dentro (`:33-39`).
- Impacto: build não hermético nem reproduzível; mudança no `main` do MomAI quebra/alterar bundle sem mudança neste repo; typecheck depende do layout local.
- Correção: pinar checkout do MomAI por `ref` (tag/SHA) no release; idealmente desacoplar build usando só contratos estáveis (`momai:sdk`/`momai:events` locais).
- Complexidade: complexa. Arquivos: `build.mjs`, `.github/workflows/release.yml`.

### TS-10: `tsconfig.json` aponta para arquivos do host enquanto tipos ambientes declaram os mesmos módulos
- Severidade: P2. Categoria: typing.
- Evidência: `tsconfig.json:18-24` mapeia `momai:registry`, `momai:events`, `momai:api`, `momai:constants`, `momai:text`, `momai:tts-service` para `../../momai/apps/momai/src/renderer/src/...`; `src/types/momai-sdk.d.ts:72-84` declara ambientes para `momai:events`/`momai:image-viewer` e `:94-98` `react-dom` como `any`; no layout de CI (`apps/momai/scripts/skills/packaged/whatsapp`) o caminho não resolve igual (`build.mjs:21-25` reconhece divergência).
- Impacto: typecheck difere entre máquina e CI; `momai:events` como `any` anula tipagem de eventos.
- Correção: remover paths para host e depender só de declarações ambientes locais tipadas (usar `@types/react-dom`), tipar `ExtensionEvent`.
- Complexidade: simples. Arquivos: `tsconfig.json`, `src/types/momai-sdk.d.ts`, `package.json`.

### TS-11: Sem CI em push/PR: typecheck e testes só rodam na tag de release
- Severidade: P2. Categoria: ci.
- Evidência: só existem workflows disparados por tag: `release.yml:3-7` (`push.tags v*` + `workflow_dispatch`) e `validate-release-tag.yml:2-5`; `release.yml:71-76` é único lugar que roda `pnpm typecheck`/`pnpm test`, já no caminho de publicação.
- Impacto: quebras como TS-02 e regressões descobertas tarde com tag criada; PR sem gate automático.
- Correção: criar `.github/workflows/ci.yml` em `push`/`pull_request` com `install --frozen-lockfile`, os três typechecks, suíte completa e smoke de build+listagem do zip; `release.yml` depende do mesmo conjunto.
- Complexidade: simples. Arquivos: novo `.github/workflows/ci.yml`, `.github/workflows/release.yml`.

### TS-12: Validação de versão da tag é workflow separado e paralelo, sem poder de barrar release
- Severidade: P2. Categoria: ci.
- Evidência: `validate-release-tag.yml:20-29` compara tag × `manifest.json` × `package.json` e sai 1 em divergência, mas é workflow independente; `release.yml:136-144` cria GitHub Release quando ref é tag sem `needs`; ambos disparam no mesmo push de tag (`release.yml:4-6`, `validate-release-tag.yml:3-5`).
- Impacto: tag com versão divergente pode publicar release independentemente da falha.
- Correção: transformar checagem de tag em job inicial do `release.yml` com `needs` nos seguintes.
- Complexidade: simples. Arquivos: `.github/workflows/release.yml`, `.github/workflows/validate-release-tag.yml`.

### TS-13: `react`/`react-dom` existem só como peerDependencies, materializados por `autoInstallPeers` implícito
- Severidade: P2. Categoria: deps.
- Evidência: `package.json:39-42` declara só peerDependencies para react/react-dom; `devDependencies` (`:29-38`) não inclui nenhum nem `@types/react-dom`; `vitest.config.ts:14-15` aliasa `./node_modules/react`/`react-dom`; lockfile tem ambos resolvidos (`pnpm-lock.yaml:26-31`) sob `settings.autoInstallPeers: true` (`:4`), configuração não declarada no repo (`pnpm-workspace.yaml` sem chave; sem `.npmrc` versionado).
- Impacto: install com `autoInstallPeers=false` deixa testes/build sem react resolvível com erro confuso.
- Correção: declarar `react`, `react-dom`, `@types/react-dom` em devDependencies alinhados em `^19`; registrar `autoInstallPeers` explicitamente se desejado.
- Complexidade: simples. Arquivos: `package.json`, `pnpm-workspace.yaml`, `pnpm-lock.yaml`, `vitest.config.ts`.

### TS-14: Licença contraditória: `package.json` diz MIT, `LICENSE` é proprietária, e zip de release não inclui licença
- Severidade: P2. Categoria: repo-hygiene.
- Evidência: `package.json:7` declara `"license": "MIT"`; `LICENSE:1,4-5,34-43` é "PROPRIETARY SOFTWARE LICENSE AGREEMENT / Free Use - All Rights Reserved" com proibição de cópia/distribuição; listas de itens de `release.yml:103-117` e `scripts/package-extension.mjs:27-41` não incluem `LICENSE` (packager genérico inclui).
- Impacto: sinais legais opostos a consumidores/scanners; artefato oficial vai sem texto legal definido no repo.
- Correção: escolher regime único: se proprietária, usar `"license": "UNLICENSED"`; se MIT, trocar `LICENSE`; incluir `LICENSE` em todas as listas de pacote.
- Complexidade: simples. Arquivos: `package.json`, `LICENSE`, `.github/workflows/release.yml`, `scripts/package-extension.mjs`.

### TS-15: Testes usam `contains` em texto-fonte e harness de painel duplicado com avisos de `act(...)`
- Severidade: P2. Categoria: tests.
- Evidência: `tests/automation-contract.test.ts:8,13,20` lê `background-worker.ts`/`AUTOMATION.md` como texto e afirma strings; `tests/baileys-patch.test.ts:18-19,27-28` afirma `lock.toContain('patch_hash=')` e trechos do patch sem exercitar Baileys instalado; 8 arquivos `tests/panel-*.tsx` repetem boilerplate `sdkMocks`/`flush`/setup (11 `vi.mock` no conjunto); vitest emite dezenas de `The current testing environment is not configured to support act(...)`; `vitest.config.ts:10-21` sem `setupFiles` e cada teste liga `IS_REACT_ACT_ENVIRONMENT` por conta própria.
- Impacto: testes de contrato passam com comportamento quebrado; fixtures duplicadas divergem; ruído de `act` mascara avisos reais.
- Correção: extrair setup compartilhado (`tests/setup.ts` com `IS_REACT_ACT_ENVIRONMENT` e `tests/helpers/panel.tsx` com mocks de `momai:sdk`); trocar ao menos contrato de automação/patch por asserções comportamentais sobre mocks/funções exportadas.
- Complexidade: simples. Arquivos: `tests/automation-contract.test.ts`, `tests/baileys-patch.test.ts`, `tests/panel-*.tsx`, `vitest.config.ts`.

### TS-16: Árvore suja com feature não commitada sob a mesma versão 0.16.0: zip local diferente do zip de CI
- Severidade: P2. Categoria: repo-hygiene.
- Evidência: `git status --porcelain` = 26 entradas (17 modificados, 9 untracked) sobre `b2c8ff28`; untracked incluem feature nova (`src/components/MessageAiPanel.tsx`, `src/hooks/useMessageAi.ts`, `src/services/messageAi.ts`, `src/services/sdkSurfaces.ts`, `src/utils/textDiff.ts` e 4 testes); versões seguem 0.16.0 em `package.json:3`/`manifest.json:4`.
- Impacto: packager local por filesystem inclui untracked; zip do checkout limpo da CI não; mesma versão com conteúdos diferentes.
- Correção: commitar/isolar a feature antes de empacotar; packager/CI deve recusar árvore suja e versão deve incrementar quando conteúdo muda. (Pendência de trabalho local, preservado pela auditoria.)
- Complexidade: simples. Arquivos: `src/components/MessageAiPanel.tsx`, `src/services/messageAi.ts`, `manifest.json`, `package.json`, scripts de pacote.

### TS-17: Monolitos estruturais, manifesto com dupla fonte de locales e nenhum registro de dívida técnica
- Severidade: P2. Categoria: repo-hygiene.
- Evidência: `background-worker.ts` 288.838 bytes/6.815 linhas; `worker-utils.ts` 90.030/2.321; `src/panel.tsx` 233.598/4.976; `src/page.tsx` 172.147/4.096; `manifest.json` 46.195/1.432; 4 maiores somam 18.208 linhas; manifesto carrega descrições localizadas embutidas (`manifest.json:17-474`) e arquivos `locales/*.json` como segunda fonte; deriva verificada: bloco en-US lista `send_voice_note` (`:116-119`), bloco es não (`:179-208`); nenhum `TECHNICAL_DEBT`/relatório versionado.
- Impacto: mudanças em worker/painel concentram risco/conflito; locales do manifesto divergem entre si e dos arquivos; dívida estrutural sem dono/ordem.
- Correção: gerar blocos `locales` do manifesto de `locales/*.json` com teste de igualdade; criar `TECHNICAL_DEBT.md` curto (este arquivo); fatiar worker/utils/panel por domínio atrás de contrato estável. (Refatoração ampla: pendência estrutural; a geração de locales do manifesto pode ser tratada em T08.)
- Complexidade: complexa. Arquivos: `background-worker.ts`, `worker-utils.ts`, `src/panel.tsx`, `src/page.tsx`, `manifest.json`, `locales/*.json`.

### TS-18: `build.mjs` nunca limpa `dist/`; bundle renomeado continua indo para o zip
- Severidade: P3. Categoria: build.
- Evidência: `build.mjs:37` só faz `mkdirSync(dist, {recursive:true})`, sem remoção prévia; zip copia `dist` inteiro (`release.yml:114`, `scripts/package-extension.mjs:38`); hoje `dist` tem só os 5 alvos do manifesto; `dist/` fora do git (`.gitignore:2`; `git ls-files dist` vazio).
- Impacto: ao renomear/remover entrada, JS antigo continua distribuído e pode ser carregado por cache.
- Correção: remover `dist/` no início do build após validar manifesto e opcionalmente falhar se sobrar arquivo não declarado.
- Complexidade: simples. Arquivos: `build.mjs`.

### TS-19: Dependências com ranges largos/envelhecidas e entradas `deprecated` no lockfile
- Severidade: P3. Categoria: deps.
- Evidência: `package.json:37` fixa `vitest ^2.1.9` (lock 2.1.9, `pnpm-lock.yaml:54-56`) ao lado de `happy-dom ^20.14.5` (`:45-47`); `esbuild ^0.24.0` direto (`:42-44`) coexiste com `@esbuild/*@0.21.5` transitivo (`:73-76`); `pino ^8.0.0` resolve 8.21.0 (`:23-25`) e vai ao zip sem lockfile congelado; lockfile tem 4 entradas `deprecated:` (`:754,831,1028,1640`, incluindo `uuid@10 and below is no longer supported`).
- Impacto: resolução em staging pode derivar minor/patch silenciosamente; avisos de depreciação acumulam e futuras majors exigem migração em lote.
- Correção: rodar `pnpm audit` e atualizar vitest/esbuild/pino em PR próprio com suíte verde; trocar install de staging para `--frozen-lockfile` (após TS-02).
- Complexidade: complexa. Arquivos: `package.json`, `pnpm-lock.yaml`.

### TS-20: Hardening de CI ausente: actions por tag mutável, sem `permissions`, sem timeouts
- Severidade: P3. Categoria: ci.
- Evidência: actions só por major: `actions/checkout@v4` (`release.yml:17,27`), `actions/setup-node@v4` (`:42`), `pnpm/action-setup@v4` (`:47`), `actions/upload-artifact@v4` (`:129`), `softprops/action-gh-release@v2` (`:138`); `validate-release-tag.yml:7-9` sem `permissions`; nenhum workflow define `timeout-minutes`/`concurrency`; `release.yml:9-10` concede `contents: write` no topo também para `workflow_dispatch`.
- Impacto: supply-chain frágil, token com permissão além do necessário na validação e execuções penduradas sem teto.
- Correção: pinar actions por SHA (com comentário de versão), `permissions: contents: read` no validador, `contents: write` só no job de release, `timeout-minutes` e `concurrency`.
- Complexidade: simples. Arquivos: `.github/workflows/release.yml`, `.github/workflows/validate-release-tag.yml`.

### TS-21: `.gitignore` cobre dados de sessão conhecidos, mas deixa variantes de fora
- Severidade: P3. Categoria: repo-hygiene.
- Evidência: `.gitignore:1-15` ignora `baileys-auth/`, `chat_history-*.json`, `wa_contacts-*.json`, `message_cache_*.json`, `worker.lock`, `*.zip` e só `.env` exato (`:5`); faltam `.env.*`, `coverage/` e `extension.db`/`-wal`/`-shm` declarado em `manifest.json:1393`; hoje não há vazamento versionado (`git ls-files` sem dist/zip/map/env).
- Impacto: arquivo de sessão com nome levemente diferente ou `.env.local` pode ser commitado junto com credenciais.
- Correção: ampliar padrões para `.env.*` (manter `.env.example` com `!.env.example`), `*.db`, `*.db-wal`, `*.db-shm`, `coverage/`.
- Complexidade: simples. Arquivos: `.gitignore`.

### TS-22: Sem lint/formatador, sem `.nvmrc`/`.npmrc` versionados e sem seção de desenvolvimento no README
- Severidade: P3. Categoria: repo-hygiene.
- Evidência: scripts só build/watch/package/typecheck/test (`package.json:9-15`); nenhum `lint`/`format`, config ESLint/Prettier/Biome, `.editorconfig`, `.nvmrc` ou `.npmrc` versionado; Node do CI é 22 (`release.yml:44`) e local 24.14.0, sem `engines` (`package.json:1-43`); `README.md:1-37` voltado ao usuário final sem instruções de setup/typecheck/teste/pacote.
- Impacto: cada máquina reproduz Node/pnpm de um jeito (TS-02 passou despercebido); estilo e erros comuns dependem de revisão manual.
- Correção: adicionar `engines` + `.nvmrc`, `.npmrc` mínimo se houver settings, script `lint` com config do monorepo (ou registrar ausência), e seção curta "Desenvolvimento" no README.
- Complexidade: simples. Arquivos: `package.json`, novo `.nvmrc`, `README.md`.

---

## 7. Pendências estruturais e de trabalho local

- `PG-13`, `TS-17` e a extração estrutural completa de `UI-23`: refatorações amplas de `page.tsx`, `panel.tsx`, `background-worker.ts`, `worker-utils.ts` e dupla fonte de locales do manifesto. Executar em rodada dedicada após as correções funcionais; as threads T06/T08 podem fazer extrações incrementais seguras, mas não têm obrigação de concluir a decomposição estrutural completa.
- `SEC-01`/`MF-13`: migração completa do auth state do Baileys para `sessionFiles` com encrypt-on-write via host e mídias no contrato de arquivos é mudança arquitetural ampla; T03 deve implementar o máximo seguro (mitigações + adapter quando viável) e registrar o que depender de contrato futuro do host.
- `TS-16`: working tree local sujo com a feature de assistente de IA (não commitada). As threads partem de `main` em `b2c8ff28`; os arquivos novos não commitados (`MessageAiPanel.tsx`, `useMessageAi.ts`, `messageAi.ts`, `sdkSurfaces.ts`, `textDiff.ts`) não existem nos worktrees e não serão commitados pelo merge. Alterações locais em arquivos rastreados serão preservadas via stash/restauração manual na integração final, com resolução de conflitos preservando as duas frentes. Achados dependentes exclusivamente desses arquivos novos (parte de `UI-09`, `UI-18` em `MessageAiPanel`, parte de `UI-24`/`PG-21` em `sdkSurfaces`) ficam registrados para o usuário revisar quando commitar a feature.
- `MF-03` (READMEs) e `MF-04`/i18n de READMEs: o manifesto de permissões fica em T04; os textos dos 6 READMEs (permissões e privacidade opt-out) ficam em T08 para evitar conflito. O detector de contrato de tools do host é cego ao `backgroundScript` real (`MF-02`); a extensão deve manter teste de paridade próprio enquanto o host não mudar.
- Decisões de produto/host: mudar o default de privacidade para opt-in em vez de corrigir a copy (T08), política de `permission: ask` para tools destrutivas (T04), contrato de consentimento explícito de caminhos externos (T02/T03) e pinagem do checkout do MomAI no release (T10).
