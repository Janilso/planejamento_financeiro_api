import { describe, expect, it } from 'vitest';
import { loadEnvironment } from '../src/config/environment.config';

// Segredos no tamanho mínimo aceito (32 caracteres).
const SEGREDO = 'a'.repeat(32);
const SEGREDO_REFRESH = 'b'.repeat(32);

const minimo = {
  MONGO_URI: 'mongodb://x',
  GOOGLE_CLIENT_ID: 'c',
  JWT_SECRET_KEY: SEGREDO,
  JWT_REFRESH_SECRET_KEY: SEGREDO_REFRESH,
};

describe('loadEnvironment', () => {
  it('aponta as variáveis obrigatórias que faltam', () => {
    expect(() => loadEnvironment({})).toThrow(
      /MONGO_URI[\s\S]*GOOGLE_CLIENT_ID[\s\S]*JWT_SECRET_KEY[\s\S]*JWT_REFRESH_SECRET_KEY/,
    );
  });

  it('aplica os padrões', () => {
    expect(loadEnvironment(minimo)).toMatchObject({
      port: 8080,
      nodeEnv: 'development',
      mongoUri: 'mongodb://x',
      googleClientId: 'c',
      jwtSecretKey: SEGREDO,
      jwtRefreshSecretKey: SEGREDO_REFRESH,
      rateLimitAuthMax: 20,
      rateLimitApiMax: 300,
      trustProxy: 0,
    });
    expect(loadEnvironment({ ...minimo, PORT: '3000' }).port).toBe(3000);
  });

  it.each(['JWT_SECRET_KEY', 'JWT_REFRESH_SECRET_KEY'])(
    'recusa %s com menos de 32 caracteres',
    (variavel) => {
      expect(() =>
        loadEnvironment({ ...minimo, [variavel]: 'x'.repeat(31) }),
      ).toThrow(new RegExp(`${variavel}: .*32 caracteres`));
    },
  );

  it('recusa o mesmo segredo no acesso e no refresh', () => {
    expect(() =>
      loadEnvironment({ ...minimo, JWT_REFRESH_SECRET_KEY: SEGREDO }),
    ).toThrow(/JWT_REFRESH_SECRET_KEY: .*diferente/);
  });
});
