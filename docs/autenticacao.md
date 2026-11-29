# Autenticação

A API não tem senha própria: quem prova a identidade é o Google. Depois do login, a API emite os próprios tokens (JWT).

## Fluxo completo

```mermaid
sequenceDiagram
    participant App
    participant Google as Google / Firebase
    participant API
    participant DB as MongoDB
    App->>Google: Google Sign-In
    Google-->>App: idToken
    App->>API: POST /auth/login { googleToken: idToken }
    API->>Google: verifyIdToken (aud = GOOGLE_CLIENT_ID)
    API->>DB: cria ou atualiza o usuário pelo sub da conta Google
    API->>DB: grava sha256(refreshToken)
    API-->>App: 200 { token (15 min), refreshToken (15 dias) }
    App->>API: GET /balances (Authorization: Bearer token)
    Note over App,API: token vencido → 403
    App->>API: POST /auth/refresh { refreshToken }
    API->>DB: busca pelo sha256 e grava o do novo
    API-->>App: 200 { token, refreshToken } novos
    App->>API: POST /auth/logout (Bearer)
    API->>DB: apaga o hash (sessão revogada)
```

## Login (`AuthService.login`)

- O `idToken` é verificado com `google-auth-library`, com o `GOOGLE_CLIENT_ID` como audiência. Precisa ser o *Web client* do projeto Firebase, que é a audiência do `idToken` do app.
- O login é recusado (401 `AuthError`) se o token for inválido, se faltar `sub`, e-mail ou nome, ou se `email_verified` for `false`.
- O usuário é criado ou atualizado pelo **`sub`** da conta Google (`findOneAndUpdate` com `upsert`), e só `email`, `name` e `picture` são gravados do payload. O `sub` identifica a conta para sempre; o e-mail pode mudar e, em contas de empresa, passar para outra pessoa. Por isso:
  - quem troca o e-mail da conta Google continua o mesmo usuário, e o e-mail acompanha a conta;
  - um e-mail reaproveitado por outra conta (outro `sub`) é **outro usuário**, sem acesso aos lançamentos do anterior. O e-mail, então, não é único.

## Tokens (`src/config/token.config.ts`)

| Token | Segredo | Validade | Payload |
|---|---|---|---|
| Acesso | `JWT_SECRET_KEY` | 15 minutos | `{ id }` (id do usuário) |
| Refresh | `JWT_REFRESH_SECRET_KEY` | 15 dias | `{ id }` |

- **Envio:** `Authorization: Bearer <token>`. O token cru, sem `Bearer`, também é aceito, por compatibilidade (`src/middlewares/auth.middleware.ts`).
- **Sem header → 401; token inválido ou vencido → 403.** O app trata os dois chamando o refresh.
- **Por que 15 minutos:** a API não consulta o banco a cada requisição, então não revoga o token de acesso: depois do logout, ele continua valendo até vencer. Quanto mais curto, menor a janela de um token copiado. O custo é uma renovação silenciosa (`/auth/refresh`) a cada 15 minutos de uso, que o app já faz sozinho.
- **Segredos:** os dois têm o mesmo payload, então só o segredo separa um token do outro. A API não sobe com um segredo de menos de 32 caracteres nem com os dois iguais (`loadEnvironment`): com o mesmo segredo, o refresh token valeria como token de acesso por 15 dias.

## Refresh e revogação (`AuthService.refresh` e `logout`)

- O banco guarda **só o hash sha256** do refresh token atual (`users.refreshTokenHash`), nunca o token. Um vazamento do banco não entrega sessões válidas.
- **Rotação:** cada refresh devolve um par novo, e o refresh antigo deixa de valer. A troca é condicional (`rotateRefreshToken`): só acontece se o hash atual ainda for o apresentado, e o hash do token trocado vai para `users.previousRefreshTokenHash`.
- **Reuso:** se o refresh token que acabou de ser trocado voltar, ele pode ter sido roubado e usado antes do dono. A API **revoga a sessão inteira** (apaga os dois hashes) e responde 401; só um novo login entra de novo. O mesmo vale para duas renovações simultâneas com o mesmo token: só uma passa, e a outra derruba a sessão. Só o token imediatamente anterior é rastreado; um mais antigo recebe só 401.
- **Troca aceita:** se a resposta de um refresh se perder na rede e o app reenviar o token antigo, o usuário é deslogado e precisa entrar de novo. O `QueuedInterceptor` do app já evita dois refreshes simultâneos.
- **`jti`:** cada refresh token leva um `jti` aleatório. Sem ele, dois tokens do mesmo usuário no mesmo segundo sairiam idênticos, e a troca não distinguiria o novo do anterior.
- **Refresh que está no banco mas falha na verificação** (assinatura, validade ou dono errados) **revoga** a sessão: os hashes são apagados. Um refresh que não está no banco só recebe 401.
- **Logout** apaga os dois hashes. Depois dele, o refresh antigo responde 401. Um **novo login** também apaga o hash anterior: um token velho não derruba a sessão nova.
- As gravações de login, logout e revogação passam por `saveRefreshToken`, que também remove o campo `refreshToken` em texto puro de versões antigas (`$unset` com `strict: false`).

## Proteções

- **Limite de requisições:** `/auth` tem um limite próprio por IP (`RATE_LIMIT_AUTH_MAX`, padrão 20 a cada 15 minutos). Passou disso, 429. Veja [Operação](operacao.md).
- **Logs:** o header `Authorization` aparece como `[Redacted]`.

## Token para desenvolvimento

`npm run token:dev -- <userId>` imprime um token de acesso de 1 hora, assinado com o `JWT_SECRET_KEY` do ambiente, para usar no *Authorize* do Swagger. O script se recusa a rodar com `NODE_ENV=production` (`src/scripts/devToken.ts`).
