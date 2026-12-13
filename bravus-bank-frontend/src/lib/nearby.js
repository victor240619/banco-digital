const validId = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const lifetime = 15 * 60 * 1000;

export function parseCharge(value, now = Date.now()) {
  if (typeof value !== 'string' || value.length > 96) throw Error('Código inválido.');
  const [tag, account, amount, expiry, id, ...extra] = value.split('|');
  if (tag !== 'VTX1' || !/^\d{6}$/.test(account) || !/^[1-9]\d{0,8}$/.test(amount)
      || !/^\d{13}$/.test(expiry) || !validId.test(id) || extra.length || /[\r\n]/.test(value)) {
    throw Error('Use uma cobrança Vantyx válida.');
  }
  if (+expiry <= now || +expiry > now + lifetime + 60000) throw Error('Cobrança vencida ou relógio incorreto.');
  return { account, cents: +amount, expires: +expiry, id, value };
}

export function makeCharge(account, input) {
  if (!/^(0|[1-9]\d{0,6})([,.]\d{1,2})?$/.test(input)) throw Error('Informe o valor com até duas casas decimais.');
  const [whole, fraction = ''] = input.split(/[,.]/);
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  if (!cents) throw Error('O valor deve ser positivo.');
  return parseCharge(['VTX1', account, cents, Date.now() + lifetime, crypto.randomUUID()].join('|'));
}

export async function verifyCharge(value, payer, service) {
  const charge = parseCharge(value);
  if (charge.account === payer) throw Error('Escolha outra conta.');
  const { data } = await service.resolveTransferDestination(charge.account);
  if (!data?.found || data.accountNumber !== charge.account || !data.name) throw Error('Confira a conta de destino.');
  return { ...parseCharge(value), name: data.name };
}

export async function settleCharge(approved, payer, service) {
  const current = await verifyCharge(approved.value, payer, service);
  if (['name', 'account', 'id', 'cents'].some(key => current[key] !== approved[key])) throw Error('Dados alterados.');
  const key = 'nearby-' + current.id;
  const { data } = await service.transfer(current.cents, current.account, 'Cobrança Vantyx', key);
  if (data?.provider !== 'BRAVUS_INTERNAL_LEDGER' || data.status !== 'COMPLETED' ||
      data.settlementStatus !== 'LIQUIDADA_CONFIRMADA' || data.order?.idempotencyKey !== key ||
      data.transaction?.amount !== current.cents || data.transaction?.destinationAccount !== current.account ||
      !data.receiptOrderId) throw Error('Resultado incerto.');
  return data.receiptOrderId;
}
