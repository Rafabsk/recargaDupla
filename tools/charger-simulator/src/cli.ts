// Sobe o simulador CHARGER-001 apontando para o CitrineOS local.
//
//   pnpm sim:charger
//
// Variáveis: CSMS_WS_URL (padrão ws://localhost:8082), CHARGER_ID
// (padrão CHARGER-001), CHARGER_PASSWORD (senha do Security Profile 1).
import { SimulatedCharger } from './charger.ts';

const endpoint = process.env.CSMS_WS_URL ?? 'ws://localhost:8082';
const identity = process.env.CHARGER_ID ?? 'CHARGER-001';
const password = process.env.CHARGER_PASSWORD;

if (!password) {
  console.error(
    'CHARGER_PASSWORD não definido. Rode `pnpm csms:provision` e use a senha configurada.',
  );
  process.exit(1);
}

const charger = new SimulatedCharger({
  endpoint,
  identity,
  password,
  logger: (line) => console.log(`[${new Date().toISOString()}] ${identity} ${line}`),
});

charger.on('meterValues', (m) =>
  console.log(
    `[${new Date().toISOString()}] ${identity} MeterValues tx ${m.transactionId}: ` +
      `${m.energyWh} Wh, ${m.powerW} W, SoC ${m.soc.toFixed(1)}%`,
  ),
);
charger.on('disconnected', () => {
  console.log(`[${new Date().toISOString()}] ${identity} desconectado`);
  process.exit(2);
});

const boot = await charger.start();
if (boot.status !== 'Accepted') {
  console.error(`BootNotification não aceito: ${boot.status}`);
  process.exit(3);
}

const shutdown = async () => {
  await charger.disconnect();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
