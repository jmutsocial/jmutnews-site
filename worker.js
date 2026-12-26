// JMUT News — site + partilha por matéria no domínio próprio (modelo CNN)
// Cloudflare Worker com static assets. Destino no repositório: worker.js (raiz)
// O site (index.html e ficheiros da raiz) é servido como static assets;
// só os pedidos /m/<slug> passam por este código:
// robôs (WhatsApp, Facebook...) recebem foto grande + título + resumo;
// pessoas vão diretas para a matéria. Sem segredos: chave publishable.

const SUPABASE_URL = "https://tvwxarfvymxedyiegnsr.supabase.co";
const SUPABASE_KEY = "sb_publishable_142PfX9h9V-EAL50zp5E8g_skPUW6AI";
const FOTO_BASE = SUPABASE_URL + "/functions/v1/partilhar?m=";

const esc = (s) =>
  String(s ?? "").replace(/[&<>"]/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

const ROBOS =
  /whatsapp|facebookexternalhit|facebookcatalog|facebot|meta-external|twitterbot|telegrambot|linkedinbot|discordbot|slackbot|slack-imgproxy|pinterest|skypeuripreview|vkshare|viber|kakaotalk|line-poker|embedly|redditbot|applebot|googlebot|bingbot|duckduckbot|yandex|baiduspider|mastodon|iframely|quora link preview|outbrain|w3c_validator|bot|crawler|spider/i;

async function buscarMateria(slug) {
  const r = await fetch(SUPABASE_URL + "/rest/v1/rpc/api", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: SUPABASE_KEY,
      Authorization: "Bearer " + SUPABASE_KEY,
    },
    body: JSON.stringify({ p: { acao: "materia", slug } }),
  });
  const j = await r.json().catch(() => null);
  return j?.materia || null;
}

async function partilha(request, url) {
  const slug = decodeURIComponent(url.pathname.slice(3)).replace(/\/+$/, "");
  const origem = url.origin;
  const destino = slug
    ? origem + "/#/materia/" + encodeURIComponent(slug)
    : origem + "/";

  // Foto da matéria servida no domínio próprio (vem leve da função Supabase).
  if (url.searchParams.get("foto") === "1" && slug) {
    const r = await fetch(FOTO_BASE + encodeURIComponent(slug) + "&foto=1");
    const headers = {
      "Content-Type": r.headers.get("Content-Type") || "image/jpeg",
      "Cache-Control": "public, max-age=86400",
    };
    const tamanho = r.headers.get("Content-Length");
    if (tamanho) headers["Content-Length"] = tamanho;
    return new Response(r.body, { status: r.status, headers });
  }

  // Pessoa a clicar: direta para a matéria, sem ver código.
  if (!ROBOS.test(request.headers.get("user-agent") || "")) {
    return Response.redirect(destino, 302);
  }

  let m = null;
  if (slug) {
    try { m = await buscarMateria(slug); } catch (e) { /* mantém oficiais */ }
  }

  let titulo = "JMUT News — 24/24 na órbita da Mensagem do Último Tempo";
  let descricao = "Mensagem, entrevistas, testemunhos e transmissões ao vivo.";
  let imagem = origem + "/partilha-jmut-news.jpg";
  let tipoImagem = "image/jpeg";
  if (m) {
    titulo = m.titulo + " — JMUT News";
    descricao = m.resumo || descricao;
    if (m.foto_url) {
      if (/^https?:\/\//.test(m.foto_url)) {
        imagem = m.foto_url;
        tipoImagem = "";
      } else {
        imagem = origem + "/m/" + encodeURIComponent(slug) + "?foto=1";
      }
    }
  }

  const html = `<!DOCTYPE html><html lang="pt"><head><meta charset="UTF-8">
<title>${esc(titulo)}</title>
<meta name="description" content="${esc(descricao)}">
<meta property="og:title" content="${esc(titulo)}">
<meta property="og:description" content="${esc(descricao)}">
<meta property="og:type" content="article">
<meta property="og:url" content="${esc(origem + "/m/" + encodeURIComponent(slug))}">
<meta property="og:site_name" content="JMUT News">
<meta property="og:image" content="${esc(imagem)}">
${tipoImagem ? `<meta property="og:image:type" content="${tipoImagem}">` : ""}
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(titulo)}">
<meta name="twitter:description" content="${esc(descricao)}">
<meta name="twitter:image" content="${esc(imagem)}">
</head><body><p><a href="${esc(destino)}">${esc(titulo)}</a></p></body></html>`;

  return new Response(html, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "public, max-age=300",
      "Vary": "User-Agent",
    },
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/m" || url.pathname.startsWith("/m/")) {
      return partilha(request, url);
    }
    // Todo o resto é o site: index.html e ficheiros da raiz do repositório.
    return env.ASSETS.fetch(request);
  },
};
