import { describe, expect, it } from 'vitest';
import { BalanceModel } from '../src/models';
import { MAX_ITEMS_PER_USER } from '../src/utils';
import { api, balancePayload, expectMatchesSpec, makeToken } from './helpers';

const tokenA = `Bearer ${makeToken('user-a')}`;
const tokenB = `Bearer ${makeToken('user-b')}`;

const limitError = {
  name: 'LimitError',
  code: 422,
  message:
    'Você chegou ao limite de 20.000 itens (cada parcela conta como um). Exclua lançamentos antigos para liberar espaço.',
  errors: [],
};

// Grava `itens` itens do usuário direto no banco, como lançamentos de 30
// parcelas (e o resto à vista), para chegar ao teto sem centenas de POSTs.
async function seed(userId: string, itens: number) {
  const docs = [];
  for (let i = 0; itens > 0; i++) {
    const parcelas = itens >= 30 ? 30 : 0;
    docs.push({
      userId,
      name: `Antigo ${i}`,
      value: 30,
      realized: false,
      type: 'expenses',
      installment: 1,
      totalInstallments: parcelas,
      date: '2026-01-15T12:00:00.000Z',
      listInstallments: Array.from({ length: parcelas }, (_, k) => ({
        name: `Antigo ${i}`,
        value: 1,
        realized: false,
        installment: k + 1,
        totalInstallments: parcelas,
        type: 'expenses',
        date: '2026-01-15T12:00:00.000Z',
      })),
    });
    itens -= parcelas || 1;
  }
  await BalanceModel.insertMany(docs, { lean: true });
}

function post(token: string, overrides: Record<string, unknown> = {}) {
  return api
    .post('/balances')
    .set('Authorization', token)
    .send(balancePayload(overrides));
}

function patch(token: string, id: string, body: Record<string, unknown>) {
  return api.patch(`/balances/${id}`).set('Authorization', token).send(body);
}

describe('teto de itens por usuário', () => {
  it('aceita até o teto e recusa o que passaria dele', async () => {
    await seed('user-a', MAX_ITEMS_PER_USER - 1);

    const parcelado = await post(tokenA, { name: 'TV', totalInstallments: 2 });
    const vista = await post(tokenA);
    const depois = await post(tokenA, { name: 'Mercado' });

    expect(parcelado.status).toBe(422);
    expect(parcelado.body).toEqual(limitError);
    expectMatchesSpec(parcelado, 'post', '/balances');
    expect(vista.status).toBe(201);
    expect(depois.status).toBe(422);
  });

  it('o teto é de cada usuário', async () => {
    await seed('user-a', MAX_ITEMS_PER_USER);

    const res = await post(tokenB);

    expect(res.status).toBe(201);
  });

  it('no teto, a edição só passa se não acrescentar itens', async () => {
    await seed('user-a', MAX_ITEMS_PER_USER - 1);
    const { body } = await post(tokenA);

    const nome = await patch(tokenA, body._id, { name: 'Aluguel novo' });
    const parcelas = await patch(tokenA, body._id, { totalInstallments: 2 });

    expect(nome.status).toBe(200);
    expect(parcelas.status).toBe(422);
    expect(parcelas.body).toEqual(limitError);
    expectMatchesSpec(parcelas, 'patch', '/balances/{id}');
    const salvo = await BalanceModel.findById(body._id).lean();
    expect(salvo?.listInstallments).toEqual([]);
  });
});
