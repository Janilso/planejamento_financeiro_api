import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TokenPayload } from 'google-auth-library';
import { UserModel } from '../src/models';
import { api, balancePayload, makeToken, mockGoogle } from './helpers';

const ana = {
  email: 'ana@exemplo.com',
  name: 'Ana',
  picture: 'https://exemplo.com/ana.png',
};

const sha256 = (value: string) =>
  createHash('sha256').update(value).digest('hex');

function loginAs(payload: Partial<TokenPayload>) {
  mockGoogle(payload);
  return api.post('/auth/login').send({ googleToken: 'token-do-google' });
}

function loginAna() {
  return loginAs(ana);
}

function refreshWith(refreshToken: string) {
  return api.post('/auth/refresh').send({ refreshToken });
}

// Os hashes da sessão, direto no banco.
async function sessionHashes() {
  const user = await UserModel.collection.findOne({ email: ana.email });
  return {
    current: user?.refreshTokenHash,
    previous: user?.previousRefreshTokenHash,
  };
}

describe('POST /auth/login', () => {
  it('sem googleToken responde 400', async () => {
    const res = await api.post('/auth/login').send({});

    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({
      name: 'ValidationError',
      code: 400,
      message: 'Erro de validação',
    });
    expect(res.body.errors[0].field).toBe('googleToken');
  });

  it('sem googleToken explica em português', async () => {
    const res = await api.post('/auth/login').send({});

    expect(res.body.errors[0].message).toBe(
      'Entrada inválida: esperava um texto, recebeu um valor "undefined"',
    );
  });

  it('token recusado pelo Google responde 401', async () => {
    mockGoogle(new Error('invalid'));

    const res = await api.post('/auth/login').send({ googleToken: 'x' });

    expect(res.status).toBe(401);
    expect(res.body).toEqual({
      name: 'AuthError',
      code: 401,
      message: 'Acesso não autorizado',
      errors: [],
    });
  });

  it('token válido cria o usuário e devolve os tokens', async () => {
    const res = await loginAna();

    expect(res.status).toBe(200);
    expect(Object.keys(res.body)).toEqual(['token', 'refreshToken']);
    const user = await UserModel.findOne({ email: 'ana@exemplo.com' }).lean();
    expect(user).toMatchObject({
      name: 'Ana',
      picture: 'https://exemplo.com/ana.png',
      refreshTokenHash: sha256(res.body.refreshToken),
    });
  });

  it('guarda só o hash do refresh token', async () => {
    const res = await loginAna();

    const user = await UserModel.collection.findOne({
      email: 'ana@exemplo.com',
    });
    expect(user?.refreshTokenHash).toBe(sha256(res.body.refreshToken));
    expect(JSON.stringify(user)).not.toContain(res.body.refreshToken);
  });

  it('login apaga o refresh token em texto puro de versões antigas', async () => {
    await UserModel.collection.insertOne({
      ...ana,
      googleSub: '1',
      refreshToken: 'token-antigo-em-texto-puro',
    });

    await loginAna();

    const user = await UserModel.collection.findOne({
      email: 'ana@exemplo.com',
    });
    expect(user).not.toHaveProperty('refreshToken');
  });

  it('login repetido com o mesmo sub não duplica o usuário', async () => {
    await loginAna();
    await loginAna();

    expect(await UserModel.countDocuments()).toBe(1);
  });

  it('grava o sub da conta Google', async () => {
    await loginAs({ ...ana, sub: 'sub-da-ana' });

    const user = await UserModel.findOne().lean();
    expect(user?.googleSub).toBe('sub-da-ana');
  });

  it('o mesmo sub com e-mail novo continua no mesmo usuário e atualiza o e-mail', async () => {
    const primeiro = await loginAs({ ...ana, sub: 'sub-da-ana' });
    await api
      .post('/balances')
      .set('Authorization', `Bearer ${primeiro.body.token}`)
      .send(balancePayload());

    const segundo = await loginAs({
      ...ana,
      email: 'ana.nova@exemplo.com',
      sub: 'sub-da-ana',
    });

    expect(await UserModel.countDocuments()).toBe(1);
    expect(await UserModel.findOne().lean()).toMatchObject({
      email: 'ana.nova@exemplo.com',
      googleSub: 'sub-da-ana',
    });
    const lista = await api
      .get('/balances')
      .set('Authorization', `Bearer ${segundo.body.token}`);
    expect(Object.keys(lista.body)).toEqual(['JAN/26']);
  });

  it('o mesmo e-mail com outro sub é outro usuário e não vê os lançamentos do primeiro', async () => {
    const dono = await loginAs({ ...ana, sub: 'sub-do-dono' });
    await api
      .post('/balances')
      .set('Authorization', `Bearer ${dono.body.token}`)
      .send(balancePayload());

    // Conta recriada com o mesmo e-mail: o Google dá um sub novo.
    const novo = await loginAs({ ...ana, sub: 'sub-da-conta-nova' });

    expect(novo.status).toBe(200);
    expect(await UserModel.countDocuments()).toBe(2);
    const lista = await api
      .get('/balances')
      .set('Authorization', `Bearer ${novo.body.token}`);
    expect(lista.body).toEqual({});
  });

  it('payload sem sub responde 401 e não grava usuário', async () => {
    const res = await loginAs({ ...ana, sub: undefined });

    expect(res.status).toBe(401);
    expect(res.body).toEqual({
      name: 'AuthError',
      code: 401,
      message: 'Acesso não autorizado',
      errors: [],
    });
    expect(await UserModel.countDocuments()).toBe(0);
  });

  it('payload sem e-mail responde 401 e não grava usuário', async () => {
    mockGoogle({ name: 'Sem Email' });

    const res = await api.post('/auth/login').send({ googleToken: 'x' });

    expect(res.status).toBe(401);
    expect(res.body).toEqual({
      name: 'AuthError',
      code: 401,
      message: 'Acesso não autorizado',
      errors: [],
    });
    expect(await UserModel.countDocuments()).toBe(0);
  });

  it('payload sem nome responde 401 e não grava usuário', async () => {
    mockGoogle({ email: 'sem-nome@exemplo.com' });

    const res = await api.post('/auth/login').send({ googleToken: 'x' });

    expect(res.status).toBe(401);
    expect(res.body).toEqual({
      name: 'AuthError',
      code: 401,
      message: 'Acesso não autorizado',
      errors: [],
    });
    expect(await UserModel.countDocuments()).toBe(0);
  });
});

