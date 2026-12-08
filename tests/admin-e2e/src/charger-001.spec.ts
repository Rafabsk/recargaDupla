// Critério de saída da etapa 2: o administrador cadastra o CHARGER-001 pelo
// painel e acompanha ao vivo a recarga do carregador simulado (OCPP 1.6J,
// CitrineOS de verdade, backend de verdade, sessão de teste sem cobrança).
import { expect, test, type Page } from '@playwright/test';
import { SimulatedCharger } from '@recargadupla/charger-simulator';
import {
  ApiProcess,
  apiEnv,
  db,
  closeDb,
  env,
  randomCnpj,
  runMigrations,
  runToExit,
} from '@recargadupla/api-e2e/harness';
import { secretFromUri, totp } from '@recargadupla/api-e2e/totp';

const CHARGER_ID = process.env.CHARGER_ID ?? 'CHARGER-001';
const SHOTS = 'screenshots';
const api = new ApiProcess();
let charger: SimulatedCharger | undefined;

test.beforeAll(async () => {
  await runMigrations();
  const { rows } = await db().query(`select 1 from charging_stations where ocpp_identity = $1`, [
    CHARGER_ID,
  ]);
  if (rows.length > 0) {
    throw new Error(
      `${CHARGER_ID} já está cadastrado no banco do backend; este teste começa do zero (pnpm db:reset).`,
    );
  }
  await api.start();
});

test.afterAll(async () => {
  await charger?.disconnect().catch(() => undefined);
  await api.stop();
  await closeDb();
});

async function shot(page: Page, name: string) {
  await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true });
}

