// JMUT News — site, painel, API D1 e partilha por matéria
// Cloudflare Worker com static assets.
// Produção atual continua separada até este código ser testado e aprovado.
// Secrets necessários no Worker: PANEL_PASSWORD (só para o primeiro login;
// depois a senha fica guardada como hash na base D1).
// Binding necessário: DB -> D1 jmutnews-db. Assets: ASSETS.

const CATEGORIAS = [
  "Mensagem",
  "Entrevistas",
  "Domingo Especial",
  "Testemunhos",
  "Mundo Cristão",
  "Agenda",
];
const EMAIL_PADRAO = "newsjmut@gmail.com";
const SUPABASE_URL = "https://tvwxarfvymxedyiegnsr.supabase.co";
const SUPABASE_KEY = "sb_publishable_142PfX9h9V-EAL50zp5E8g_skPUW6AI";

// Fotos das 14 matérias atuais ficam no GitHub/Cloudflare Assets,
// leves e sem consumir a base de dados nem pedir cartão.
const FOTOS_IMPORTADAS = {
  "rdc-kinshasa-oracao-pela-nacao-pastor-carlos-baruti-participa-na-cerimonia":
    "/fotos/01-carlos-baruti-kinshasa.jpg",
  "dor-e-luto-na-mensagem-do-ultimo-tempo": "/fotos/02-luto-kinshasa.jpg",
  "patrice-mubiayi-fala-sobre-o-seu-estado-de-saude-e-pede-oracoes":
    "/fotos/03-patrice-mubiayi.jpg",
  "sem-comentarios-pastor-miracle-beni-compara-vestido-da-esposa-ao-da-irma-meda":
    "/fotos/04-miracle-beni-meda.jpg",
  "pastor-grace-mutombo-esclarece-idade-do-pregador-blanchard-ele-nao-e-menor-e-pai":
    "/fotos/05-grace-mutombo-blanchard.jpg",
  "24-de-dezembro-de-1965-o-dia-em-que-o-profeta-william-marrion-branham-partiu":
    "/fotos/06-branham-tumulo.jpg",
  "neste-dia-27-de-dezembro-na-historia-da-mensagem":
    "/fotos/07-neste-dia-tabernaculo.jpg",
  "pao-e-vinho-de-comunhao": "/fotos/08-pao-vinho-comunhao.jpg",
  "irmao-jose-branham-o-nosso-absoluto-e-apertar-o-play":
    "/fotos/09-jose-branham-absoluto.jpg",
  "feliz-aniversario-oseias-wazaka": "/fotos/10-oseias-aniversario.jpg",
  "pastor-lifoko-du-ciel-deus-prove-as-nossas-necessidades-nao-temais":
    "/fotos/11-lifoko-du-ciel.jpg",
  "as-irmas-em-cristo-no-tabernaculo-kazimia":
    "/fotos/12-irmas-tabernaculo-kazimia.jpg",
  "pastor-robert-ndaya-sobre-a-verdadeira-data-do-nascimento-de-jesus-cristo":
    "/fotos/13-robert-ndaya-nascimento-jesus.jpg",
  "luanda-angola-oficialmente-noivos-irma-isabel-muanza":
    "/fotos/14-isabel-muanza-noivos.jpg",
};

const ROBOS =
  /whatsapp|facebookexternalhit|facebookcatalog|facebot|meta-external|twitterbot|telegrambot|linkedinbot|discordbot|slackbot|slack-imgproxy|pinterest|skypeuripreview|vkshare|viber|kakaotalk|line-poker|embedly|redditbot|applebot|googlebot|bingbot|duckduckbot|yandex|baiduspider|mastodon|iframely|quora link preview|outbrain|w3c_validator|bot|crawler|spider/i;

let schemaPromise = null;

