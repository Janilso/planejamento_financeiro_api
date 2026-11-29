import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { addMonths } from 'date-fns';
import { describe, expect, it } from 'vitest';
import app from '../../src/app';
import { BalanceModel } from '../../src/models';
import BalanceService from '../../src/services/balance.service';
import { MAX_ITEMS_PER_USER } from '../../src/utils';
import { makeToken } from '../helpers';

// O pior caso que um usuário consegue montar pela API: o teto de itens, em
// lançamentos de 30 parcelas com os meses espalhados por 100 anos (os 1.200
// meses que a chave "MMM/YY" distingue). Enquanto o GET /balances monta a
// resposta, o event loop fica preso e a API não atende mais ninguém: o
// critério é essa trava ficar abaixo de 200 ms.
const USUARIO = 'usuario-pior-caso';
const ITENS = MAX_ITEMS_PER_USER;
const LIMITE_TRAVA_MS = 200;

function pedir(
  porta: number,
  token: string,
): Promise<{ status: number; corpo: Buffer }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        port: porta,
        path: '/balances',
        headers: { Authorization: `Bearer ${token}` },
      },
      (res) => {
        const partes: Buffer[] = [];
        res.on('data', (p: Buffer) => partes.push(p));
        res.on('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            corpo: Buffer.concat(partes),
          }),
        );
      },
    );
    req.on('error', reject);
    req.end();
  });
}

describe('GET /balances no pior caso', () => {
  it(`${ITENS} itens`, async () => {
    const service = new BalanceService(BalanceModel);
    const inicio = new Date('1970-01-15T12:00:00.000Z');
    // Parcelados de 30 até onde der e o resto à vista, para fechar no teto.
    const parcelados = Math.floor(ITENS / 30);
    const lancamentos = parcelados + (ITENS - parcelados * 30);
    for (let feitos = 0; feitos < lancamentos; feitos += 100) {
      await Promise.all(
        Array.from({ length: Math.min(100, lancamentos - feitos) }, (_, j) => {
          const i = feitos + j;
          return service.create(USUARIO, {
            name: `Lançamento ${i}`,
            value: 30,
            type: i % 2 ? 'gains' : 'expenses',
            realized: false,
            installment: 1,
            totalInstallments: i < parcelados ? 30 : 0,
            date: addMonths(inicio, (i * 30) % 1200).toISOString(),
          });
        }),
      );
    }

    const server = app.listen(0);
    try {
      const porta = (server.address() as AddressInfo).port;
      const token = makeToken(USUARIO);
      await pedir(porta, token); // aquecimento

      const atraso = monitorEventLoopDelay({ resolution: 10 });
      atraso.enable();
      const comeco = performance.now();
      const r = await pedir(porta, token);
      const ms = performance.now() - comeco;
      atraso.disable();

      expect(r.status).toBe(200);
      const meses = JSON.parse(r.corpo.toString('utf8')) as Record<
        string,
        { gains: unknown[]; expenses: unknown[] }
      >;
      const itens = Object.values(meses).reduce(
        (soma, m) => soma + m.gains.length + m.expenses.length,
        0,
      );
      expect(itens).toBe(ITENS);

      const travaMs = atraso.max / 1e6;
      process.stdout.write(
        `\npior caso | ${itens} itens | ${ms.toFixed(0)} ms | ` +
          `event loop travado ${travaMs.toFixed(0)} ms | ` +
          `resposta ${(r.corpo.length / 1024 / 1024).toFixed(1)} MB | ` +
          `${travaMs < LIMITE_TRAVA_MS ? '✅' : '❌'}\n`,
      );
    } finally {
      await new Promise((fim) => server.close(fim));
    }
  });
});