test('administrador cadastra o CHARGER-001 e acompanha a recarga ao vivo', async ({ page }) => {
  page.on('dialog', (d) => void d.accept());

  // 1. Administrador criado pela linha de comando, com senha temporária.
  const email = `admin-painel-${Date.now().toString(36)}@e2e.recargadupla.dev`;
  const cli = await runToExit(
    ['cli/create-admin.js', '--email', email, '--name', 'Administrador do Painel'],
    apiEnv(),
  );
  const temporary = /Senha temporária \(mostrada só agora\): (\S+)/.exec(cli.output)?.[1];
  expect(temporary, cli.output).toBeTruthy();

  // 2. Primeiro acesso: login, troca de senha, MFA com TOTP e códigos de recuperação.
  await page.goto('/');
  await expect(page).toHaveURL(/\/login$/);
  await page.getByLabel('E-mail').fill(email);
  await page.getByLabel('Senha', { exact: true }).fill(temporary!);
  await shot(page, '01-login');
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.getByRole('heading', { name: 'Defina sua senha' })).toBeVisible();
  const password = `Painel-E2E-${Date.now()}`;
  await page.getByLabel('Senha temporária').fill(temporary!);
  await page.getByLabel('Nova senha', { exact: true }).fill(password);
  await page.getByLabel('Repita a nova senha').fill(password);
  await page.getByRole('button', { name: 'Salvar senha' }).click();

  await expect(
    page.getByRole('heading', { name: 'Ative a verificação em duas etapas' }),
  ).toBeVisible();
  const uri = await page.getByTestId('totp-secret').getAttribute('data-uri');
  const secret = secretFromUri(uri!);
  await shot(page, '02-mfa');
  await page.getByLabel('Código', { exact: true }).fill(totp(secret));
  await page.getByRole('button', { name: 'Ativar' }).click();
  await expect(page.getByTestId('backup-codes').locator('li')).toHaveCount(10);
  await page.getByLabel('Guardei os códigos em um lugar seguro').check();
  await page.getByRole('button', { name: 'Ir para o painel' }).click();
  await expect(page.getByRole('heading', { name: 'Monitoramento' })).toBeVisible();
  await expect(page.getByTestId('live-status')).toHaveText('Ao vivo');

  // 3. Estabelecimento e unidade (dados do banco de teste).
  const tradeName = `Posto Painel E2E ${Date.now().toString(36)}`;
  await page.getByRole('link', { name: 'Estabelecimentos' }).click();
  await page.getByRole('button', { name: 'Novo estabelecimento' }).click();
  await page.getByLabel('CNPJ').fill('11.111.111/1111-11');
  await page.getByRole('button', { name: 'Salvar' }).click();
  // Validação no navegador, antes de chamar a API.
  await expect(page.getByText('informe a razão social')).toBeVisible();
  await expect(page.getByText('CNPJ inválido')).toBeVisible();
  await page.getByLabel('Razão social').fill(`${tradeName} Ltda`);
  await page.getByLabel('Nome fantasia').fill(tradeName);
  await page.getByLabel('CNPJ').fill(randomCnpj());
  await page.getByRole('button', { name: 'Salvar' }).click();
  await page.getByRole('link', { name: tradeName }).click();
  await page.getByRole('button', { name: 'Nova unidade' }).click();
  await page.getByLabel('Nome da unidade').fill('Unidade Centro');
  await page.getByLabel('CEP').fill('01001-000');
  await page.getByLabel('Logradouro').fill('Praça da Sé');
  await page.getByLabel('Número', { exact: true }).fill('100');
  await page.getByLabel('Bairro').fill('Sé');
  await page.getByLabel('Cidade').fill('São Paulo');
  await page.getByLabel('UF').selectOption('SP');
  await page.getByRole('button', { name: 'Salvar unidade' }).click();
  await expect(page.getByRole('cell', { name: 'Unidade Centro' })).toBeVisible();

  // 4. Cadastro do CHARGER-001 (CitrineOS + backend), senha OCPP gerada.
  await page.getByRole('link', { name: 'Carregadores' }).click();
  await page.getByRole('link', { name: 'Cadastrar carregador' }).click();
  await page.getByLabel('Estabelecimento', { exact: true }).selectOption({ label: tradeName });
  await page.getByLabel('Unidade', { exact: true }).selectOption({ index: 1 });
  await page.getByLabel('Identificador OCPP').fill(CHARGER_ID);
  await page.getByLabel('Tipo', { exact: true }).selectOption('TYPE_2');
  await page.getByLabel('Potência máxima (kW)').fill('7,4');
  await shot(page, '03-cadastro-carregador');
  await page.getByRole('button', { name: 'Cadastrar' }).click();
  await expect(page.getByTestId('registered-identity')).toHaveText(CHARGER_ID);
  const ocppPassword = (await page.getByTestId('station-password').textContent())!.trim();
  expect(ocppPassword).toMatch(/^.{24,40}$/);
  await shot(page, '04-carregador-cadastrado');

  // QR Code do conector, pronto para imprimir.
  await page.getByRole('link', { name: 'Ver carregador e QR Codes' }).click();
  const qr = page.getByRole('img', { name: 'QR Code do conector 1' });
  await expect(qr).toBeVisible();
  await expect
    .poll(() => qr.evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(0);
  await expect(page.getByTestId('qr-code')).toHaveText(/^[2-9A-HJ-NP-Z]{10}$/);
  await shot(page, '05-qr-codes');

  // 5. O carregador (simulado) liga com a senha gerada. O painel não recarrega:
  //    as mudanças chegam pelo WebSocket.
  await page.getByRole('link', { name: 'Monitoramento' }).click();
  const card = page.getByTestId(`station-${CHARGER_ID}`);
  await expect(card.getByTestId('connectivity')).toHaveText('Offline');
  charger = new SimulatedCharger({
    endpoint: env.wsUrl,
    identity: CHARGER_ID,
    password: ocppPassword,
    meterIntervalMs: 1000,
  });
  await charger.start();
  const live = { timeout: 10_000 }; // menor que o intervalo de segurança (30 s)
  await expect(card.getByTestId('connectivity')).toHaveText('Online', live);
  await expect(card.getByTestId('connector-status')).toHaveText('Disponível', live);

  // 6. Sessão de teste sem cobrança: só conta como iniciada com o StartTransaction.
  await card.getByRole('button', { name: 'Iniciar sessão de teste' }).click();
  await expect(card.getByTestId('session-state')).toHaveText('Carregando', live);
  const energy = card.getByTestId('energy');
  await expect(energy).toHaveText(/kWh/);
  const first = await energy.textContent();
  await expect(energy).not.toHaveText(first!, live);
  await shot(page, '06-recarga-ao-vivo');

  // 7. Encerramento pelo painel: a sessão fecha com a energia medida pelo carregador.
  await card.getByRole('button', { name: 'Encerrar recarga' }).click();
  await expect(card.getByTestId('session-state')).toHaveCount(0, live);
  await expect(card.getByTestId('connector-status')).toHaveText('Disponível', live);

  await page.getByRole('link', { name: 'Sessões' }).click();
  const row = page.getByRole('row').filter({ hasText: CHARGER_ID }).first();
  await expect(row.getByTestId('session-state')).toHaveText('Concluída');
  await row.getByRole('link').first().click();
  await expect(page.getByTestId('timeline')).toContainText('Carregando → Encerrando');
  await expect(page.getByTestId('timeline')).toContainText('Liquidando → Concluída');
  await shot(page, '07-sessao-concluida');

  const { rows } = await db().query(
    `select s.state, s.energy_wh, s.meter_stop_wh - s.meter_start_wh as medida
       from charging_sessions s join charging_stations st on st.id = s.station_id
      where st.ocpp_identity = $1`,
    [CHARGER_ID],
  );
  expect(rows).toHaveLength(1);
  expect(rows[0].state).toBe('COMPLETED');
  expect(rows[0].energy_wh).toBe(rows[0].medida);
  expect(Number(rows[0].energy_wh)).toBeGreaterThan(0);
});
