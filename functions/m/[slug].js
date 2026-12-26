// JMUT News — partilha por matéria no domínio próprio (modelo CNN)
// Cloudflare Pages Function. Destino no repositório: functions/m/[slug].js
// Link partilhado: https://noticias.jmutsocial.com.br/m/<slug>
// Robôs (WhatsApp, Facebook...) recebem foto grande + título + resumo;
// pessoas vão diretas para a matéria no site. Sem segredos: chave publishable.

const SUPABASE_URL = "https://tvwxarfvymxedyiegnsr.supabase.co";
const SUPABASE_KEY = "sb_publishable_142PfX9h9V-EAL50zp5E8g_skPUW6AI";
const SITE = "https://noticias.jmutsocial.com.br";
const IMAGEM_OFICIAL = SITE + "/partilha-jmut-news.jpg";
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

export async function onRequest(context) {
  const { request, params } = context;
  const url = new URL(request.url);
  const slug = decodeURIComponent(params.slug || "");
  const destino = slug
    ? SITE + "/#/materia/" + encodeURIComponent(slug)
    : SITE + "/";

  // Foto da matéria servida no domínio próprio (vem leve da função Supabase).
  if (url.searchParams.get("foto") === "1" && slug) {
    const r = await fetch(FOTO_BASE + encodeURIComponent(slug) + "&foto=1");
    return new Response(r.body, {
      status: r.status,
      headers: {
        "Content-Type": r.headers.get("Content-Type") || "image/jpeg",
        "Cache-Control": "public, max-age=86400",
      },
    });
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
  let imagem = IMAGEM_OFICIAL;
  if (m) {
    titulo = m.titulo + " — JMUT News";
    descricao = m.resumo || descricao;
    if (m.foto_url) {
      imagem = /^https?:\/\//.test(m.foto_url)
        ? m.foto_url
        : SITE + "/m/" + encodeURIComponent(slug) + "?foto=1";
    }
  }

  const html = `<!DOCTYPE html><html lang="pt"><head><meta charset="UTF-8">
<title>${esc(titulo)}</title>
<meta name="description" content="${esc(descricao)}">
<meta property="og:title" content="${esc(titulo)}">
<meta property="og:description" content="${esc(descricao)}">
<meta property="og:type" content="article">
<meta property="og:url" content="${esc(SITE + "/m/" + encodeURIComponent(slug))}">
<meta property="og:site_name" content="JMUT News">
<meta property="og:image" content="${esc(imagem)}">
<meta property="og:image:type" content="image/jpeg">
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