const esc = (s) =>
  String(s ?? "").replace(/[&<>"]/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
const ok = (extra = {}) => json({ ok: true, ...extra });
const erro = (mensagem, status = 400) =>
  json({ ok: false, erro: mensagem }, status);

function agoraIso() {
  return new Date().toISOString();
}
function texto(v, max = 100000) {
  return String(v ?? "").trim().slice(0, max);
}
function slugBase(titulo) {
  const s = titulo
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80)
    .replace(/-+$/g, "");
  return s || "materia";
}
function fotoPublica(row) {
  const foto = String(row?.foto || "");
  if (!foto) return "";
  if (foto.startsWith("data:")) {
    const versao = encodeURIComponent(String(row.updated || row.created || "1"));
    return `/foto/${encodeURIComponent(row.slug)}.jpg?v=${versao}`;
  }
  return foto;
}
function materiaPublica(row, completa = false) {
  const m = {
    id: row.slug,
    titulo: row.title || "",
    slug: row.slug,
    resumo: row.resumo || "",
    categoria: row.categoria || "",
    foto_url: fotoPublica(row),
    video_url: row.video_url || "",
    estado: row.status || "rascunho",
    destaque: !!row.destaque,
    visualizacoes: Number(row.visualizacoes || 0),
    publicado_em: row.publicado_em || row.created || null,
    criado_em: row.created || null,
    atualizado_em: row.updated || null,
  };
  if (completa) m.texto = row.texto || "";
  return m;
}

async function garantirSchema(env) {
  if (!env.DB) throw new Error("Base D1 não ligada ao Worker (binding DB).");
  if (!schemaPromise) {
    schemaPromise = (async () => {
      await env.DB.prepare(
        `CREATE TABLE IF NOT EXISTS articles (
          slug TEXT PRIMARY KEY,
          title TEXT NOT NULL,
          resumo TEXT,
          texto TEXT,
          categoria TEXT,
          foto TEXT,
          status TEXT NOT NULL DEFAULT 'rascunho',
          destaque INTEGER NOT NULL DEFAULT 0,
          created TEXT NOT NULL DEFAULT (datetime('now')),
          updated TEXT NOT NULL DEFAULT (datetime('now'))
        )`
      ).run();

      const info = await env.DB.prepare("PRAGMA table_info(articles)").all();
      const colunas = new Set((info.results || []).map((r) => r.name));
      const acrescentar = [
        ["visualizacoes", "INTEGER NOT NULL DEFAULT 0"],
        ["video_url", "TEXT NOT NULL DEFAULT ''"],
        ["foto_partilha", "TEXT NOT NULL DEFAULT ''"],
        ["publicado_em", "TEXT"],
      ];
      for (const [nome, tipo] of acrescentar) {
        if (!colunas.has(nome)) {
          await env.DB.prepare(
            `ALTER TABLE articles ADD COLUMN ${nome} ${tipo}`
          ).run();
        }
      }

      await env.DB.batch([
        env.DB.prepare(
          `CREATE TABLE IF NOT EXISTS configuracao (
            chave TEXT PRIMARY KEY,
            valor TEXT NOT NULL DEFAULT ''
          )`
        ),
        env.DB.prepare(
          `CREATE TABLE IF NOT EXISTS admins (
            email TEXT PRIMARY KEY,
            senha_hash TEXT NOT NULL,
            criado_em TEXT NOT NULL DEFAULT (datetime('now'))
          )`
        ),
        env.DB.prepare(
          `CREATE TABLE IF NOT EXISTS sessoes_revogadas (
            token_hash TEXT PRIMARY KEY,
            expira_em TEXT NOT NULL
          )`
        ),
        env.DB.prepare(
          `CREATE TABLE IF NOT EXISTS tentativas_login (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            email TEXT NOT NULL,
            tentado_em TEXT NOT NULL DEFAULT (datetime('now'))
          )`
        ),
        env.DB.prepare(
          `CREATE INDEX IF NOT EXISTS articles_estado_data_idx
           ON articles (status, publicado_em DESC, created DESC)`
        ),
        env.DB.prepare(
          `CREATE INDEX IF NOT EXISTS articles_categoria_idx
           ON articles (categoria, status, publicado_em DESC, created DESC)`
        ),
        env.DB.prepare(
          `INSERT OR IGNORE INTO configuracao (chave, valor) VALUES
           ('versiculo', 'Lâmpada para os meus pés é a tua palavra e luz para o meu caminho.'),
           ('versiculo_ref', 'Salmos 119:105'),
           ('ao_vivo_url', ''),
           ('ao_vivo_titulo', 'JMUT News ao vivo')`
        ),
      ]);
    })().catch((e) => {
      schemaPromise = null;
      throw e;
    });
  }
  return schemaPromise;
}

async function lerConfig(env) {
  const r = await env.DB.prepare(
    "SELECT chave, valor FROM configuracao"
  ).all();
  const config = {
    versiculo: "",
    versiculo_ref: "",
    ao_vivo_url: "",
    ao_vivo_titulo: "",
  };
  for (const row of r.results || []) {
    if (Object.hasOwn(config, row.chave)) config[row.chave] = row.valor || "";
  }
  return config;
}

const encoder = new TextEncoder();
function bytesParaBase64Url(bytes) {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
function base64UrlParaBytes(s) {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/") +
    "=".repeat((4 - (s.length % 4)) % 4);
  const bin = atob(b64);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}
function igualSeguro(a, b) {
  const x = encoder.encode(String(a));
  const y = encoder.encode(String(b));
  let diff = x.length ^ y.length;
  const n = Math.max(x.length, y.length);
  for (let i = 0; i < n; i++) diff |= (x[i] || 0) ^ (y[i] || 0);
  return diff === 0;
}
async function sha256Hex(s) {
  const hash = await crypto.subtle.digest("SHA-256", encoder.encode(s));
  return [...new Uint8Array(hash)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}
async function hashSenha(senha, saltHex = null) {
  const salt = saltHex
    ? Uint8Array.from(saltHex.match(/../g).map((h) => parseInt(h, 16)))
    : crypto.getRandomValues(new Uint8Array(16));
  const chave = await crypto.subtle.importKey(
    "raw",
    encoder.encode(senha),
    "PBKDF2",
    false,
    ["deriveBits"]
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt, iterations: 20000, hash: "SHA-256" },
    chave,
    256
  );
  const saltOut = [...salt].map((b) => b.toString(16).padStart(2, "0")).join("");
  const hashOut = [...new Uint8Array(bits)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return `pbkdf2$20000$${saltOut}$${hashOut}`;
}
async function verificarSenha(senha, guardado) {
  const partes = String(guardado || "").split("$");
  if (partes.length !== 4 || partes[0] !== "pbkdf2") return false;
  const calculado = await hashSenha(senha, partes[2]);
  return igualSeguro(calculado, guardado);
}
async function assinar(payload, segredo) {
  const chave = await crypto.subtle.importKey(
    "raw",
    encoder.encode(segredo),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const assinatura = await crypto.subtle.sign(
    "HMAC",
    chave,
    encoder.encode(payload)
  );
  return bytesParaBase64Url(new Uint8Array(assinatura));
}
async function criarToken(email, senhaHash) {
  const payload = bytesParaBase64Url(
    encoder.encode(
      JSON.stringify({
        email,
        exp: Math.floor(Date.now() / 1000) + 7 * 24 * 60 * 60,
        nonce: crypto.randomUUID(),
      })
    )
  );
  return payload + "." + (await assinar(payload, senhaHash));
}
async function validarToken(env, token) {
  const [payload, assinatura] = String(token || "").split(".");
  if (!payload || !assinatura) return null;
  let dados;
  try {
    dados = JSON.parse(new TextDecoder().decode(base64UrlParaBytes(payload)));
  } catch {
    return null;
  }
  if (!dados.email || !dados.exp || dados.exp < Date.now() / 1000) return null;
  const admin = await env.DB.prepare(
    "SELECT email, senha_hash FROM admins WHERE lower(email)=lower(?)"
  )
    .bind(dados.email)
    .first();
  if (!admin) return null;
  const esperado = await assinar(payload, admin.senha_hash);
  if (!igualSeguro(assinatura, esperado)) return null;
  const revogada = await env.DB.prepare(
    "SELECT token_hash FROM sessoes_revogadas WHERE token_hash=?"
  )
    .bind(await sha256Hex(token))
    .first();
  if (revogada) return null;
  return admin;
}

async function acaoLogin(env, p) {
  const email = texto(p.email, 200).toLowerCase();
  const senha = String(p.senha || "");
  const emailEsperado = texto(env.PANEL_EMAIL || EMAIL_PADRAO, 200).toLowerCase();
  if (!email || !senha) return erro("Email ou senha incorretos.", 401);

  const recentes = await env.DB.prepare(
    `SELECT COUNT(*) AS total FROM tentativas_login
     WHERE email=? AND tentado_em >= datetime('now', '-15 minutes')`
  )
    .bind(email)
    .first();
  if (Number(recentes?.total || 0) >= 10) {
    return erro("Muitas tentativas. Aguarde 15 minutos e tente outra vez.", 429);
  }

  let admin = await env.DB.prepare(
    "SELECT email, senha_hash FROM admins WHERE lower(email)=lower(?)"
  )
    .bind(email)
    .first();

  let valida = false;
  if (admin) {
    valida = await verificarSenha(senha, admin.senha_hash);
  } else if (
    email === emailEsperado &&
    env.PANEL_PASSWORD &&
    igualSeguro(senha, env.PANEL_PASSWORD)
  ) {
    const senhaHash = await hashSenha(senha);
    await env.DB.prepare(
      "INSERT INTO admins (email, senha_hash) VALUES (?, ?)"
    )
      .bind(emailEsperado, senhaHash)
      .run();
    admin = { email: emailEsperado, senha_hash: senhaHash };
    valida = true;
  }

  if (!valida || !admin) {
    await env.DB.prepare(
      "INSERT INTO tentativas_login (email) VALUES (?)"
    )
      .bind(email)
      .run();
    return erro("Email ou senha incorretos.", 401);
  }

  await env.DB.prepare("DELETE FROM tentativas_login WHERE email=?")
    .bind(email)
    .run();
  await env.DB.prepare(
    "DELETE FROM sessoes_revogadas WHERE expira_em <= datetime('now')"
  ).run();
  return ok({
    token: await criarToken(admin.email, admin.senha_hash),
    email: admin.email,
  });
}

async function importarSupabase(env, p) {
  const existentes = await env.DB.prepare(
    "SELECT COUNT(*) AS total FROM articles"
  ).first();
  if (Number(existentes?.total || 0) > 0 && p.confirmar !== true) {
    return erro(
      "A base nova já tem matérias. A importação foi parada para não substituir nada."
    );
  }

  const chamar = async (pedido) => {
    const r = await fetch(SUPABASE_URL + "/rest/v1/rpc/api", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: SUPABASE_KEY,
        Authorization: "Bearer " + SUPABASE_KEY,
      },
      body: JSON.stringify({ p: pedido }),
    });
    const j = await r.json().catch(() => null);
    if (!r.ok || !j?.ok) throw new Error("Não foi possível ler o site atual.");
    return j;
  };

  const inicio = await chamar({ acao: "inicio" });
  const lista = inicio.materias || [];
  const completas = [];
  for (let i = 0; i < lista.length; i += 4) {
    const lote = lista.slice(i, i + 4);
    const resultados = await Promise.all(
      lote.map((m) => chamar({ acao: "materia", slug: m.slug }))
    );
    for (const r of resultados) if (r.materia) completas.push(r.materia);
  }
  if (!completas.length) return erro("Nenhuma matéria foi encontrada no site atual.");

  const statements = [];
  for (const m of completas) {
    const foto = FOTOS_IMPORTADAS[m.slug] || String(m.foto_url || "");
    const fotoPartilha = FOTOS_IMPORTADAS[m.slug]
      ? `/fotos/partilha/${m.slug}.jpg`
      : "";
    statements.push(
      env.DB.prepare(
        `INSERT INTO articles
         (slug, title, resumo, texto, categoria, foto, foto_partilha,
          video_url, status, destaque, visualizacoes,
          publicado_em, created, updated)
         VALUES (?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?, ?, ?, ?)
         ON CONFLICT(slug) DO UPDATE SET
          title=excluded.title,
          resumo=excluded.resumo,
          texto=excluded.texto,
          categoria=excluded.categoria,
          foto=excluded.foto,
          foto_partilha=excluded.foto_partilha,
          status=excluded.status,
          destaque=excluded.destaque,
          visualizacoes=excluded.visualizacoes,
          publicado_em=excluded.publicado_em,
          created=excluded.created,
          updated=excluded.updated`
      ).bind(
        m.slug,
        m.titulo || "",
        m.resumo || "",
        m.texto || "",
        m.categoria || "Mundo Cristão",
        foto,
        fotoPartilha,
        m.estado || "publicado",
        m.destaque ? 1 : 0,
        Number(m.visualizacoes || 0),
        m.publicado_em || m.criado_em || agoraIso(),
        m.criado_em || m.publicado_em || agoraIso(),
        m.atualizado_em || m.publicado_em || agoraIso()
      )
    );
  }

  const config = inicio.config || {};
  for (const chave of ["versiculo", "versiculo_ref", "ao_vivo_url", "ao_vivo_titulo"]) {
    statements.push(
      env.DB.prepare(
        `INSERT INTO configuracao (chave, valor) VALUES (?, ?)
         ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor`
      ).bind(chave, String(config[chave] || ""))
    );
  }
  await env.DB.batch(statements);
  return ok({ importadas: completas.length, slugs: completas.map((m) => m.slug) });
}

async function guardarMateria(env, p) {
  const titulo = texto(p.titulo, 180);
  const resumo = texto(p.resumo, 220);
  const corpo = texto(p.texto, 100000);
  const categoria = texto(p.categoria, 80);
  const estado = texto(p.estado || "rascunho", 30);
  const destaque = p.destaque === true;
  const id = texto(p.id, 120);
  const videoUrl = texto(p.video_url, 1000);
  let foto = String(p.foto_url || "").trim();
  let fotoPartilha = String(p.foto_partilha_url || "").trim();

  if (!titulo) return erro("O título é obrigatório.");
  if (!corpo) return erro("O texto da matéria é obrigatório.");
  if (!CATEGORIAS.includes(categoria)) return erro("Categoria inválida.");
  if (!["rascunho", "publicado"].includes(estado)) return erro("Estado inválido.");
  if (
    videoUrl &&
    !/^https:\/\/(www\.)?(youtube\.com|youtu\.be|facebook\.com)\//i.test(videoUrl)
  ) {
    return erro("O vídeo deve ser um endereço https do YouTube ou do Facebook.");
  }
  if (foto.length > 2500000 || fotoPartilha.length > 1500000) {
    return erro("A fotografia ficou demasiado grande. Escolha outra foto.");
  }
  if (
    foto &&
    !foto.startsWith("data:image/") &&
    !foto.startsWith("/fotos/") &&
    !foto.startsWith("/foto/") &&
    !/^https:\/\//i.test(foto)
  ) {
    return erro("O endereço da foto deve começar por https://");
  }

  let existente = null;
  if (id) {
    existente = await env.DB.prepare("SELECT * FROM articles WHERE slug=?")
      .bind(id)
      .first();
    if (!existente) return erro("Matéria não encontrada.", 404);
  }

  let slug = existente?.slug;
  if (!slug) {
    const base = slugBase(titulo);
    slug = base;
    let n = 1;
    while (
      await env.DB.prepare("SELECT slug FROM articles WHERE slug=?")
        .bind(slug)
        .first()
    ) {
      n += 1;
      slug = `${base}-${n}`;
    }
  }

  if (foto.startsWith("/foto/")) foto = existente?.foto || "";
  if (fotoPartilha.startsWith("/foto/")) {
    fotoPartilha = existente?.foto_partilha || "";
  }
  if (!fotoPartilha && existente && foto === existente.foto) {
    fotoPartilha = existente.foto_partilha || "";
  }
  if (!foto) fotoPartilha = "";

  const agora = agoraIso();
  const publicadoEm =
    estado === "publicado"
      ? existente?.publicado_em || agora
      : existente?.publicado_em || null;

  const statements = [];
  if (destaque) {
    statements.push(
      env.DB.prepare(
        "UPDATE articles SET destaque=0 WHERE destaque=1 AND slug<>?"
      ).bind(slug)
    );
  }
  if (existente) {
    statements.push(
      env.DB.prepare(
        `UPDATE articles SET
          title=?, resumo=?, texto=?, categoria=?, foto=?, foto_partilha=?,
          video_url=?, status=?, destaque=?, publicado_em=?, updated=?
         WHERE slug=?`
      ).bind(
        titulo,
        resumo,
        corpo,
        categoria,
        foto,
        fotoPartilha,
        videoUrl,
        estado,
        destaque ? 1 : 0,
        publicadoEm,
        agora,
        slug
      )
    );
  } else {
    statements.push(
      env.DB.prepare(
        `INSERT INTO articles
         (slug, title, resumo, texto, categoria, foto, foto_partilha,
          video_url, status, destaque, visualizacoes,
          publicado_em, created, updated)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`
      ).bind(
        slug,
        titulo,
        resumo,
        corpo,
        categoria,
        foto,
        fotoPartilha,
        videoUrl,
        estado,
        destaque ? 1 : 0,
        publicadoEm,
        agora,
        agora
      )
    );
  }
  await env.DB.batch(statements);
  return ok({ id: slug, slug });
}

async function api(request, env) {
  if (request.method !== "POST") return erro("Método não permitido.", 405);
  let corpo;
  try {
    corpo = await request.json();
  } catch {
    return erro("Pedido inválido.");
  }
  const p = corpo?.p && typeof corpo.p === "object" ? corpo.p : corpo;
  const acao = texto(p?.acao, 60);

  await garantirSchema(env);

  if (acao === "inicio") {
    const r = await env.DB.prepare(
      `SELECT * FROM articles
       WHERE status='publicado'
       ORDER BY destaque DESC, publicado_em DESC, created DESC
       LIMIT 30`
    ).all();
    const contagens = await env.DB.prepare(
      `SELECT categoria, COUNT(*) AS total FROM articles
       WHERE status='publicado' GROUP BY categoria`
    ).all();
    return ok({
      materias: (r.results || []).map((row) => materiaPublica(row)),
      categorias: (contagens.results || [])
        .filter((row) => row.total > 0)
        .map((row) => row.categoria),
      config: await lerConfig(env),
    });
  }
  if (acao === "secao") {
    const categoria = texto(p.categoria, 80);
    if (!CATEGORIAS.includes(categoria)) return erro("Categoria inválida.");
    const r = await env.DB.prepare(
      `SELECT * FROM articles
       WHERE status='publicado' AND categoria=?
       ORDER BY publicado_em DESC, created DESC
       LIMIT 50`
    )
      .bind(categoria)
      .all();
    return ok({ materias: (r.results || []).map((row) => materiaPublica(row)) });
  }
  if (acao === "materia") {
    const slug = texto(p.slug, 160);
    const row = await env.DB.prepare(
      `UPDATE articles SET visualizacoes=visualizacoes+1
       WHERE slug=? AND status='publicado'
       RETURNING *`
    )
      .bind(slug)
      .first();
    if (!row) return erro("Matéria não encontrada.", 404);
    return ok({ materia: materiaPublica(row, true) });
  }
  if (acao === "login") return acaoLogin(env, p);

  const admin = await validarToken(env, p.token);
  if (acao === "logout") {
    if (admin) {
      await env.DB.prepare(
        `INSERT OR IGNORE INTO sessoes_revogadas (token_hash, expira_em)
         VALUES (?, datetime('now', '+7 days'))`
      )
        .bind(await sha256Hex(String(p.token || "")))
        .run();
    }
    return ok();
  }
  if (!admin) return erro("Sessão expirada. Entre novamente.", 401);

  if (acao === "painel") {
    const r = await env.DB.prepare(
      "SELECT * FROM articles ORDER BY updated DESC, created DESC"
    ).all();
    return ok({
      materias: (r.results || []).map((row) => materiaPublica(row, true)),
      config: await lerConfig(env),
    });
  }
  if (acao === "guardarMateria") return guardarMateria(env, p);
  if (acao === "apagarMateria") {
    const id = texto(p.id, 160);
    const r = await env.DB.prepare("DELETE FROM articles WHERE slug=?")
      .bind(id)
      .run();
    if (!r.meta?.changes) return erro("Matéria não encontrada.", 404);
    return ok();
  }
  if (acao === "guardarConfig") {
    const valores = {
      versiculo: texto(p.versiculo, 220),
      versiculo_ref: texto(p.versiculo_ref, 60),
      ao_vivo_url: texto(p.ao_vivo_url, 1000),
      ao_vivo_titulo: texto(p.ao_vivo_titulo, 90),
    };
    if (valores.ao_vivo_url && !/^https:\/\//i.test(valores.ao_vivo_url)) {
      return erro("O endereço da transmissão deve começar por https://");
    }
    await env.DB.batch(
      Object.entries(valores).map(([chave, valor]) =>
        env.DB.prepare(
          `INSERT INTO configuracao (chave, valor) VALUES (?, ?)
           ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor`
        ).bind(chave, valor)
      )
    );
    return ok({ config: await lerConfig(env) });
  }
  if (acao === "trocarSenha") {
    const atual = String(p.senhaAtual || "");
    const nova = String(p.senhaNova || "");
    if (nova.length < 8) {
      return erro("A nova senha deve ter pelo menos 8 caracteres.");
    }
    if (!(await verificarSenha(atual, admin.senha_hash))) {
      return erro("Senha atual incorreta.", 401);
    }
    const novoHash = await hashSenha(nova);
    await env.DB.prepare("UPDATE admins SET senha_hash=? WHERE email=?")
      .bind(novoHash, admin.email)
      .run();
    return ok({ token: await criarToken(admin.email, novoHash) });
  }
  if (acao === "migrarSupabase") return importarSupabase(env, p);

  return erro("Ação desconhecida.");
}

function respostaFotoData(dataUrl) {
  const m = String(dataUrl || "").match(
    /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/
  );
  if (!m) return new Response("Foto não encontrada.", { status: 404 });
  const bin = atob(m[2]);
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new Response(bytes, {
    headers: {
      "Content-Type": m[1],
      "Cache-Control": "public, max-age=86400",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

async function fotoGuardada(env, slug, partilha = false) {
  await garantirSchema(env);
  const row = await env.DB.prepare(
    "SELECT foto, foto_partilha FROM articles WHERE slug=? AND status='publicado'"
  )
    .bind(slug)
    .first();
  const valor = partilha ? row?.foto_partilha || row?.foto : row?.foto;
  if (!valor) return new Response("Foto não encontrada.", { status: 404 });
  if (valor.startsWith("data:")) return respostaFotoData(valor);
  if (valor.startsWith("/")) {
    return env.ASSETS.fetch(new Request("https://assets.local" + valor));
  }
  return Response.redirect(valor, 302);
}

async function partilha(request, env, url) {
  const slug = decodeURIComponent(url.pathname.slice(3)).replace(/\/+$/, "");
  const origem = url.origin;
  const destino = slug
    ? origem + "/#/materia/" + encodeURIComponent(slug)
    : origem + "/";

  if (url.searchParams.get("foto") === "1" && slug) {
    return fotoGuardada(env, slug, true);
  }
  await garantirSchema(env);
  const m = slug
    ? await env.DB.prepare(
        "SELECT * FROM articles WHERE slug=? AND status='publicado'"
      )
        .bind(slug)
        .first()
    : null;

  if (slug && !m) {
    return new Response(
      `<!DOCTYPE html><html lang="pt"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Matéria não encontrada — JMUT News</title><link rel="icon" type="image/png" sizes="512x512" href="/favicon.png"></head><body style="font-family:Arial,sans-serif;margin:0;padding:48px 20px;text-align:center;color:#2b1230"><h1 style="color:#6C1C65">Matéria não encontrada</h1><p>Esta matéria não existe ou já não está publicada.</p><p><a href="/" style="color:#6C1C65;font-weight:bold">Voltar à página inicial da JMUT News</a></p></body></html>`,
      {
        status: 404,
        headers: { "Content-Type": "text/html; charset=utf-8" },
      }
    );
  }

  if (!ROBOS.test(request.headers.get("user-agent") || "")) {
    return Response.redirect(destino, 302);
  }

  let titulo = "JMUT News — 24/24 na órbita da Mensagem do Último Tempo";
  let descricao = "Mensagem, entrevistas, testemunhos e transmissões ao vivo.";
  let imagem = origem + "/partilha-jmut-news.jpg";
  if (m) {
    titulo = m.title + " — JMUT News";
    descricao =
      m.resumo ||
      String(m.texto || "").replace(/\s+/g, " ").trim().slice(0, 220) ||
      descricao;
    if (m.foto) {
      imagem = origem + "/m/" + encodeURIComponent(slug) + "?foto=1&v=3";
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
<meta property="og:image:type" content="image/jpeg">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(titulo)}">
<meta name="twitter:description" content="${esc(descricao)}">
<meta name="twitter:image" content="${esc(imagem)}">
</head><body><p><a href="${esc(destino)}">${esc(titulo)}</a></p></body></html>`;

  return new Response(html, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "public, max-age=300",
      Vary: "User-Agent",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

async function sitemap(env, url) {
  await garantirSchema(env);
  const { results } = await env.DB.prepare(
    `SELECT slug, updated FROM articles
     WHERE status='publicado'
     ORDER BY publicado_em DESC, created DESC`
  ).all();
  const origem = url.origin;
  const urls = [
    `  <url><loc>${origem}/</loc></url>`,
    ...(results || []).map(
      (row) =>
        `  <url><loc>${origem}/m/${encodeURIComponent(row.slug)}</loc>${
          row.updated
            ? `<lastmod>${String(row.updated).slice(0, 10)}</lastmod>`
            : ""
        }</url>`
    ),
  ];
  const xml =
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
    urls.join("\n") +
    `\n</urlset>\n`;
  return new Response(xml, {
    headers: {
      "Content-Type": "application/xml; charset=utf-8",
      "Cache-Control": "public, max-age=300",
    },
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    try {
      if (url.pathname === "/api") return await api(request, env);
      if (url.pathname === "/sitemap.xml") return await sitemap(env, url);
      if (url.pathname === "/robots.txt") {
        return new Response(
          `User-agent: *\nAllow: /\n\nSitemap: ${url.origin}/sitemap.xml\n`,
          { headers: { "Content-Type": "text/plain; charset=utf-8" } }
        );
      }
      if (url.pathname === "/privacidade.html") {
        return Response.redirect(url.origin + "/#/privacidade", 302);
      }
      if (url.pathname === "/termos.html") {
        return Response.redirect(url.origin + "/#/termos", 302);
      }
      if (url.pathname === "/m" || url.pathname.startsWith("/m/")) {
        return await partilha(request, env, url);
      }
      if (url.pathname.startsWith("/foto/")) {
        const slug = decodeURIComponent(
          url.pathname.slice(6).replace(/\.jpg$/i, "")
        );
        return await fotoGuardada(env, slug, false);
      }
      return env.ASSETS.fetch(request);
    } catch (e) {
      if (url.pathname === "/api") {
        return erro(
          "O servidor encontrou um problema. Tente outra vez.",
          500
        );
      }
      return new Response("JMUT News — tente outra vez dentro de instantes.", {
        status: 500,
        headers: { "Content-Type": "text/plain; charset=utf-8" },
      });
    }
  },
};
