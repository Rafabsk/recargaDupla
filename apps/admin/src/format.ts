const dateTime = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'medium' });
const number = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 2 });

export function fmtDateTime(value: string | null | undefined): string {
  return value ? dateTime.format(new Date(value)) : '—';
}

export function fmtEnergy(wh: number | null | undefined): string {
  if (wh === null || wh === undefined) return '—';
  return `${number.format(wh / 1000)} kWh`;
}

export function fmtPower(w: number | null | undefined): string {
  if (w === null || w === undefined) return '—';
  return `${number.format(w / 1000)} kW`;
}

export function fmtCnpj(cnpj: string): string {
  return cnpj.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');
}

export function fmtCep(cep: string): string {
  return cep.replace(/^(\d{5})(\d{3})$/, '$1-$2');
}

/** Tempo desde a data, em texto curto ("há 12 s"). */
export function fmtAgo(value: string | null | undefined, now = Date.now()): string {
  if (!value) return '—';
  const s = Math.max(0, Math.round((now - new Date(value).getTime()) / 1000));
  if (s < 60) return `há ${s} s`;
  if (s < 3600) return `há ${Math.floor(s / 60)} min`;
  if (s < 86400) return `há ${Math.floor(s / 3600)} h`;
  return `há ${Math.floor(s / 86400)} d`;
}