describe('POST /auth/refresh', () => {
  it('refreshToken desconhecido responde 401', async () => {
    const res = await api.post('/auth/refresh').send({ refreshToken: 'x' });

    expect(res.status).toBe(401);
    expect(res.body.message).toBe('Refresh token inválido ou expirado');
    expect(res.body.name).toBe('AuthError');
  });

  it('refreshToken válido devolve tokens e grava o novo', async () => {
    const { body: loginBody } = await loginAna();

    const res = await api
      .post('/auth/refresh')
      .send({ refreshToken: loginBody.refreshToken });

    expect(res.status).toBe(200);
    expect(Object.keys(res.body)).toEqual(['token', 'refreshToken']);
    const user = await UserModel.findOne({ email: 'ana@exemplo.com' }).lean();
    expect(user?.refreshTokenHash).toBe(sha256(res.body.refreshToken));
  });

  describe('rotação e reuso', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it('refresh em sequência gera um token novo a cada vez, mesmo no mesmo segundo', async () => {
      vi.useFakeTimers({ toFake: ['Date'] }); // relógio parado: sem o jti, os tokens sairiam iguais
      vi.setSystemTime(new Date('2026-06-01T12:00:00.000Z'));
      const { body: login } = await loginAna();

      const segundo = await refreshWith(login.refreshToken);
      const terceiro = await refreshWith(segundo.body.refreshToken);

      expect(segundo.status).toBe(200);
      expect(terceiro.status).toBe(200);
      expect(
        new Set([
          login.refreshToken,
          segundo.body.refreshToken,
          terceiro.body.refreshToken,
        ]).size,
      ).toBe(3);
    });

    it('reusar o refresh token antigo responde 401 e derruba o novo', async () => {
      const { body: login } = await loginAna();
      const trocado = await refreshWith(login.refreshToken);

      const reuso = await refreshWith(login.refreshToken);
      const novo = await refreshWith(trocado.body.refreshToken);

      expect(trocado.status).toBe(200);
      expect(reuso.status).toBe(401);
      expect(reuso.body.message).toBe('Refresh token inválido ou expirado');
      expect(novo.status).toBe(401);
      expect(await sessionHashes()).toEqual({ current: '', previous: '' });
    });

    it('duas renovações simultâneas com o mesmo token: só uma passa', async () => {
      const { body: login } = await loginAna();

      const respostas = await Promise.all([
        refreshWith(login.refreshToken),
        refreshWith(login.refreshToken),
      ]);

      expect(respostas.map((r) => r.status).sort()).toEqual([200, 401]);
    });

    it('um refresh token vencido responde 401 e revoga a sessão', async () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      const { body: login } = await loginAna();

      vi.setSystemTime(Date.now() + 16 * 24 * 60 * 60 * 1000);
      const res = await refreshWith(login.refreshToken);

      expect(res.status).toBe(401);
      expect(await sessionHashes()).toEqual({ current: '', previous: '' });
    });

    it('um novo login apaga o hash anterior: um token velho não derruba a sessão nova', async () => {
      const { body: primeiro } = await loginAna();
      await refreshWith(primeiro.refreshToken);
      const { body: novoLogin } = await loginAna();

      const velho = await refreshWith(primeiro.refreshToken);
      const sessaoNova = await refreshWith(novoLogin.refreshToken);

      expect(velho.status).toBe(401);
      expect(sessaoNova.status).toBe(200);
    });
  });
});

