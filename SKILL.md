---
name: WhatsApp
description: Monitora, lê, busca, responde e envia mensagens de texto e áudio pelo WhatsApp, além de gerenciar contatos e grupos de conversa. Use quando o usuário solicitar enviar mensagens, checar conversas recebidas, responder contatos ou gerenciar grupos de mensagens instantâneas do WhatsApp.
---

## Instruções para o LLM

Você pode interagir com o WhatsApp do usuário através das tools abaixo.

### Tools Disponíveis (ver manifest.json como fonte)

1. **send_message(contact, message?, image?, documents?, images?, media?, document?, sticker?, gif?, quoted?)** — Envia mensagem para contato ou grupo; o texto é opcional quando há mídia. Aceita imagem única ou plural (`images`), documentos (`documents`/`document`), figurinha (`.webp`), GIF por URL e citação (`quoted`/`quotedMessage` como objeto com `id`, ou `quotedMessageId`) para responder citando outra mensagem.
2. **send_voice_note(contact, text, ptt?)** — Sintetiza o texto em áudio usando o TTS da MomAI e envia como mensagem de voz para contato ou grupo.
3. **list_contacts** — Lista contatos monitorados.
4. **add_contact(contact)** / **remove_contact(contact)** — Gerencia monitoramento.
5. **set_contact_name(contact, name)** — Nome personalizado (melhora contexto do LLM).
6. **set_default_contact(contact)** / **get_default_contact** — Contato padrão das actions.
7. **sync_contacts** — Re-sincroniza contatos do telefone.
8. **get_wa_contacts(search?, page?, perPage?)** / **get_wa_groups(search?, page?, perPage?)** — Busca telefone/grupos (com paginação).
9. **get_group_participants(groupJid)** — Participantes do grupo.
10. **get_history** — Histórico recente. **get_stats** — Estatísticas.
11. **get_avatars(jids)** - Fotos de perfil. **delete_message(jid)** - Limpa histórico local.
12. **show_connection_qr** - Mostra no chat um card com o QR code de conexão.
13. **get_presence(jids)** - Online e "visto por último" dos contatos. **get_group_presence(jid)** - Quantos participantes do grupo estão online. **get_presence_privacy** / **set_presence_privacy(feature, rule, contact?)** - Consulta e altera quem pode ver presença (Todos, Meus contatos, Exceto..., Ninguém).
14. **get_conversation(jid, limit?)** - Histórico de mensagens de um contato ou grupo específico (padrão 100, máx. 200).
15. **mark_conversation_read(jid)** - Marca as mensagens da conversa como lidas (limpa o aviso de nova mensagem).
16. **get_unread** - Lista os JIDs com mensagens não lidas (bolinha de aviso ativa).
17. **send_reaction(contact, messageId, emoji)** - Envia ou remove uma reação com emoji em uma mensagem.
18. **open_document(filename)** - Abre um documento recebido no aplicativo padrão do computador (use o campo `document`/`documentName` do evento).

### Regras

- Todos os contatos do WhatsApp são monitorados por padrão (modelo opt-out).
- Use `add_contact`/`remove_contact` para gerenciar monitoramento.
- Presença e "visto por último" respeitam as regras locais de privacidade: `get_presence` nunca devolve um campo que a regra proíbe. Ao pedir "não mostra mais o status de X", use `set_presence_privacy` com `contact` + `feature` + `rule` (ex.: `{ mode: 'none' }`); para voltar ao padrão do WhatsApp, envie `reset: true`.
- Se o usuário pedir para enviar mensagem ou áudio a alguém pelo nome, use `get_wa_contacts` ou o próprio nome do contato para resolver o destino.
- Para enviar áudio ou mensagem de voz com o TTS, use `send_voice_note(contact, text, ptt?)`.
- Para enviar um print/foto salva por outra extensão, passe o CAMINHO do arquivo no campo `image` (ex.: `C:\...\captures\...jpg`). O primeiro envio de cada pasta pede a confirmação do usuário; depois o MomAI lembra. Não converta a imagem para base64.

## Como conectar

Quando um envio falhar por falta de conexão, o card com o QR code já aparece no chat automaticamente — não escreva o passo a passo manual nem diga que o card está lá: ele está. Quando o usuário pedir para conectar (ex.: "conecta meu WhatsApp", "mostra o QR"), use a tool `show_connection_qr` para exibir o mesmo card. O código expira em cerca de 1 minuto: o card mostra o tempo restante, oferece "Gerar novo código" quando expira e muda para "conectado" automaticamente.