import React, { useEffect, useRef, useState } from 'react';
import { Capacitor, registerPlugin } from '@capacitor/core';
import QRCode from 'qrcode';
import jsQR from 'jsqr';
import { makeCharge, parseCharge, verifyCharge, settleCharge } from '../lib/nearby';
import { userService } from '../services/api';

const nfc = registerPlugin('VantyxNfc');
const native = Capacitor.isPluginAvailable('VantyxNfc');
const reais = value => (value / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

function Camera({ receive, fail }) {
  const video = useRef(null);
  useEffect(() => {
    let stopped = false, stream, timer;
    async function start() {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } } });
        if (stopped) return stream.getTracks().forEach(track => track.stop());
        const el = video.current;
        el.srcObject = stream;
        await el.play();
        if (stopped) return;
        const canvas = document.createElement('canvas');
        canvas.width = 720;
        canvas.height = Math.round(720 * el.videoHeight / el.videoWidth);
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        timer = setInterval(() => {
          ctx.drawImage(el, 0, 0, canvas.width, canvas.height);
          const frame = ctx.getImageData(0, 0, canvas.width, canvas.height);
          const result = jsQR(frame.data, frame.width, frame.height);
          if (result) receive(result.data);
        }, 220);
      } catch { if (!stopped) fail(); }
    }
    start();
    return () => {
      stopped = true;
      clearInterval(timer);
      stream?.getTracks().forEach(track => track.stop());
    };
  }, []);
  return <video muted playsInline ref={video} className="mx-auto max-h-64 rounded-xl" />;
}

export default function NearbyPayment({ account, enabled, reload }) {
  const [amount, setAmount] = useState('');
  const [qr, setQr] = useState('');
  const [request, setRequest] = useState(null);
  const [scanning, setScanning] = useState(false);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const storageKey = 'vtx.pending.' + account;
  const stop = () => { if (native) nfc.stop().catch(() => {}); };
  useEffect(() => {
    try {
      const saved = localStorage.getItem(storageKey);
      if (saved) setRequest(parseCharge(saved));
    } catch { try { localStorage.removeItem(storageKey); } catch { /* disabled */ } }
    return stop;
  }, [storageKey]);
  useEffect(() => {
    if (!request) return;
    const timer = setTimeout(() => {
      clear();
      setNotice('Cobrança vencida. Confira o extrato antes de pedir outra.');
    }, Math.max(0, request.expires - Date.now()));
    return () => clearTimeout(timer);
  }, [request]);
  function clear() {
    stop();
    setScanning(false);
    setRequest(null);
    setNotice('');
    setQr('');
    try { localStorage.removeItem(storageKey); } catch { /* disabled */ }
  }
  async function run(fn, message) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setNotice('');
    try { await fn(); } catch { setNotice(message); }
    finally { lock.current = false; setBusy(false); }
  }
  function receive(raw) {
    setScanning(false);
    try {
      const charge = parseCharge(raw);
      if (charge.account === account) throw Error();
      setRequest(charge);
      setNotice('');
    } catch { setNotice('Confira o código, o vencimento e a conta de destino.'); }
  }
  const issue = () => run(async () => {
    const charge = makeCharge(account, amount);
    const image = await QRCode.toDataURL(charge.value, { width: 280, errorCorrectionLevel: 'M' });
    setQr(image);
    setRequest(charge);
  }, 'Confira o valor e use até duas casas decimais.');
  const check = () => run(async () => {
    setRequest(await verifyCharge(request.value, account, userService));
  }, 'Não foi possível validar o recebedor. Confira a conexão e a cobrança.');
  const pay = () => run(async () => {
    const receipt = await settleCharge(request, account, userService);
    clear();
    setNotice('Pagamento confirmado. Comprovante ' + receipt + '.');
    reload();
  }, 'Pagamento sem confirmação. Confira o extrato antes de tentar novamente.');
  if (!/^\d{6}$/.test(account)) return null;
  return <details className="card-premium mt-5 p-4" onToggle={event => {
    if (!event.currentTarget.open) { stop(); setScanning(false); }
  }}>
    <summary className="cursor-pointer font-semibold">Pagar e receber · QR Code e NFC</summary>
    <p className="mt-2 text-sm text-ink-300">Troque cobranças Vantyx sem internet com a conta aberta. Para concluir, conecte-se e confirme. Confira o crédito no extrato.</p>
    <fieldset disabled={busy} className="mt-3 flex min-w-0 flex-wrap items-center gap-3">
      {!request && !scanning && <>
        <input className="form-input" inputMode="decimal" aria-label="Valor a receber em reais" placeholder="R$ 0,00" value={amount} maxLength={10} onChange={e => setAmount(e.target.value)} />
        <button type="button" className="btn-primary" onClick={issue}>Gerar cobrança</button>
        <button type="button" className="btn-secondary" onClick={() => { setNotice(''); setScanning(true); }}>Ler QR Code</button>
        {native && <button type="button" className="btn-secondary" onClick={() => run(async () => {
          setNotice('Aproxime os celulares desbloqueados por até 30 segundos.');
          receive((await nfc.read()).value);
        }, 'Leitura encerrada. Verifique o NFC ou use o QR Code.')}>Ler por NFC</button>}
      </>}
      {scanning && <Camera receive={receive} fail={() => { setScanning(false); setNotice('Permita o acesso à câmera para ler o código.'); }} />}
      {request && <>
        <div className="w-full text-sm">
          <strong className="block text-xl">{reais(request.cents)}</strong>
          {qr ? 'A receber' : 'Pendente de pagamento'} · Conta {request.account} · Até {new Date(request.expires).toLocaleTimeString('pt-BR')}
        </div>
        {qr ? <>
          <img className="mx-auto rounded-xl" src={qr} alt="QR Code de cobrança Vantyx" />
          {native && <button type="button" className="btn-secondary" onClick={() => run(async () => {
            await nfc.offer({ value: parseCharge(request.value).value });
            setNotice('Aproxime o outro celular em até 30 segundos.');
          }, 'NFC indisponível. Use o QR Code.')}>Compartilhar por NFC</button>}
        </> : <>
          <button type="button" className="btn-secondary" onClick={() => run(() => {
            localStorage.setItem(storageKey, parseCharge(request.value).value);
            setNotice('Pendente neste aparelho até o vencimento. Volte aqui para confirmar.');
          }, 'Não foi possível guardar a cobrança.')}>Guardar neste aparelho</button>
          {request.name ? <button type="button" className="btn-primary" disabled={!enabled} onClick={pay}>Confirmar {reais(request.cents)} para {request.name}</button>
            : <button type="button" className="btn-primary" disabled={!enabled} onClick={check}>Conferir recebedor online</button>}
          {!enabled && <p>Saídas indisponíveis para esta conta.</p>}
        </>}
      </>}
      {(request || scanning) && <button type="button" className="btn-secondary" onClick={clear}>Descartar</button>}
    </fieldset>
    <p role="status" className="mt-2 text-sm">{notice}</p>
  </details>;
}
