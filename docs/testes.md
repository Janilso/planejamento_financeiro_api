# Testes

```sh
npm test            # roda tudo uma vez
npm run test:watch  # modo observação
```

Vitest + supertest, com um **MongoDB em memória** (`mongodb-memory-server`). A suíte nunca usa o `.env` nem o banco real.

## Como a suíte é montada

| Arquivo | Papel |
|---|---|
| `vitest.config.mts` | Variáveis de ambiente dos testes: segredos falsos (com 32+ caracteres e diferentes, como a subida exige), `MONGO_URI` que nunca conecta, limites altos, `LOG_LEVEL=silent` e `TZ=UTC` |
| `test/global-setup.ts` | Sobe um MongoDB em memória por execução e passa a URI com `provide('mongoUri')` |
| `test/setup.ts` | Por arquivo: conecta num banco com nome aleatório, cria os índices, **limpa as coleções antes de cada teste** e apaga o banco no fim |
| `test/helpers.ts` | `api` (supertest), `makeToken(userId)`, `mockGoogle(payload)`, `balancePayload(overrides)` e `expectMatchesSpec(res, method, path)` |

- **`TZ=UTC`:** o fuso da máquina não pode esconder erro de fuso. As datas de teste ficam no dia 15 às 12:00Z, longe da virada do mês.
- **Testes nunca importam `src/server.ts`**, só o `app`: não abrem porta nem conectam no banco real.
- **Google:** `mockGoogle` substitui o `verifyIdToken`; nenhum teste fala com o Google.

## O que cada arquivo cobre

| Arquivo | Cobre |
|---|---|
| `auth.test.ts` | Login, refresh, logout, `Bearer`, hash do refresh, `email_verified`, refresh token recusado como token de acesso, login pelo `sub` da conta Google, validade do token de acesso, rotação e reuso do refresh token |
| `balances.test.ts` | Criação, parcelas, centavos, fuso, agrupamento, nome único e de até 30 caracteres, `userId` do corpo ignorado |
| `compression.test.ts` | Resposta em gzip com `Accept-Encoding: gzip` e sem compressão com `identity` |
| `balances-edit.test.ts` | Edição, realizado por parcela, exclusões, `totalValue`, isolamento entre usuários |
| `item-limit.test.ts` | Teto de itens por usuário: até o teto, além dele, de cada usuário e na edição |
| `dateToMonthYear.test.ts` | Chave do mês no fuso de São Paulo, inclusive no antigo horário de verão |
| `errors.test.ts` | JSON malformado e rota inexistente |
| `environment.test.ts` | Validação das variáveis e padrões, segredos curtos ou iguais |
| `mapErrorMongo.test.ts` | Tradução dos erros do Mongoose |
| `migrations.test.ts` | Migração de índices, incluindo a CLI em dry-run |
| `models.test.ts` | Schemas do Mongoose, `googleSub` único e e-mail repetível entre contas |
| `security.test.ts` / `rate-limit.test.ts` | Cabeçalhos do helmet / limite de login |
| `logger.test.ts` | Token oculto nos logs |
| `docs.test.ts` | Spec válido, cobertura das rotas, contrato das respostas, Swagger e `token:dev` |
| `docs-production.test.ts` | Em produção, `/docs` e `/docs/openapi.json` respondem 404 e o resto da API segue no ar |

## Desempenho do GET /balances

```sh
npm run perf
```

`test/perf/get-balances.perf.ts` semeia históricos sintéticos de três tamanhos (`leve`: 1 ano, `pesado`: 5 anos com um mês de 150 lançamentos, `extremo`: 10 anos; o gerador está em `test/perf/volumes.ts`) num MongoDB em memória e chama o `GET /balances` por HTTP de verdade, com 3 requisições de aquecimento e 20 medidas, com e sem `Accept-Encoding: gzip`. Cada volume imprime uma linha com itens, mediana, p90, bytes na rede e a estimativa de gzip, e um ✅ ou ❌ pelo critério: mediana abaixo de 200 ms e no máximo 100 KB na rede.

`test/perf/pior-caso.perf.ts` monta o pior caso que um usuário consegue pela API: o teto de 20.000 itens, em lançamentos de 30 parcelas com os meses espalhados por 100 anos. Ele mede o `GET /balances` e a maior trava do event loop (`monitorEventLoopDelay`). O critério é a trava ficar abaixo de 200 ms, porque nesse tempo a API não atende mais ninguém.

- Roda só com `npm run perf` (`vitest.perf.config.mts`, arquivos `*.perf.ts`); o `npm test` não o executa.
- Nunca usa o `.env` nem o Atlas: o `MONGO_URI` vem do mesmo `mongodb-memory-server` da suíte.
- Os números dependem da máquina: use-os para comparar antes e depois de uma mudança, na mesma máquina.

Linha de base de 2026-11-28 (notebook, dados sintéticos), depois da reescrita do agrupamento:

| Volume | Itens | Mediana | p90 | Resposta | Rede com gzip | Resultado |
|---|---|---|---|---|---|---|
| leve | 504 | 7 ms | 9 ms | 98 KB | 7 KB | ✅ |
| pesado | 3.724 | 26 ms | 32 ms | 724 KB | 53 KB | ✅ |
| extremo | 8.400 | 55 ms | 57 ms | 1.632 KB | 114 KB | ❌ (rede; o critério é 100 KB) |

Pior caso: 20.000 itens em 149 ms, com o event loop travado por 131 ms e 3,7 MB de resposta sem gzip ✅.

Antes da reescrita (2026-11-27), as medianas eram 10, 66 e 183 ms. O pior caso, ainda sem teto, travava a API por 8,3 s com 30 mil itens.

## Padrões

- **TDD:** o teste vem antes e precisa falhar pelo motivo certo.
- **Contrato do Swagger:** `docs.test.ts` falha se uma rota do Express não estiver no spec (ou o contrário), e `expectMatchesSpec` valida as respostas reais das chamadas do teste `respostas reais seguem o spec` contra os schemas documentados. Se uma dessas respostas mudar de formato, o teste falha até o spec ser atualizado.
- **Variável de ambiente diferente num arquivo:** use `vi.hoisted` antes dos imports, como em `rate-limit.test.ts`. Cada arquivo de teste tem os próprios módulos, então os outros não são afetados.
- Use `await doc.validate()` (o `validateSync()` está deprecado) e nunca `dropDatabase()` entre testes.

## CI

`.github/workflows/ci.yml` roda em cada pull request e em push na `main`: `npm ci`, typecheck, lint, prettier `--check`, testes, build e `npm audit --audit-level=high`. O binário do MongoDB fica em cache (`~/.cache/mongodb-binaries`).