describe('contrato de autenticação', () => {
  it('aceita token com prefixo Bearer', async () => {
    const res = await api
      .get('/balances')
      .set('Authorization', `Bearer ${makeToken('user-a')}`);

    expect(res.status).toBe(200);
  });

  it('continua aceitando o token cru', async () => {
    const res = await api
      .get('/balances')
      .set('Authorization', makeToken('user-a'));

    expect(res.status).toBe(200);
  });

  describe('validade do token de acesso', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it('vale até 15 minutos e depois responde 403', async () => {
      vi.useFakeTimers({ toFake: ['Date'] }); // só o Date; os timers do driver do MongoDB continuam reais
      const { body } = await loginAna();
      const auth = `Bearer ${body.token}`;

      vi.setSystemTime(Date.now() + 14 * 60 * 1000);
      const aos14 = await api.get('/balances').set('Authorization', auth);
      vi.setSystemTime(Date.now() + 2 * 60 * 1000);
      const aos16 = await api.get('/balances').set('Authorization', auth);

      expect(aos14.status).toBe(200);
      expect(aos16.status).toBe(403);
    });
  });

  it('refresh token não vale como token de acesso', async () => {
    const { body } = await loginAna();

    const res = await api
      .get('/balances')
      .set('Authorization', `Bearer ${body.refreshToken}`);

    expect(res.status).toBe(403);
  });

  it('login com email_verified false responde 401', async () => {
    mockGoogle({ ...ana, email_verified: false });

    const res = await api.post('/auth/login').send({ googleToken: 'x' });

    expect(res.status).toBe(401);
    expect(await UserModel.countDocuments()).toBe(0);
  });
});

describe('POST /auth/logout', () => {
  it('logout revoga o refresh token', async () => {
    const { body } = await loginAna();

    const logout = await api
      .post('/auth/logout')
      .set('Authorization', `Bearer ${body.token}`);
    const refresh = await api
      .post('/auth/refresh')
      .send({ refreshToken: body.refreshToken });

    expect(logout.status).toBe(204);
    expect(refresh.status).toBe(401);
  });

  it('logout apaga o hash atual e o anterior', async () => {
    const { body } = await loginAna();
    const trocado = await refreshWith(body.refreshToken);
    expect((await sessionHashes()).previous).toBe(sha256(body.refreshToken));

    await api
      .post('/auth/logout')
      .set('Authorization', `Bearer ${trocado.body.token}`);

    expect(await sessionHashes()).toEqual({ current: '', previous: '' });
  });

  it('logout sem token responde 401', async () => {
    const res = await api.post('/auth/logout');

    expect(res.status).toBe(401);
  });
});
