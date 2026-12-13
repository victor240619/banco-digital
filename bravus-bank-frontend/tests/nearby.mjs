import assert from 'node:assert/strict';
import QRCode from 'qrcode';
import jsQR from 'jsqr';
import { makeCharge, parseCharge, verifyCharge, settleCharge } from '../src/lib/nearby.js';

const request = makeCharge('100001', '1,05');
assert.equal(request.cents, 105);
assert.equal(makeCharge('100001', '0.01').cents, 1);
assert.notEqual(makeCharge('100001', '1.05').id, request.id);
for (const input of ['1e4','0','0.001','1.235','10000000','-1','+1','']) assert.throws(() => makeCharge('100001', input));
for (const input of ['https://example.invalid', request.value + '|', request.value.replace('105|','0|'), request.value.replace('VTX1','VTX2'), null]) {
  assert.throws(() => parseCharge(input));
}
assert.throws(() => parseCharge(request.value, request.expires));
assert.throws(() => parseCharge(request.value, request.expires - 1000000));
const qr = QRCode.create(request.value, { errorCorrectionLevel: 'M' }).modules;
const width = (qr.size + 8) * 5;
const pixels = new Uint8ClampedArray(width * width * 4).fill(255);
for (let i = 0; i < width * width; i++) {
  const x = Math.floor((i % width) / 5) - 4;
  const y = Math.floor(i / width / 5) - 4;
  if (x >= 0 && y >= 0 && x < qr.size && y < qr.size && qr.get(y,x)) pixels.fill(0, i * 4, i * 4 + 3);
}
assert.deepEqual(parseCharge(jsQR(pixels, width, width).data), request);
const ledger = new Map();
const service = {
  resolveTransferDestination: async accountNumber => ({ data: { found: true, name: 'Fixture', accountNumber } }),
  transfer: async (amount, destinationAccount, description, idempotencyKey) => {
    if (!ledger.has(idempotencyKey)) ledger.set(idempotencyKey, {
      data: { provider: 'BRAVUS_INTERNAL_LEDGER', status: 'COMPLETED', settlementStatus: 'LIQUIDADA_CONFIRMADA',
        transaction: { amount, destinationAccount }, order: { idempotencyKey }, receiptOrderId: 123 }
    });
    return ledger.get(idempotencyKey);
  }
};
const payer = '100002';
await assert.rejects(verifyCharge(request.value, request.account, service));
const verified = await verifyCharge(request.value, payer, service);
await assert.rejects(settleCharge({ ...verified, cents: 900 }, payer, service));
await assert.rejects(settleCharge({ ...verified, name: 'Other' }, payer, service));
assert.equal(ledger.size, 0);
await assert.rejects(settleCharge(verified, payer, { ...service, transfer: async () => ({data:'<html>'}) }));
await assert.rejects(settleCharge(verified, payer, { ...service, transfer: async (...args) => {
  await service.transfer(...args);
  throw Error('timeout');
} }));
assert.deepEqual(await Promise.all([1,2].map(() => settleCharge(verified, payer, service))), [123,123]);
assert.equal(ledger.size, 1);
assert.ok(ledger.has('nearby-' + request.id));
console.log('PASS offline QR round trip, expiry, integer cents, verification, timeout and stable retry key');
