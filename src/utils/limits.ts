// Teto de itens por usuário: cada parcela conta como um item, que é como o
// GET /balances cresce. Com ele, o pior GET que um usuário consegue montar
// trava o event loop por ~130 ms (test/perf/pior-caso.perf.ts), e ainda cabe
// mais que o dobro do volume `extremo` (10 anos de uso pesado, 8.400 itens).
export const MAX_ITEMS_PER_USER = 20_000;
