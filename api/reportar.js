// Planômetro: recebe o formulário "Reportar erro" e grava no banco.
//
// Segurança:
// - só aceita POST JSON vindo do próprio site (checa Origin);
// - valida tudo no servidor (lista fixa de tipos, tamanhos, formato do registro);
// - campo-isca e tempo mínimo de preenchimento contra robôs;
// - conecta como o usuário `formulario`, que só pode executar registrar_reporte();
// - a consulta é parametrizada ($1..$5): nada do usuário vira SQL;
// - o IP nunca é salvo: vira um HMAC usado só para limitar envios por hora;
// - respostas genéricas, sem detalhes técnicos.
const crypto = require("node:crypto");
const { Client } = require("pg");

const TIPOS = new Set(["numero_errado", "operadora_faltando", "nome_errado", "site_com_problema", "sugestao", "outro"]);
const ORIGENS = new Set(["https://planometro.vercel.app", "https://planometro-br.vercel.app"]);

function senhaBase() {
  if (process.env.DATABASE_PGPASSWORD) return process.env.DATABASE_PGPASSWORD;
  try { return new URL(process.env.DATABASE_URL || "").password || null; } catch { return null; }
}
function derivada(finalidade) {
  const base = senhaBase();
  if (!base) throw new Error("sem senha base");
  return crypto.createHmac("sha256", base).update(`planometro:${finalidade}`).digest("hex");
}
function origemPermitida(req) {
  const origem = req.headers.origin || "";
  if (ORIGENS.has(origem)) return true;
  if (process.env.VERCEL_URL && origem === `https://${process.env.VERCEL_URL}`) return true;
  return false;
}
function responder(res, status, corpo) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.status(status).send(JSON.stringify(corpo));
}
const texto = (v, max) => (typeof v === "string" ? v.normalize("NFC").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim().slice(0, max + 1) : "");

module.exports = async (req, res) => {
  if (req.method !== "POST") { res.setHeader("Allow", "POST"); return responder(res, 405, { erro: "Método não permitido." }); }
  if (process.env.VERCEL_ENV !== "production") return responder(res, 503, { erro: "Formulário disponível só no site oficial." });
  if (!origemPermitida(req)) return responder(res, 403, { erro: "Envio não permitido." });
  if (!String(req.headers["content-type"] || "").startsWith("application/json")) return responder(res, 415, { erro: "Formato inválido." });

  const b = req.body && typeof req.body === "object" ? req.body : null;
  if (!b || JSON.stringify(b).length > 6000) return responder(res, 400, { erro: "Confira os campos e tente de novo." });

  // robôs: campo-isca preenchido ou envio rápido demais → finge sucesso e descarta
  const decorrido = Number(b.t);
  if (texto(b.site, 200) !== "" || !Number.isFinite(decorrido) || decorrido < 3000) return responder(res, 200, { ok: true });

  const tipo = texto(b.tipo, 40);
  const registro = texto(b.registro, 6);
  const pagina = texto(b.pagina, 200);
  const mensagem = texto(b.mensagem, 2000);
  const valido = TIPOS.has(tipo)
    && (registro === "" || /^\d{6}$/.test(registro))
    && pagina.length <= 200 && (pagina === "" || /^\/(?!\/)[\w\-/]*$/.test(pagina))
    && mensagem.length >= 10 && mensagem.length <= 2000;
  if (!valido) return responder(res, 400, { erro: "Confira os campos: escolha um tipo e escreva entre 10 e 2.000 caracteres." });

  const ip = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() || "sem-ip";
  let client;
  try {
    const chave = crypto.createHmac("sha256", derivada("ip")).update(ip).digest("hex");
    client = new Client({
      host: process.env.DATABASE_PGHOST,
      database: process.env.DATABASE_PGDATABASE,
      user: "formulario",
      password: derivada("formulario"),
      ssl: { rejectUnauthorized: true },
      connectionTimeoutMillis: 5000,
      statement_timeout: 5000,
    });
    await client.connect();
    const r = await client.query("SELECT registrar_reporte($1, $2, $3, $4, $5) AS resultado", [chave, tipo, registro, pagina, mensagem]);
    const resultado = r.rows[0]?.resultado;
    if (resultado === "ok") return responder(res, 200, { ok: true });
    if (resultado === "limite") return responder(res, 429, { erro: "Muitos envios em pouco tempo. Tente de novo mais tarde." });
    return responder(res, 400, { erro: "Confira os campos e tente de novo." });
  } catch (e) {
    console.error("reportar: falha", e && e.code ? e.code : "erro");
    return responder(res, 500, { erro: "Não deu para enviar agora. Tente de novo em alguns minutos." });
  } finally {
    if (client) client.end().catch(() => {});
  }
};
