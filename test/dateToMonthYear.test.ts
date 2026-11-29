import { describe, expect, it } from 'vitest';
import { dateToMonthYear } from '../src/utils';

describe('dateToMonthYear', () => {
  it.each([
    ['2026-01-15T12:00:00.000Z', 'jan/26'],
    // 02:00 UTC do dia 1º ainda é 23:00 do mês anterior em São Paulo (UTC-3).
    ['2026-03-01T02:00:00.000Z', 'fev/26'],
    ['2026-03-01T03:00:00.000Z', 'mar/26'],
    // Horário de verão de 1999/2000 (UTC-2): 02:30 UTC já é 00:30 de fevereiro.
    ['2000-02-01T02:30:00.000Z', 'fev/00'],
    ['1970-01-15T12:00:00.000Z', 'jan/70'],
    ['2105-12-15T12:00:00.000Z', 'dez/05'],
  ])('%s cai em %s', (date, mes) => {
    expect(dateToMonthYear(date)).toBe(mes);
  });
});
