const headers = {
  'Cache-Control': 'private, no-store',
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer'
};

export default {
  async fetch(request, env) {
    if (!request.headers.get('oai-authenticated-user-id')) return new Response(null, { status: 401, headers });
    if (request.method !== 'GET') return new Response(null, { status: 405, headers });
    if (new URL(request.url).pathname !== '/') return new Response(null, { status: 404, headers });
    try {
      const counts = await env.DB.prepare(`SELECT
        (SELECT count(*) FROM imports) AS sources,
        (SELECT count(*) FROM accounts) AS accounts,
        (SELECT count(*) FROM transfers) AS transfers,
        (SELECT count(*) FROM reconciliation WHERE source_balance=ledger_balance) AS matches`).first();
      return new Response(`<!doctype html><html lang="pt-BR"><meta charset="utf-8">
        <meta name="viewport" content="width=device-width,initial-scale=1">
        <title>Vantyx · Recuperação</title>
        <style>
        *{box-sizing:border-box}body{background:#040b16;color:#f2f6ff;font:16px/1.55 system-ui;margin:0}
        main{max-width:800px;margin:9vh auto;padding:24px}header{letter-spacing:.28em;font-weight:650}
        h1{font-size:clamp(30px,6vw,47px);letter-spacing:-.045em;line-height:1.1;margin:52px 0 20px}
        p,dt{color:#acbed6}dl{background:#0b1728;border:1px solid #263956;border-radius:18px;padding:8px 24px;margin:32px 0}
        div{display:flex;align-items:center;justify-content:space-between;padding:16px 0}div+div{border-top:1px solid #203149}
        dd{font-size:24px;font-weight:600;margin:0}small{color:#8dbfff}strong{color:#ffc77e}
        </style><main><header>VANTYX BANK</header>
        <h1>Recuperação das contas</h1>
        <small>Ambiente privado · Somente leitura</small>
        <p>Esta base fica separada do site e do aplicativo. Os números abaixo mostram apenas os registros importados aqui.</p>
        <dl><div><dt>Fontes importadas</dt><dd>${counts.sources}</dd></div>
        <div><dt>Contas importadas</dt><dd>${counts.accounts}</dd></div>
        <div><dt>Transferências internas</dt><dd>${counts.transfers}</dd></div>
        <div><dt>Saldos conferidos sem diferença</dt><dd>${counts.matches}</dd></div></dl>
        <strong>${counts.sources ? 'Conferência necessária' : 'Aguardando cópia verificada da base original'}</strong>
        <p>O acesso de clientes e as movimentações estão desativados neste ambiente.</p></main></html>`,
        { headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8' } });
    } catch { return new Response('Base indisponível', { status: 503, headers }); }
  }
};
