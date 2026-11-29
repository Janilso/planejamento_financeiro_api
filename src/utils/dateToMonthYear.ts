import { APP_TIME_ZONE } from './timeZone';

// Os meses abreviados do pt-BR, como o date-fns escreve (sem ponto).
const MESES = [
  'jan', 'fev', 'mar', 'abr', 'mai', 'jun',
  'jul', 'ago', 'set', 'out', 'nov', 'dez',
]; // prettier-ignore

// Um formatador só, criado uma vez. O GET /balances chama esta função para
// cada item, e o format do date-fns com fuso custava ~10 µs por chamada; este
// custa ~2 µs e dá a mesma chave em toda hora de 1970 a 2105.
const anoEMesEmSaoPaulo = new Intl.DateTimeFormat('en-US', {
  timeZone: APP_TIME_ZONE,
  year: '2-digit',
  month: 'numeric',
});

// Mês "MMM/yy" em pt-BR, no fuso de São Paulo (ex.: "fev/26").
const dateToMonthYear = (date: string) => {
  let mes = 0;
  let ano = '';
  for (const parte of anoEMesEmSaoPaulo.formatToParts(new Date(date))) {
    if (parte.type === 'month') mes = Number(parte.value);
    if (parte.type === 'year') ano = parte.value;
  }
  return `${MESES[mes - 1]}/${ano}`;
};

export default dateToMonthYear;
