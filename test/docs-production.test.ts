import { describe, expect, it, vi } from 'vitest';

// O vi.hoisted roda antes dos imports: o app já sobe em produção.
// Cada arquivo de teste tem os próprios módulos, então os outros não são afetados.
vi.hoisted(() => {
  process.env.NODE_ENV = 'production';
});

import { api } from './helpers';

describe('Swagger em produção', () => {
  it.each(['/docs', '/docs/', '/docs/openapi.json'])(
    '%s responde 404 no formato de erro da API',
    async (rota) => {
      const res = await api.get(rota);

      expect(res.status).toBe(404);
      expect(res.body).toEqual({
        name: 'NotFoundError',
        code: 404,
        message: 'Rota não encontrada',
        errors: [],
      });
    },
  );

  it('as rotas da API continuam no ar', async () => {
    const res = await api.get('/balances');

    expect(res.status).toBe(401);
  });
});
