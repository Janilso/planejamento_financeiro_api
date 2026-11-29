import mongoose from 'mongoose';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BalanceModel, UserModel } from '../src/models';

describe('campos obrigatórios', () => {
  it('lançamento sem campos obrigatórios não passa na validação', async () => {
    const error = await new BalanceModel({}).validate().catch((e) => e);

    expect(error).toBeInstanceOf(mongoose.Error.ValidationError);
    expect(Object.keys(error.errors).sort()).toEqual([
      'date',
      'installment',
      'name',
      'type',
      'userId',
      'value',
    ]);
  });

  it('usuário sem nome, e-mail e sub não passa na validação', async () => {
    const error = await new UserModel({}).validate().catch((e) => e);

    expect(error).toBeInstanceOf(mongoose.Error.ValidationError);
    expect(Object.keys(error.errors).sort()).toEqual([
      'email',
      'googleSub',
      'name',
    ]);
  });
});

describe('createdAt', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('cada lançamento recebe a hora da própria criação', () => {
    vi.useFakeTimers({ toFake: ['Date'] }); // só o Date; os timers do driver do MongoDB continuam reais
    vi.setSystemTime(new Date('2030-01-01T00:00:00.000Z'));
    const primeiro = new BalanceModel({ name: 'a' });
    vi.setSystemTime(new Date('2030-02-01T00:00:00.000Z'));
    const segundo = new BalanceModel({ name: 'b' });

    expect(primeiro.createdAt).toBe('2030-01-01T00:00:00.000Z');
    expect(segundo.createdAt).toBe('2030-02-01T00:00:00.000Z');
  });
});

describe('usuário', () => {
  const ana = { name: 'Ana', email: 'ana@exemplo.com', googleSub: 'sub-1' };

  it('o sub da conta Google é único', async () => {
    await UserModel.create(ana);

    await expect(
      UserModel.create({ ...ana, email: 'outro@exemplo.com' }),
    ).rejects.toMatchObject({ code: 11000 });
  });

  it('o e-mail pode se repetir entre contas diferentes', async () => {
    await UserModel.create(ana);

    await expect(
      UserModel.create({ ...ana, googleSub: 'sub-2' }),
    ).resolves.toBeTruthy();
  });
});

describe('índices', () => {
  it('índice único é composto por userId e name', () => {
    expect(BalanceModel.schema.indexes()).toEqual([
      [{ userId: 1, name: 1 }, { unique: true }],
    ]);
  });
});
