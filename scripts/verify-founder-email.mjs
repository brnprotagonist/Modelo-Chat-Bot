import { createServer } from 'node:http';
import process from 'node:process';
import { URL } from 'node:url';
import console from 'node:console';
import { setTimeout } from 'node:timers';

const origin = 'http://127.0.0.1:5173';
const authUrl = process.env.NEON_AUTH_BASE_URL;
if (!authUrl || new URL(authUrl).protocol !== 'https:') {
  throw new Error('Configure NEON_AUTH_BASE_URL para o ambiente que sera verificado.');
}

const page = `<!doctype html><html lang="pt-BR"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Confirmar e-mail da Pulso</title>
<style>body{font:18px system-ui;max-width:440px;margin:12vh auto;padding:24px;background:#111827;color:#f9fafb}input,button{box-sizing:border-box;display:block;width:100%;padding:14px;margin:12px 0;font:inherit}button{cursor:pointer}p{line-height:1.5}</style>
<h1>Confirme seu e-mail</h1>
<p>Digite o e-mail do seu cadastro e o código recebido do Neon. O código não será exibido no chat nem salvo em logs.</p>
<form><label>E-mail<input name="email" type="email" autocomplete="email" required></label>
<label>Código recebido<input name="otp" inputmode="numeric" autocomplete="one-time-code" required maxlength="20"></label>
<button>Confirmar e-mail</button></form><p role="status" id="result"></p>
<script>document.querySelector('form').addEventListener('submit',async event=>{
event.preventDefault();const form=event.currentTarget;const button=form.querySelector('button');const result=document.getElementById('result');button.disabled=true;result.textContent='Confirmando…';
try{const response=await fetch('/verify',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(Object.fromEntries(new FormData(form)))});if(!response.ok)throw new Error();form.reset();form.hidden=true;result.textContent='E-mail confirmado. Volte ao chat para continuar com o login no painel.';}catch{result.textContent='Não foi possível confirmar. Confira o código mais recente e tente novamente.';}finally{button.disabled=false;}});</script></html>`;

const server = createServer(async (request, response) => {
  response.setHeader('cache-control', 'no-store');
  response.setHeader('x-content-type-options', 'nosniff');
  response.setHeader('referrer-policy', 'no-referrer');
  if (request.headers.host !== '127.0.0.1:5173') {
    response.writeHead(403).end();
    return;
  }
  if (request.method === 'GET' && request.url === '/') {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(page);
    return;
  }
  if (request.method !== 'POST' || request.url !== '/verify' || request.headers.origin !== origin) {
    response.writeHead(403).end();
    return;
  }
  try {
    let body = '';
    for await (const chunk of request) {
      body += chunk.toString();
      if (body.length > 1024) {
        response.writeHead(413).end();
        return;
      }
    }
    const { email, otp } = JSON.parse(body);
    if (
      typeof email !== 'string' ||
      !email.includes('@') ||
      typeof otp !== 'string' ||
      !/^\d{4,20}$/.test(otp)
    ) {
      response.writeHead(400).end();
      return;
    }
    const upstream = await globalThis.fetch(
      authUrl.replace(/\/$/, '') + '/email-otp/verify-email',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin },
        body: JSON.stringify({ email, otp }),
        signal: globalThis.AbortSignal.timeout(15000),
      },
    );
    await upstream.arrayBuffer();
    response.writeHead(upstream.ok ? 200 : 400).end();
    if (upstream.ok) console.log('EMAIL_VERIFIED');
  } catch {
    response.writeHead(502).end();
  }
});
server.listen(5173, '127.0.0.1');
setTimeout(() => server.close(), 30 * 60_000).unref();
