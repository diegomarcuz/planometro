// Planômetro: site estático. Lê os JSON gerados por etl/build_data.py.
const $ = (s, el = document) => el.querySelector(s);
const main = $("#conteudo");
const cache = {};
function dados(caminho) {
  if (!cache[caminho]) cache[caminho] = fetch(`/data/${caminho}`).then(r => { if (!r.ok) throw new Error(caminho); return r.json(); });
  return cache[caminho];
}

// ---------------------------------------------------------------- idioma
// Português é o padrão. O inglês traduz só a interface: nomes de operadoras,
// assuntos e tipos de operadora vêm da ANS e aparecem como a ANS publica.
const IDIOMAS = ["pt", "en"];
let lang = (() => {
  const q = new URLSearchParams(location.search).get("lang");
  if (IDIOMAS.includes(q)) { try { localStorage.setItem("lang", q); } catch { /* sem storage */ } return q; }
  try { const s = localStorage.getItem("lang"); if (IDIOMAS.includes(s)) return s; } catch { /* sem storage */ }
  return "pt";
})();
const T = (pt, en) => lang === "en" ? en : pt;
let LOCALE, nf, nf1, nf2, MESES;
function aplicarIdioma() {
  LOCALE = T("pt-BR", "en-US");
  nf = new Intl.NumberFormat(LOCALE);
  nf1 = new Intl.NumberFormat(LOCALE, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  nf2 = new Intl.NumberFormat(LOCALE, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  MESES = T(["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"],
            ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]);
  document.documentElement.lang = LOCALE;
  document.querySelectorAll("[data-pt]").forEach(el => { el.textContent = T(el.dataset.pt, el.dataset.en); });
  document.querySelectorAll("[data-pt-label]").forEach(el => { el.setAttribute("aria-label", T(el.dataset.ptLabel, el.dataset.enLabel)); });
  const botao = $("#idioma");
  if (botao) { botao.textContent = T("English", "Português"); botao.lang = T("en", "pt"); botao.setAttribute("aria-label", T("Mudar o site para inglês", "Switch the site to Portuguese")); }
}
function trocarIdioma() {
  lang = lang === "pt" ? "en" : "pt";
  try { localStorage.setItem("lang", lang); } catch { /* sem storage */ }
  const q = new URLSearchParams(location.search); q.delete("lang");
  history.replaceState(null, "", location.pathname + (q.toString() ? `?${q}` : ""));
  aplicarIdioma(); rodape(); rota();
}
aplicarIdioma();

// ---------------------------------------------------------------- formatação
const mes = c => c ? `${MESES[+c.slice(5, 7) - 1]}/${c.slice(0, 4)}` : "—";
const dataLonga = iso => new Date(iso).toLocaleDateString(LOCALE, lang === "en" ? { day: "numeric", month: "short", year: "numeric" } : undefined);
const int = v => v == null ? "—" : nf.format(Math.round(v));
const um = v => v == null ? "—" : nf1.format(v);
const dois = v => v == null ? "—" : nf2.format(v);
const pct = v => v == null ? "—" : `${nf1.format(v)}%`;
const milhoes = v => v >= 1e6 ? `${nf1.format(v / 1e6)} ${T("mi", "M")}` : v >= 1e3 ? `${nf.format(Math.round(v / 1e3))}${T(" mil", "K")}` : int(v);
const esc = s => String(s ?? "").replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
const semAcento = s => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const cnpj = c => /^\d{14}$/.test(c || "") ? c.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5") : (c || "—");
const porteTxt = p => ({ Grande: T("grande", "large"), "Médio": T("médio", "medium"), Pequeno: T("pequeno", "small") }[p] || String(p || "").toLowerCase());

function situacao(igr12, mediaSetor) {
  if (igr12 == null || !mediaSetor) return { cls: "nd", txt: T("Sem dado suficiente", "Not enough data"), pos: null };
  const razao = igr12 / mediaSetor;
  const pos = Math.max(2, Math.min(98, razao * 50));
  if (razao < 0.8) return { cls: "bom", txt: T("Menos reclamações que a média", "Fewer complaints than average"), pos, razao };
  if (razao <= 1.2) return { cls: "medio", txt: T("Perto da média do setor", "Close to the industry average"), pos, razao };
  return { cls: "ruim", txt: T("Mais reclamações que a média", "More complaints than average"), pos, razao };
}
const termometro = (pos, extra = "") => `
  <div class="termo" role="img" aria-label="${T("Posição em relação à média do setor", "Position relative to the industry average")}" ${extra}>
    <span class="media" title="${T("Média do setor", "Industry average")}"></span>
    ${pos == null ? "" : `<span class="ponto" style="left:${pos}%"></span>`}
  </div>`;
const avisoMeses = o => o.meses12 != null && o.meses12 < 12 ? `<span class="aviso">${T(`só ${o.meses12} ${o.meses12 === 1 ? "mês" : "meses"} de dados`, `only ${o.meses12} ${o.meses12 === 1 ? "month" : "months"} of data`)}</span>` : "";

// "71,9 por 100 mil" vira "1 reclamação a cada 1.391 clientes": é a mesma conta, só invertida
const umACada = taxa => taxa > 0 ? nf.format(Math.round(100000 / taxa)) : null;
const traducao100mil = (taxa, media) => {
  const n = umACada(taxa); if (!n) return "";
  const m = media ? umACada(media) : null;
  return `<p class="na-pratica"><strong>${T("Na prática:", "In practice:")}</strong> ${T(`em média, 1 reclamação na ANS por mês a cada <strong>${n} clientes</strong>`, `on average, 1 complaint to ANS per month for every <strong>${n} members</strong>`)}${m ? T(` (no setor, 1 a cada ${m})`, ` (industry: 1 in ${m})`) : ""}. ${T("Quanto maior esse número de clientes, melhor.", "The bigger that number of members, the better.")}</p>`;
};
function entendaNumeros() {
  const itens = T([
    ["Reclamações por 100 mil (IGR)", "É o Índice Geral de Reclamações da ANS. Conta quantas reclamações a operadora recebeu na ANS no mês e divide pelo número de clientes dela. Para dar para comparar operadoras grandes e pequenas, o resultado é mostrado como se toda operadora tivesse 100 mil clientes. Exemplo: 50 por 100 mil é o mesmo que 1 reclamação por mês a cada 2 mil clientes. Menor é melhor."],
    ["Por que \"por 100 mil\"?", "Uma operadora com 3 milhões de clientes sempre vai ter mais reclamações que uma com 30 mil, mesmo sendo melhor. Dividir pelo tamanho deixa a comparação justa. O número de 100 mil é só uma escala, como \"km por hora\"."],
    ["Nota ANS (IDSS)", "É o Índice de Desempenho da Saúde Suplementar, uma nota de 0 a 1 que a ANS dá a cada operadora uma vez por ano. Junta quatro áreas: qualidade da atenção à saúde, garantia de acesso (rede e prazos), sustentabilidade financeira e gestão de processos e regulação, que inclui as reclamações. Maior é melhor."],
    ["Disseram que foi resolvido", "Depois que a ANS intermedia uma reclamação, ela pergunta ao cliente se o problema foi resolvido. É a porcentagem de quem respondeu \"sim\". Muita gente não responde."],
    ["Reajuste dos coletivos com menos de 30 vidas", "Planos de empresas e associações com menos de 30 pessoas são agrupados pela operadora, que aplica o mesmo reajuste a todos. É o percentual que ela informou à ANS. Não vale para planos individuais."],
  ], [
    ["Complaints per 100K (IGR)", "ANS's General Complaints Index. It counts how many complaints the insurer received at ANS in the month and divides by its number of members. To compare large and small insurers, the result is shown as if every insurer had 100,000 members. Example: 50 per 100K is the same as 1 complaint per month for every 2,000 members. Lower is better."],
    ["Why \"per 100K\"?", "An insurer with 3 million members will always have more complaints than one with 30,000, even if it is better. Dividing by size makes the comparison fair. 100,000 is just a scale, like \"miles per hour\"."],
    ["ANS score (IDSS)", "The Supplementary Health Performance Index, a 0-to-1 score ANS gives each insurer once a year. It combines four areas: quality of care, guaranteed access (network and waiting times), financial sustainability, and process management and regulation, which includes complaints. Higher is better."],
    ["Said it was resolved", "After ANS mediates a complaint, it asks the member whether the problem was solved. This is the share who answered \"yes\". Many people don't answer."],
    ["Increase for group plans under 30 members", "Company and association plans with fewer than 30 people are pooled by the insurer, which applies the same increase to all of them. This is the percentage it reported to ANS. It does not apply to individual plans."],
  ]);
  return `<details class="entenda"><summary>${T("Entenda os números", "Understand the numbers")}</summary><dl>${itens.map(([t, d]) => `<dt>${t}</dt><dd>${d}</dd>`).join("")}</dl></details>`;
}

// ---------------------------------------------------------------- gráficos (SVG simples)
function linhas(series, { altura = 220, formato = um } = {}) {
  const todos = series.flatMap(s => s.pontos.filter(p => p.y != null));
  if (!todos.length) return `<p class="vazio">${T("Sem dados para o gráfico.", "No data for this chart.")}</p>`;
  const xs = series[0].pontos.map(p => p.x);
  const W = 640, H = altura, m = { t: 12, r: 12, b: 26, l: 48 };
  const max = Math.max(...todos.map(p => p.y)) * 1.1 || 1;
  const X = i => m.l + (i / Math.max(1, xs.length - 1)) * (W - m.l - m.r);
  const Y = v => H - m.b - (v / max) * (H - m.t - m.b);
  const ticks = [0, max / 2, max].map(v => `<line class="eixo" x1="${m.l}" x2="${W - m.r}" y1="${Y(v)}" y2="${Y(v)}"/><text x="${m.l - 6}" y="${Y(v) + 4}" text-anchor="end">${formato(v)}</text>`).join("");
  const passo = Math.ceil(xs.length / 6);
  const rotX = xs.map((x, i) => i % passo === 0 || i === xs.length - 1 ? `<text x="${X(i)}" y="${H - 6}" text-anchor="middle">${x.length === 4 ? x : mes(x)}</text>` : "").join("");
  const paths = series.map(s => {
    let d = "", caneta = false;
    s.pontos.forEach((p, i) => { if (p.y == null) { caneta = false; return; } d += `${caneta ? "L" : "M"}${X(i).toFixed(1)},${Y(p.y).toFixed(1)}`; caneta = true; });
    const pts = s.pontos.length < 16 ? s.pontos.map((p, i) => p.y == null ? "" : `<circle cx="${X(i).toFixed(1)}" cy="${Y(p.y).toFixed(1)}" r="3.5" fill="${s.cor}"/>`).join("") : "";
    return `<path d="${d}" fill="none" stroke="${s.cor}" stroke-width="${s.espessura || 2.5}" ${s.tracejado ? 'stroke-dasharray="5 5"' : ""} stroke-linejoin="round"/>${pts}`;
  }).join("");
  const ult = series[0].pontos.at(-1);
  const rotulo = ult?.y != null ? `<text x="${X(xs.length - 1)}" y="${Y(ult.y) - 8}" text-anchor="end" style="fill:${series[0].cor};font-weight:700">${formato(ult.y)}</text>` : "";
  return `<svg class="grafico" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(series.map(s => s.nome).join(T(" e ", " and ")))}">${ticks}${rotX}${paths}${rotulo}</svg>
    <div class="legenda-graf">${series.map(s => `<span><i style="background:${s.cor}"></i>${esc(s.nome)}</span>`).join("")}</div>`;
}
function barras(itens, rotulo, valor, total) {
  const max = Math.max(...itens.map(valor), 1);
  return `<ul class="barras">${itens.map(it => {
    const v = valor(it);
    const p = total ? ` (${um(v / total * 100)}%)` : "";
    return `<li><span class="rot">${esc(rotulo(it))}</span><span class="val">${int(v)}<span class="nota">${p}</span></span><span class="b"><i style="width:${(v / max * 100).toFixed(1)}%"></i></span></li>`;
  }).join("")}</ul>`;
}

// ---------------------------------------------------------------- busca
function ligarBusca(input, lista, ops, aoEscolher) {
  const render = () => {
    const q = semAcento(input.value.trim());
    if (q.length < 2) { lista.innerHTML = ""; return; }
    const res = ops.filter(o => semAcento(`${o.nome} ${o.razao} ${o.r}`).includes(q)).slice(0, 8);
    lista.innerHTML = res.length
      ? res.map(o => `<li><a href="/operadora/${o.r}" data-r="${o.r}"><span>${esc(o.nome)}<small class="local">${o.mod ? `${esc(o.mod)}, ` : ""}${[o.cidade, o.uf].filter(Boolean).map(esc).join(" / ") || T("sede não informada", "headquarters not informed")}, ${T("registro", "ANS no.")} ${o.r}</small></span><small>${milhoes(o.ben)} ${T("beneficiários", "members")}</small></a></li>`).join("")
      : `<li class="sem">${T("Nenhuma operadora com esse nome. Tente parte do nome ou o número de registro na ANS.", "No insurer with that name. Try part of the name or the ANS registration number.")}</li>`;
  };
  input.addEventListener("input", render);
  if (aoEscolher) lista.addEventListener("click", e => { const a = e.target.closest("a[data-r]"); if (a) { e.preventDefault(); e.stopPropagation(); aoEscolher(a.dataset.r); } });
}

const GENERICAS = new Set(["santa", "santo", "sao", "hospital", "saude", "plano", "planos", "fundacao", "associacao", "caixa", "mais", "centro", "clinica", "instituto", "servico", "servicos", "sociedade", "cooperativa", "grupo", "assistencia", "medica", "medico", "medicina", "operadora", "uniao", "nova", "vida", "real", "geral", "padre", "sistema", "companhia", "beneficencia", "funcionarios", "empresa", "ltda", "brasil", "sistemas", "dona"]);
const CONECTIVOS = new Set(["de", "da", "do", "das", "dos", "e", "a", "o", "em"]);
// Operadoras com o mesmo nome principal (ex.: as várias Bradesco, Hapvida ou Unimed).
// O nome principal é a primeira palavra que não é genérica ("saúde", "plano", "hospital"...).
function chaveNome(nome) {
  const p = semAcento(nome).replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter(w => w && !CONECTIVOS.has(w) && !GENERICAS.has(w));
  return p.find(w => w.length >= 4) || "";
}
function parecidas(o, ops) {
  const k = chaveNome(o.nome);
  if (k.length < 4) return [];
  return ops.filter(x => x.r !== o.r && chaveNome(x.nome) === k).sort((a, b) => (b.ben || 0) - (a.ben || 0));
}

// ---------------------------------------------------------------- páginas
async function inicio() {
  const [ops, setor, meta] = await Promise.all([dados("operadoras.json"), dados("setor.json"), dados("meta.json")]);
  const ultimo = setor.serie.at(-1);
  main.innerHTML = `
    <section class="hero">
      <h1>${T("Como está o seu plano de saúde?", "How is your health plan doing?")}</h1>
      <p>${T(`Reclamações, nota da ANS e reajuste das ${nf.format(ops.length)} operadoras de planos médicos do Brasil. Tudo com dado público e oficial.`, `Complaints, ANS quality score and price increases for all ${nf.format(ops.length)} medical health insurers in Brazil. Official public data only.`)}</p>
      <div class="busca">
        <label for="q" class="sub">${T("Digite o nome do seu plano", "Type your health plan's name")}</label>
        <input id="q" type="search" placeholder="${T("Ex.: Bradesco, Amil, Unimed, Hapvida", "E.g. Bradesco, Amil, Unimed, Hapvida")}" autocomplete="off">
        <ul class="sugestoes" id="sug"></ul>
      </div>
      <nav class="atalhos" aria-label="${T("Maiores operadoras", "Largest insurers")}">
        <span class="sub">${T("Maiores operadoras:", "Largest insurers:")}</span>
        ${ops.filter(o => o.ben).slice().sort((a, b) => b.ben - a.ben).slice(0, 6).map(o => `<a href="/operadora/${o.r}">${esc(o.nome)}</a>`).join("")}
      </nav>
      <p class="cta-preco"><a href="/precos">${T("Quanto custa? Busque planos pelo preço na sua cidade", "How much does it cost? Find plans by price in your city")}</a></p>
    </section>

    <div class="fatos">
      <div><strong>${milhoes(meta.total_beneficiarios)}</strong><span>${T("beneficiários de planos médicos", "medical plan members")} (${mes(meta.igr.competencia_beneficiarios)})</span></div>
      <div><strong>${int(ultimo.rec)}</strong><span>${T(`reclamações na ANS em ${mes(ultimo.c)}`, `complaints filed with ANS in ${mes(ultimo.c)}`)}</span></div>
      <div><strong>${um(setor.igr12)}</strong><span>${T(`reclamações por mês a cada 100 mil beneficiários, média do setor de ${mes(meta.igr.janela12[0])} a ${mes(meta.igr.janela12[1])}. Ou seja, 1 reclamação por mês a cada ${umACada(setor.igr12)} clientes`, `complaints per month per 100,000 members, industry average from ${mes(meta.igr.janela12[0])} to ${mes(meta.igr.janela12[1])}. That is, 1 complaint per month for every ${umACada(setor.igr12)} members`)}</span></div>
    </div>
    ${entendaNumeros()}
    <p class="nota"><a href="/perguntas">${T("Perguntas frequentes: reclamações mais comuns, saúde mental, preços e mais", "FAQ: most common complaints, mental health, prices and more")}</a></p>

    <h2>${T("Reclamações no setor, mês a mês", "Industry complaints, month by month")}</h2>
    <p class="sub">${T("Reclamações registradas na ANS para cada 100 mil beneficiários (IGR), somando todas as operadoras.", "Complaints filed with ANS per 100,000 members (IGR), across all insurers.")}</p>
    ${linhas([{ nome: T("Setor inteiro", "Whole industry"), cor: "var(--tinta)", pontos: setor.serie.map(p => ({ x: p.c, y: p.igr })) }])}

    ${setor.assuntos ? `<h2>${T("O que mais gera reclamação", "What people complain about most")}</h2>
    <p class="sub">${T(`Assuntos das ${int(setor.assuntos_total)} reclamações registradas na ANS de ${mes(meta.nip.janela12[0])} a ${mes(meta.nip.janela12[1])}, contra as operadoras desta lista. A porcentagem é sobre esse total.`, `Topics of the ${int(setor.assuntos_total)} complaints filed with ANS from ${mes(meta.nip.janela12[0])} to ${mes(meta.nip.janela12[1])} against the insurers on this list. Percentages are of that total. Topic names are shown as ANS publishes them, in Portuguese.`)}</p>
    ${barras(setor.assuntos.slice(0, 8), a => a.a, a => a.n, setor.assuntos_total)}` : ""}

    <h2>${T("Ranking das operadoras", "Insurer ranking")}</h2>
    <p class="sub">${T("Ordenado pela taxa de reclamações dos últimos 12 meses. Quanto menor, menos reclamações por beneficiário.", "Sorted by the complaint rate over the last 12 months. Lower means fewer complaints per member.")}</p>
    <div class="filtros">
      <label>${T("Tamanho", "Size")}<select id="f-porte"><option value="Grande">${T("Grandes", "Large")}</option><option value="Médio">${T("Médias", "Medium")}</option><option value="Pequeno">${T("Pequenas", "Small")}</option><option value="">${T("Todas", "All")}</option></select></label>
      <label>${T("Tipo", "Type")}<select id="f-mod"><option value="">${T("Todos", "All")}</option>${[...new Set(ops.map(o => o.mod).filter(Boolean))].sort().map(m => `<option>${esc(m)}</option>`).join("")}</select></label>
      <label>${T("Estado da sede", "Headquarters state")}<select id="f-uf"><option value="">${T("Todos", "All")}</option>${[...new Set(ops.map(o => o.uf).filter(Boolean))].sort().map(u => `<option>${u}</option>`).join("")}</select></label>
      <label>${T("Ordem", "Sort by")}<select id="f-ordem"><option value="menos">${T("Menos reclamações primeiro", "Fewest complaints first")}</option><option value="mais">${T("Mais reclamações primeiro", "Most complaints first")}</option><option value="ben">${T("Mais beneficiários", "Most members")}</option><option value="idss">${T("Maior nota ANS", "Highest ANS score")} (IDSS ${meta.idss.ano_atual})</option><option value="reaj">${T("Menor reajuste", "Lowest price increase")} (${meta.reajuste.ciclo_atual})</option></select></label>
    </div>
    <div class="ranking-caixa" tabindex="0" aria-label="${T("Ranking das operadoras (role dentro da caixa)", "Insurer ranking (scroll inside the box)")}"><ol class="ranking" id="ranking"></ol>
    <button class="mais" id="mais" hidden>${T("Mostrar mais", "Show more")}</button></div>
    <p class="nota">${T("Operadoras pequenas variam muito de um mês para o outro: poucas reclamações já mudam bastante a taxa. Por isso o ranking começa pelas grandes. Quem tem menos de 12 meses de dados aparece com aviso. Quem não tem o dado da coluna escolhida vai para o fim da lista.", "Small insurers swing a lot from month to month: a few complaints change the rate a lot. That is why the ranking starts with large insurers. Insurers with less than 12 months of data are flagged. Insurers without data for the chosen column go to the end of the list.")}</p>`;

  ligarBusca($("#q"), $("#sug"), ops);
  let limite = 30;
  const desenhar = () => {
    const porte = $("#f-porte").value, mod = $("#f-mod").value, uf = $("#f-uf").value, ordem = $("#f-ordem").value;
    const l = ops.filter(o => (!porte || o.porte === porte) && (!mod || o.mod === mod) && (!uf || o.uf === uf));
    const semNulo = (k, dir) => (a, b) => (a[k] == null) - (b[k] == null) || dir * ((a[k] ?? 0) - (b[k] ?? 0));
    const ord = { menos: semNulo("igr12", 1), mais: semNulo("igr12", -1), ben: semNulo("ben", -1), idss: semNulo("idss", -1), reaj: semNulo("reajuste", 1) }[ordem];
    l.sort(ord);
    const col = ordem === "idss" ? o => [dois(o.idss), `IDSS ${meta.idss.ano_atual}`] : ordem === "reaj" ? o => [pct(o.reajuste), `${T("reajuste", "increase")} ${meta.reajuste.ciclo_atual}`] : o => [um(o.igr12), T("por 100 mil", "per 100K")];
    $("#ranking").innerHTML = l.slice(0, limite).map((o, i) => {
      const s = situacao(o.igr12, setor.igr12);
      const [v, rot] = col(o);
      return `<li><a class="linha" href="/operadora/${o.r}">
        <span class="pos">${i + 1}</span>
        <span><span class="nome">${esc(o.nome)}</span><span class="info">${milhoes(o.ben)} ${T("beneficiários", "members")}${o.mod ? `, ${esc(o.mod.toLowerCase())}` : ""}${o.uf ? `, ${o.uf}` : ""}</span>${avisoMeses(o)}${o.ativa ? "" : `<span class="aviso">${T("fora da lista de operadoras ativas da ANS", "not on the ANS list of active insurers")}</span>`}</span>
        <span class="termo-col">${termometro(s.pos)}</span>
        <span class="igr">${v}<small>${rot}</small></span>
      </a></li>`;
    }).join("") || `<li class="vazio">${T('Nenhuma operadora com esses filtros. Tente "Todas" em tamanho.', 'No insurers match these filters. Try "All" under size.')}</li>`;
    $("#mais").hidden = l.length <= limite;
  };
  ["#f-porte", "#f-mod", "#f-uf", "#f-ordem"].forEach(id => $(id).addEventListener("change", () => { limite = 30; desenhar(); $(".ranking-caixa").scrollTop = 0; }));
  $("#mais").addEventListener("click", () => { limite += 50; desenhar(); });
  desenhar();
}

async function operadora(r) {
  const [setor, meta] = await Promise.all([dados("setor.json"), dados("meta.json")]);
  let o;
  try { o = await dados(`op/${r}.json`); } catch { main.innerHTML = `<p class="vazio">${T(`Não achamos a operadora com registro ${esc(r)}.`, `We couldn't find an insurer with registration number ${esc(r)}.`)} <a href="/">${T("Voltar para a busca", "Back to search")}</a>.</p>`; return; }
  const s = situacao(o.igr12, setor.igr12);
  document.title = `${o.nome}: ${T("reclamações e nota na ANS", "complaints and ANS score")} | Planômetro`;
  const mediaPorte = o.porte ? setor.porte_igr12?.[o.porte] : null;
  const tendencia = o.igr12_ant != null
    ? (o.igr12 < o.igr12_ant ? T(`Nos 12 meses anteriores, a taxa era ${um(o.igr12_ant)}: caiu.`, `In the previous 12 months the rate was ${um(o.igr12_ant)}: it went down.`) : o.igr12 > o.igr12_ant ? T(`Nos 12 meses anteriores, a taxa era ${um(o.igr12_ant)}: subiu.`, `In the previous 12 months the rate was ${um(o.igr12_ant)}: it went up.`) : T("A taxa ficou igual à dos 12 meses anteriores.", "The rate is the same as in the previous 12 months."))
    : "";
  const setorMap = Object.fromEntries(setor.serie.map(p => [p.c, p.igr]));
  const nip = o.nip;
  const reajAtual = (o.reajuste_serie || []).filter(x => x.ciclo === meta.reajuste.ciclo_atual);
  const idssTxt = o.idss != null
    ? `<strong>${dois(o.idss)}</strong><span>${T(`nota ANS (IDSS ${meta.idss.ano_atual}, ano-base ${meta.idss.ano_base}), de 0 a 1. Maior é melhor.`, `ANS score (IDSS ${meta.idss.ano_atual}, base year ${meta.idss.ano_base}), from 0 to 1. Higher is better.`)}</span>`
    : `<strong>—</strong><span>${T(`sem IDSS ${meta.idss.ano_atual}`, `no IDSS ${meta.idss.ano_atual}`)}${o.idss_ultimo ? `. ${T("Último publicado", "Last published")}: ${dois(o.idss_ultimo.idss)} (IDSS ${o.idss_ultimo.ano})` : ""}</span>`;
  main.innerHTML = `
    <article class="ficha">
      <p class="sub"><a href="/">${T("Operadoras", "Insurers")}</a></p>
      <h1>${esc(o.nome)}</h1>
      <p class="razao">${esc(o.razao)}, ${T("registro ANS", "ANS registration")} ${o.r}${o.mod ? `, ${esc(o.mod.toLowerCase())}` : ""}${o.porte ? `, ${T(`porte ${esc(porteTxt(o.porte))}`, `${esc(porteTxt(o.porte))} insurer`)}` : ""}</p>
      ${o.ativa ? "" : `<p class="alerta">${T("Esta operadora não aparece na lista de operadoras ativas da ANS publicada hoje, mas ainda tem beneficiários no último IGR.", "This insurer is not on today's ANS list of active insurers, but it still has members in the latest IGR.")}</p>`}

      <section class="veredito">
        <span class="selo ${s.cls}">${s.txt}</span> ${avisoMeses(o)}
        <div class="grande" style="margin-top:14px">${um(o.igr12)}</div>
        <p class="frase">${T(`reclamações por mês para cada 100 mil beneficiários, de ${mes(meta.igr.janela12[0])} a ${mes(meta.igr.janela12[1])}`, `complaints per month per 100,000 members, from ${mes(meta.igr.janela12[0])} to ${mes(meta.igr.janela12[1])}`)}${o.meses12 != null && o.meses12 < 12 ? T(` (conta feita com os ${o.meses12} meses que a operadora tem nesse período)`, ` (based on the ${o.meses12} months the insurer has in this period)`) : ""}. ${T("Média do setor", "Industry average")}: ${um(setor.igr12)}.${mediaPorte != null ? T(` Média das operadoras de porte ${porteTxt(o.porte)}: ${um(mediaPorte)}.`, ` Average for ${porteTxt(o.porte)} insurers: ${um(mediaPorte)}.`) : ""} ${tendencia}</p>
        ${traducao100mil(o.igr12, setor.igr12)}
        ${termometro(null, 'id="termo-op"')}
        <div class="termo-legenda"><span>${T("menos reclamações", "fewer complaints")}</span><span>${T("média do setor", "industry average")}</span><span>${T("mais reclamações", "more complaints")}</span></div>
        <div class="indicadores">
          <div><strong>${milhoes(o.ben)}</strong><span>${T("beneficiários", "members")} (${mes(o.igr_serie.at(-1)?.cb)})</span></div>
          <div><strong>${int(o.rec12)}</strong><span>${T("reclamações no IGR em 12 meses", "IGR complaints in 12 months")}</span></div>
          <div><strong>${pct(o.resolvido_pct)}</strong><span>${o.resolvido_pct == null ? T("poucas respostas para calcular quantos disseram que foi resolvido", "too few answers to calculate how many said it was resolved") : T(`disseram à ANS que o problema foi resolvido (${int(o.respostas)} responderam)`, `told ANS the problem was resolved (${int(o.respostas)} answered)`)}</span></div>
          <div>${idssTxt}</div>
          <div><strong>${reajAtual.length ? pct(reajAtual[0].unico) : "—"}</strong><span>${reajAtual.length ? T(`reajuste ${meta.reajuste.ciclo_atual} dos planos coletivos com menos de 30 vidas`, `${meta.reajuste.ciclo_atual} price increase for group plans with fewer than 30 members`) : T(`sem reajuste de agrupamento publicado para ${meta.reajuste.ciclo_atual}`, `no pooled price increase published for ${meta.reajuste.ciclo_atual}`)}</span></div>
        </div>
        ${entendaNumeros()}
        <div class="acoes">
          <a class="botao" href="/comparar/${o.r}">${T("Comparar com outra", "Compare with another")}</a>
          <button class="botao sec" id="compartilhar">${T("Compartilhar", "Share")}</button>
          <a class="botao sec" href="/como-reclamar">${T("Como reclamar na ANS", "How to complain to ANS")}</a>
        </div>
        <p class="nota" style="margin-top:14px"><a href="/reportar?registro=${o.r}&pagina=/operadora/${o.r}">${T("Achou algum erro nesta página? Avise", "Found a mistake on this page? Let us know")}</a></p>
      </section>

      <div id="parecidas"></div>

      <h2>${T("Reclamações mês a mês", "Complaints month by month")}</h2>
      <p class="sub">${T("Taxa de reclamações por 100 mil beneficiários (IGR) publicada pela ANS, comparada com o setor.", "Complaint rate per 100,000 members (IGR) published by ANS, compared with the industry.")}</p>
      ${linhas([
        { nome: o.nome, cor: "var(--sinal)", pontos: o.igr_serie.slice(-36).map(p => ({ x: p.c, y: p.igr })) },
        { nome: T("Média do setor", "Industry average"), cor: "var(--tinta)", tracejado: true, espessura: 1.5, pontos: o.igr_serie.slice(-36).map(p => ({ x: p.c, y: setorMap[p.c] ?? null })) },
      ])}

      ${nip && nip.total ? `
      <h2>${T("Do que as pessoas reclamam", "What people complain about")}</h2>
      <p class="sub">${T(`${int(nip.total)} reclamações na base NIP da ANS entre ${mes(nip.janela[0])} e ${mes(nip.janela[1])}, por assunto. A NIP tem uma linha por reclamação e é uma base diferente do IGR, por isso o total pode não bater exatamente com o número acima.`, `${int(nip.total)} complaints in the ANS NIP database between ${mes(nip.janela[0])} and ${mes(nip.janela[1])}, by topic (names as ANS publishes them, in Portuguese). NIP has one row per complaint and is a different database from the IGR, so the total may not match the number above exactly.`)}</p>
      ${barras(nip.assuntos.slice(0, 8), a => a.a, a => a.n, nip.total)}
      <h3>${T("Estado de quem reclamou", "Complainant's state")}</h3>
      ${barras(nip.ufs.slice(0, 8), u => u.uf === "NI" ? T("Não informado", "Not informed") : u.uf, u => u.n, nip.total)}
      ${nip.resolvido && (nip.resolvido.sim + nip.resolvido.nao) ? `<h3>${T("O problema foi resolvido?", "Was the problem resolved?")}</h3>
      <p class="sub">${T("Resposta do próprio beneficiário à ANS depois da mediação. Muita gente não responde.", "The member's own answer to ANS after mediation. Many people don't answer.")}</p>
      ${barras([{ r: T("Sim, resolvido", "Yes, resolved"), n: nip.resolvido.sim }, { r: T("Não resolvido", "Not resolved"), n: nip.resolvido.nao }], x => x.r, x => x.n, nip.resolvido.sim + nip.resolvido.nao)}` : ""}` : ""}

      ${o.reajuste_serie?.length ? `<h2>${T("Reajuste dos planos coletivos com menos de 30 vidas", "Price increase for group plans with fewer than 30 members")}</h2>
      <p class="sub">${T("A ANS obriga a operadora a juntar todos os contratos coletivos com menos de 30 pessoas e aplicar um reajuste único a eles. Este é o percentual informado à ANS em cada ciclo.", "ANS requires each insurer to pool all group contracts with fewer than 30 people and apply a single price increase to them. This is the percentage reported to ANS each cycle.")}</p>
      ${(() => { const unicos = o.reajuste_serie.filter(x => x.unico != null); return unicos.length > 1 ? linhas([{ nome: T("Reajuste único", "Single increase"), cor: "var(--sinal)", pontos: unicos.map(x => ({ x: String(x.ciclo), y: x.unico })) }], { formato: v => `${nf1.format(v)}%` }) : ""; })()}
      <div class="tabela-rolar"><table class="tabela-simples">
        <thead><tr><th scope="col">${T("Ciclo", "Cycle")}</th><th scope="col">${T("Reajuste único", "Single increase")}</th><th scope="col">${T("Ambulatorial", "Outpatient")}</th><th scope="col">${T("Hospitalar sem obstetrícia", "Hospital without obstetrics")}</th><th scope="col">${T("Hospitalar com obstetrícia", "Hospital with obstetrics")}</th><th scope="col">${T("Contratos", "Contracts")}</th><th scope="col">${T("Beneficiários", "Members")}</th></tr></thead>
        <tbody>${o.reajuste_serie.slice().reverse().map(x => `<tr><th scope="row">${x.ciclo}</th><td>${pct(x.unico)}</td><td>${pct(x.ambulatorial)}</td><td>${pct(x.hosp_sem_obst)}</td><td>${pct(x.hosp_com_obst)}</td><td>${int(x.contratos)}</td><td>${int(x.beneficiarios)}</td></tr>`).join("")}</tbody>
      </table></div>` : ""}

      ${o.idss_serie.length ? `<h2>${T("Nota da ANS ao longo dos anos", "ANS score over the years")}</h2>
      <p class="sub">${T("IDSS: índice de desempenho que a ANS publica todo ano, de 0 a 1. Quanto maior, melhor. O eixo mostra o ano do programa.", "IDSS: performance index ANS publishes every year, from 0 to 1. Higher is better. The axis shows the program year.")}</p>
      ${linhas([{ nome: "IDSS", cor: "var(--menta)", pontos: o.idss_serie.map(p => ({ x: String(p.ano), y: p.idss })) }], { formato: dois })}` : ""}

      ${o.cadastro ? `<h2>${T("Dados de cadastro na ANS", "ANS registration details")}</h2>
      <dl class="cadastro">
        <dt>CNPJ</dt><dd>${esc(cnpj(o.cadastro.cnpj))}</dd>
        <dt>${T("Sede", "Headquarters")}</dt><dd>${esc(o.cadastro.cidade)}${o.cadastro.uf ? ` / ${o.cadastro.uf}` : ""}</dd>
        <dt>${T("Na ANS desde", "Registered with ANS since")}</dt><dd>${o.cadastro.registro_ans_desde ? esc(o.cadastro.registro_ans_desde.split("-").reverse().join("/")) : "—"}</dd>
      </dl>` : ""}

      <h3>${T("Ver em outros lugares", "See it elsewhere")}</h3>
      <p><a href="https://www.consumidor.gov.br/" rel="noopener">Consumidor.gov.br</a>, <a href="https://www.reclameaqui.com.br/busca/?q=${encodeURIComponent(o.nome)}" rel="noopener">Reclame Aqui</a> ${T("e a", "and the")} <a href="https://www.gov.br/ans/pt-br/assuntos/informacoes-e-avaliacoes-de-operadoras" rel="noopener">${T("página de avaliações da ANS", "ANS ratings page")}</a>${T(".", " (in Portuguese).")}</p>
      <p class="nota">${T("Esses sites não fazem parte dos números desta página.", "These sites are not part of the numbers on this page.")}</p>
    </article>`;
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const termo = $("#termo-op");
    if (termo && s.pos != null) { termo.insertAdjacentHTML("beforeend", `<span class="ponto" style="left:0%"></span>`); requestAnimationFrame(() => { $(".ponto", termo).style.left = `${s.pos}%`; }); }
  }));
  dados("operadoras.json").then(ops => {
    const lista = parecidas(o, ops), caixa = $("#parecidas");
    if (!lista.length || !caixa) return;
    const MAX = 6;
    caixa.innerHTML = `<aside class="parecidas">
      <h3>${T("Não é esta? Há outras operadoras com nome parecido", "Not this one? There are other insurers with a similar name")}</h3>
      <p class="sub">${T("Cada uma tem registro próprio na ANS e números próprios. Confira na carteirinha ou no contrato qual é a sua.", "Each one has its own ANS registration and its own numbers. Check your member card or contract to see which one is yours.")}</p>
      <ul>${lista.slice(0, MAX).map(x => `<li><a href="/operadora/${x.r}"><span class="nome">${esc(x.nome)}</span><small>${[x.mod, [x.cidade, x.uf].filter(Boolean).join(" / ")].filter(Boolean).map(esc).join(", ")}, ${milhoes(x.ben)} ${T("beneficiários", "members")}</small></a></li>`).join("")}</ul>
      ${lista.length > MAX ? `<p class="nota">${T(`E mais ${lista.length - MAX}. Use a busca da <a href="/">página inicial</a> com o nome e a cidade.`, `And ${lista.length - MAX} more. Use the search on the <a href="/">home page</a> with the name and city.`)}</p>` : ""}
    </aside>`;
  }).catch(() => {});
  $("#compartilhar").addEventListener("click", () => compartilhar(T(`${o.nome}: ${um(o.igr12)} reclamações por mês a cada 100 mil beneficiários (média do setor: ${um(setor.igr12)}). Dados oficiais da ANS no Planômetro:`, `${o.nome}: ${um(o.igr12)} complaints per month per 100,000 members (industry average: ${um(setor.igr12)}). Official ANS data on Planômetro:`)));
}

async function comparar(a, b) {
  const [ops, setor, meta] = await Promise.all([dados("operadoras.json"), dados("setor.json"), dados("meta.json")]);
  const [A, B] = await Promise.all([a ? dados(`op/${a}.json`).catch(() => null) : null, b ? dados(`op/${b}.json`).catch(() => null) : null]);
  const lado = (o, id) => `<div class="lado">
      <div class="busca"><label class="sub" for="${id}">${o ? T("Trocar operadora", "Change insurer") : T("Escolha uma operadora", "Choose an insurer")}</label><input id="${id}" type="search" placeholder="${T("Nome do plano", "Plan name")}" autocomplete="off"><ul class="sugestoes" id="${id}-sug"></ul></div>
      ${o ? `<h3>${esc(o.nome)}</h3><span class="selo ${situacao(o.igr12, setor.igr12).cls}">${situacao(o.igr12, setor.igr12).txt}</span> ${avisoMeses(o)}` : `<p class="vazio">${T("Nenhuma escolhida ainda.", "None chosen yet.")}</p>`}
    </div>`;
  const linhasTab = [
    [T("Reclamações por 100 mil (média de 12 meses)", "Complaints per 100K (12-month average)"), o => o.igr12, um, -1],
    [`${T("Reclamações por 100 mil", "Complaints per 100K")} (${mes(meta.igr.ultima_competencia)})`, o => o.igr, um, -1],
    [T("Na prática: 1 reclamação por mês a cada… clientes", "In practice: 1 complaint per month for every… members"), o => o.igr12 > 0 ? Math.round(100000 / o.igr12) : null, int, 1],
    [T("Reclamações no IGR em 12 meses", "IGR complaints in 12 months"), o => o.rec12, int, 0],
    [T("Beneficiários", "Members"), o => o.ben, int, 0],
    [T("Disseram que foi resolvido", "Said it was resolved"), o => o.resolvido_pct, pct, 1],
    [`${T("Nota ANS", "ANS score")} (IDSS ${meta.idss.ano_atual})`, o => o.idss, dois, 1],
    [`${T("Reajuste coletivos com menos de 30 vidas", "Increase, group plans under 30 members")} (${meta.reajuste.ciclo_atual})`, o => o.reajuste, pct, -1],
    [T("Assunto mais reclamado", "Top complaint topic"), o => o.top_assunto, v => esc(v ?? "—"), 0],
  ];
  main.innerHTML = `
    <section class="hero"><h1>${T("Compare dois planos", "Compare two plans")}</h1><p>${T("Lado a lado, com os mesmos números oficiais da ANS.", "Side by side, with the same official ANS numbers.")}</p></section>
    <div class="duelo">${lado(A, "qa")}${lado(B, "qb")}</div>
    ${A && B ? `
      <div class="tabela-rolar"><table class="tabela-duelo">
        <thead><tr><th></th><th scope="col">${esc(A.nome)}</th><th scope="col">${esc(B.nome)}</th></tr></thead>
        <tbody>${linhasTab.map(([rot, f, fmt, dir]) => {
          const va = f(A), vb = f(B);
          const melhorA = dir && va != null && vb != null && dir * (va - vb) > 0, melhorB = dir && va != null && vb != null && dir * (vb - va) > 0;
          return `<tr><th scope="row">${rot}</th><td class="${melhorA ? "melhor" : ""}">${fmt(va)}</td><td class="${melhorB ? "melhor" : ""}">${fmt(vb)}</td></tr>`;
        }).join("")}</tbody>
      </table></div>
      <h2>${T("Reclamações mês a mês", "Complaints month by month")}</h2>
      ${(() => {
        const cs = [...new Set([...A.igr_serie, ...B.igr_serie].map(p => p.c))].sort().slice(-24);
        const m = o => Object.fromEntries(o.igr_serie.map(p => [p.c, p.igr]));
        const ma = m(A), mb = m(B);
        return linhas([
          { nome: A.nome, cor: "var(--sinal)", pontos: cs.map(c => ({ x: c, y: ma[c] ?? null })) },
          { nome: B.nome, cor: "var(--foco)", pontos: cs.map(c => ({ x: c, y: mb[c] ?? null })) },
        ]);
      })()}
      <div class="acoes"><button class="botao" id="compartilhar">${T("Compartilhar comparação", "Share comparison")}</button></div>
      <p class="nota">${T(`✓ marca o melhor resultado em cada linha que dá para comparar. Período: ${mes(meta.igr.janela12[0])} a ${mes(meta.igr.janela12[1])}.`, `✓ marks the better result in each row that can be compared. Period: ${mes(meta.igr.janela12[0])} to ${mes(meta.igr.janela12[1])}.`)}</p>` : ""}`;
  ligarBusca($("#qa"), $("#qa-sug"), ops, r => navegar(`/comparar/${r}${b ? `/${b}` : ""}`));
  ligarBusca($("#qb"), $("#qb-sug"), ops, r => navegar(`/comparar/${a || "-"}/${r}`));
  if (A && B) $("#compartilhar").addEventListener("click", () => compartilhar(T(`${A.nome} x ${B.nome}: ${um(A.igr12)} contra ${um(B.igr12)} reclamações por mês a cada 100 mil beneficiários. Compare no Planômetro:`, `${A.nome} vs ${B.nome}: ${um(A.igr12)} vs ${um(B.igr12)} complaints per month per 100,000 members. Compare on Planômetro:`)));
}

async function metodologia() {
  const meta = await dados("meta.json");
  main.innerHTML = T(`<article class="texto">
    <section class="hero"><h1>Metodologia</h1><p>O Planômetro só mostra números publicados pela ANS ou contas simples feitas em cima deles, explicadas aqui. Nada é estimado. Quando a ANS não publica um dado, aparece um traço.</p></section>
    <h2>De onde vêm os números</h2>
    <ul>
      <li><strong>Reclamações por 100 mil beneficiários (IGR).</strong> Índice Geral de Reclamações, publicado pela ANS todo mês. É o número de reclamações recebidas pela agência dividido pelo número de beneficiários da operadora, vezes 100 mil. Quanto maior, pior. Último mês publicado: ${mes(meta.igr.ultima_competencia)} (arquivo atualizado pela ANS em ${meta.igr.atualizado_ans ? meta.igr.atualizado_ans.split("-").reverse().join("/") : "—"}).</li>
      <li><strong>Média de 12 meses.</strong> Soma das reclamações dos últimos 12 meses dividida pela soma dos beneficiários no mesmo período, vezes 100 mil. É a mesma conta do IGR, num período maior, para um mês ruim não distorcer tudo. Se a operadora tem menos de 12 meses no período, a conta usa os meses que existem (mínimo de ${meta.igr.min_meses}) e o site avisa.</li>
      <li><strong>Comparação com o ano anterior.</strong> Só aparece quando a operadora tem os 12 meses anteriores completos, com pelo menos 1.000 beneficiários em média e pelo menos metade do tamanho atual. Sem isso, uma operadora que cresceu de repente pareceria ter melhorado muito sem ter melhorado.</li>
      <li><strong>Assuntos, estados e "foi resolvido?".</strong> Vêm da base de reclamações da ANS (NIP), uma linha por reclamação. O % resolvido conta só quem respondeu "sim" ou "não" e só aparece quando pelo menos 30 beneficiários responderam.</li>
      <li><strong>Nota ANS (IDSS).</strong> Índice de Desempenho da Saúde Suplementar, que a ANS publica uma vez por ano, de 0 a 1. O site mostra o IDSS ${meta.idss.ano_atual} (ano-base ${meta.idss.ano_base}) e não mistura anos: quem não tem nota de ${meta.idss.ano_atual} aparece sem nota, com o último valor publicado ao lado.</li>
      <li><strong>Reajuste.</strong> Percentual de reajuste único que cada operadora informa à ANS para o agrupamento dos contratos coletivos com menos de 30 vidas. Último ciclo publicado: ${meta.reajuste.ciclo_atual}. Não vale para planos individuais nem para coletivos com 30 vidas ou mais.</li>
      <li><strong>Cadastro.</strong> Lista de operadoras ativas da ANS, atualizada diariamente. E-mails e nomes de representantes do cadastro não são publicados aqui.</li>
    </ul>
    <h2>Comparação com a média</h2>
    <p>O termômetro compara a taxa de 12 meses da operadora com a média do setor. Até 20% abaixo ou acima da média conta como "perto da média". Abaixo disso, menos reclamações. Acima, mais. A página de cada operadora também mostra a média das operadoras do mesmo porte (pequeno, médio ou grande, conforme a ANS).</p>
    <h2>Limites dos dados</h2>
    <ul>
      <li>Os dados são da operadora, não do hospital, do produto ou da rede credenciada.</li>
      <li>Só entram reclamações feitas na ANS. Quem reclama só na operadora, no Procon ou na Justiça não aparece.</li>
      <li>Operadoras pequenas oscilam muito: poucas reclamações já mudam bastante a taxa.</li>
      <li>A lista tem as operadoras com beneficiários de assistência médica no último IGR. Planos exclusivamente odontológicos ficam de fora por enquanto. Reclamações contra operadoras que não estão na lista entram na média do setor, mas não no ranking.</li>
    </ul>
    <h2>Fontes</h2>
    <ul>${Object.entries(meta.fontes).map(([, u]) => `<li><a href="${esc(u.replace("{ano}", meta.igr.ultima_competencia.slice(0, 4)))}" rel="noopener">${esc(u.split("/").slice(-2).join("/").replace("{ano}", "ANO"))}</a></li>`).join("")}</ul>
    <h2>Busca por preço</h2>
    <p>O preço é o valor comercial da mensalidade, por faixa de idade, que a operadora informa à ANS na nota técnica de registro de cada plano (NTRP). O site usa a nota técnica mais recente de cada plano, junto com o cadastro de características dos planos e a lista de municípios onde cada um é vendido, todos dos dados abertos da ANS. Entram só planos ativos, médico-hospitalares e com mensalidade fixa (preestabelecida). Ficam de fora planos de autogestão, que só aceitam funcionários ou associados de uma organização, e planos exclusivamente odontológicos. O valor não é corrigido nem estimado: é o registrado, com a data do registro. Não é uma cotação.</p>
    <p>Também dá para filtrar pelos hospitais da rede na cidade escolhida. A lista de hospitais de cada plano vem da ANS (produtos e prestadores hospitalares) e o nome fantasia e o bairro de cada hospital vêm do Cadastro Nacional de Estabelecimentos de Saúde (CNES), do Ministério da Saúde. Só vínculos sem data de fim entram. O site não usa a latitude e longitude do CNES, porque em vários hospitais ela está errada.</p>
    <h2>Atualização e histórico</h2>
    <p>Um robô baixa os arquivos da ANS nos dias 12 e 20 de cada mês, refaz e confere todas as contas e, quando há mês novo, reconstrói o site. Se alguma conferência falhar, o site continua com a versão anterior.</p>
    <p>Cada carga é gravada num banco de dados que não apaga nada: se a ANS alterar um número antigo, a versão anterior continua guardada, com a data em que mudou. Os arquivos originais da ANS também ficam arquivados no repositório do projeto, com a impressão digital (SHA-256) de cada um. Assim dá para provar o que o site mostrava e de onde veio, mesmo se a ANS mudar ou apagar os dados depois.</p>
    <p>Dados deste site gerados em ${dataLonga(meta.gerado_em)}, direto do portal de dados abertos da ANS.</p>
  </article>`, `<article class="texto">
    <section class="hero"><h1>Methodology</h1><p>Planômetro only shows numbers published by ANS, Brazil's national health insurance regulator, or simple calculations on top of them, explained here. Nothing is estimated. When ANS does not publish a figure, a dash is shown.</p></section>
    <h2>Where the numbers come from</h2>
    <ul>
      <li><strong>Complaints per 100,000 members (IGR).</strong> General Complaints Index, published by ANS every month. It is the number of complaints the agency received divided by the insurer's number of members, times 100,000. Higher is worse. Latest month published: ${mes(meta.igr.ultima_competencia)} (file updated by ANS on ${meta.igr.atualizado_ans ? dataLonga(meta.igr.atualizado_ans + "T12:00:00") : "—"}).</li>
      <li><strong>12-month average.</strong> Total complaints over the last 12 months divided by total members over the same period, times 100,000. It is the same calculation as the IGR over a longer period, so one bad month doesn't distort everything. If the insurer has fewer than 12 months in the period, the calculation uses the months available (minimum ${meta.igr.min_meses}) and the site flags it.</li>
      <li><strong>Comparison with the previous year.</strong> Only shown when the insurer has the full previous 12 months, at least 1,000 members on average and at least half its current size. Otherwise an insurer that grew suddenly would look much better without having improved.</li>
      <li><strong>Topics, states and "was it resolved?".</strong> From the ANS complaints database (NIP), one row per complaint. The resolved % only counts people who answered "yes" or "no" and is only shown when at least 30 members answered.</li>
      <li><strong>ANS score (IDSS).</strong> Supplementary Health Performance Index, published by ANS once a year, from 0 to 1. The site shows IDSS ${meta.idss.ano_atual} (base year ${meta.idss.ano_base}) and does not mix years: insurers without a ${meta.idss.ano_atual} score are shown without one, with the last published value next to it.</li>
      <li><strong>Price increase.</strong> The single increase each insurer reports to ANS for its pool of group contracts with fewer than 30 members. Latest cycle published: ${meta.reajuste.ciclo_atual}. It does not apply to individual plans or to group plans with 30 or more members.</li>
      <li><strong>Registration.</strong> ANS list of active insurers, updated daily. E-mails and names of representatives in the registry are not published here.</li>
    </ul>
    <h2>Comparison with the average</h2>
    <p>The thermometer compares the insurer's 12-month rate with the industry average. Up to 20% below or above the average counts as "close to the average". Below that, fewer complaints. Above, more. Each insurer's page also shows the average for insurers of the same size (small, medium or large, as classified by ANS).</p>
    <h2>Data limitations</h2>
    <ul>
      <li>The data is about the insurer, not the hospital, the product or the provider network.</li>
      <li>Only complaints filed with ANS count. People who complain only to the insurer, to consumer protection agencies or in court don't show up.</li>
      <li>Small insurers swing a lot: a few complaints change the rate a lot.</li>
      <li>The list includes insurers with medical-plan members in the latest IGR. Dental-only plans are left out for now. Complaints against insurers not on the list count toward the industry average, but not the ranking.</li>
      <li>Insurer names, complaint topics and insurer types are shown exactly as ANS publishes them, in Portuguese.</li>
    </ul>
    <h2>Sources</h2>
    <ul>${Object.entries(meta.fontes).map(([, u]) => `<li><a href="${esc(u.replace("{ano}", meta.igr.ultima_competencia.slice(0, 4)))}" rel="noopener">${esc(u.split("/").slice(-2).join("/").replace("{ano}", "YEAR"))}</a></li>`).join("")}</ul>
    <h2>Price search</h2>
    <p>The price is the monthly commercial value, by age band, that the insurer reports to ANS in each plan's registration technical note (NTRP). The site uses each plan's most recent technical note, together with the ANS plan characteristics registry and the list of cities where each plan is sold, all from ANS open data. Only active, medical, fixed-premium (pre-set) plans are included. Self-managed plans, which only accept employees or members of an organization, and dental-only plans are left out. The value is neither adjusted nor estimated: it is the registered value, with its registration date. It is not a quote.</p>
    <p>You can also filter by network hospitals in the chosen city. Each plan's hospital list comes from ANS (plan products and hospital providers), and each hospital's trade name and neighborhood come from the Ministry of Health's National Registry of Health Facilities (CNES). Only links with no end date are included. The site does not use CNES latitude and longitude, because it is wrong for several hospitals.</p>
    <h2>Updates and history</h2>
    <p>A bot downloads the ANS files on the 12th and 20th of every month, redoes and checks every calculation and, when there is a new month, rebuilds the site. If any check fails, the site keeps the previous version.</p>
    <p>Every load is saved to a database that never deletes anything: if ANS changes an old number, the previous version stays stored, with the date it changed. The original ANS files are also archived in the project repository, with each one's fingerprint (SHA-256). That way we can prove what the site showed and where it came from, even if ANS changes or deletes the data later.</p>
    <p>Data on this site generated on ${dataLonga(meta.gerado_em)}, straight from the ANS open data portal.</p>
  </article>`);
}

async function sobre() {
  main.innerHTML = T(`<article class="texto">
    <section class="hero"><h1>Sobre o Planômetro</h1><p>Um jeito simples de ver como cada plano de saúde se comporta, com os números que a ANS já publica e quase ninguém consegue ler.</p></section>
    <h2>Por que existe</h2>
    <p>A ANS publica todo mês quantas reclamações cada operadora recebe, a nota de desempenho e os reajustes. Esses dados são públicos, mas ficam espalhados em planilhas enormes. O Planômetro junta tudo num lugar só, para qualquer pessoa entender em dois cliques antes de escolher, trocar ou cobrar o seu plano.</p>
    <h2>Independência</h2>
    <p>É um projeto independente, sem vínculo com operadoras, corretoras, hospitais, partidos ou com a própria ANS. Nenhuma empresa paga para aparecer ou para sair. Os números são mostrados como a ANS publica, mesmo quando são ruins para alguém.</p>
    <h2>Código aberto</h2>
    <p>Todo o código que baixa os dados, faz as contas e monta o site é aberto, no <a href="https://github.com/diegomarcuz/planometro" rel="noopener">GitHub</a>, para qualquer pessoa conferir como cada número foi calculado. A <a href="/metodologia">metodologia</a> explica cada conta.</p>
    <h2>Achou um erro?</h2>
    <p>Os números podem ser conferidos nas fontes oficiais listadas na <a href="/metodologia">metodologia</a>. Se algo não bater, <a href="/reportar">use o formulário de reportar erro</a>. Não pedimos nenhum dado pessoal.</p>
  </article>`, `<article class="texto">
    <section class="hero"><h1>About Planômetro</h1><p>A simple way to see how each Brazilian health insurer performs, using the numbers ANS already publishes and almost nobody can read.</p></section>
    <h2>Why it exists</h2>
    <p>Every month ANS, Brazil's national health insurance regulator, publishes how many complaints each insurer gets, their performance score and their price increases. The data is public, but it's scattered across huge spreadsheets. Planômetro puts it all in one place, so anyone can understand it in two clicks before choosing, switching or pushing back on their plan.</p>
    <h2>Independence</h2>
    <p>It is an independent project, with no ties to insurers, brokers, hospitals, political parties or ANS itself. No company pays to appear or to be removed. Numbers are shown as ANS publishes them, even when they look bad for someone.</p>
    <h2>Open source</h2>
    <p>All the code that downloads the data, does the math and builds the site is open on <a href="https://github.com/diegomarcuz/planometro" rel="noopener">GitHub</a>, so anyone can check how each number was calculated. The <a href="/metodologia">methodology</a> explains every calculation.</p>
    <h2>Found a mistake?</h2>
    <p>The numbers can be checked against the official sources listed in the <a href="/metodologia">methodology</a>. If something doesn't match, <a href="/reportar">use the report form</a>. We don't ask for any personal data.</p>
  </article>`);
}

async function comoReclamar() {
  main.innerHTML = T(`<article class="texto">
    <section class="hero"><h1>Como reclamar do seu plano na ANS</h1><p>Toda reclamação registrada na ANS entra nos números deste site e pode virar processo contra a operadora.</p></section>
    <ol class="passos">
      <li><h3>Fale primeiro com a operadora</h3><p>Ligue ou use o canal digital do seu plano e anote o número de protocolo. A ANS pede esse protocolo.</p></li>
      <li><h3>Separe os documentos</h3><p>CPF, número da carteirinha, o protocolo da operadora e o que comprovar o problema, como pedido médico, negativa ou boletos.</p></li>
      <li><h3>Registre na ANS</h3><p>Pelos <a href="https://www.gov.br/ans/pt-br/canais_atendimento/canais-de-atendimento-ao-consumidor" rel="noopener">canais de atendimento ao consumidor da ANS</a>: formulário na internet, Disque ANS (0800 701 9656) ou atendimento presencial com agendamento.</p></li>
      <li><h3>Acompanhe a resposta</h3><p>A ANS manda a reclamação para a operadora, que tem prazo para responder. Depois, você pode dizer à ANS se o problema foi resolvido. Essa resposta aparece no Planômetro como "disseram que foi resolvido".</p></li>
    </ol>
    <p><a class="botao" href="https://www.gov.br/ans/pt-br/canais_atendimento/canais-de-atendimento-ao-consumidor" rel="noopener">Abrir os canais da ANS</a></p>
    <p class="nota">O Planômetro não registra reclamações nem fala em nome da ANS. Confira prazos e regras no site oficial.</p>
  </article>`, `<article class="texto">
    <section class="hero"><h1>How to complain about your plan to ANS</h1><p>Every complaint filed with ANS counts toward the numbers on this site and can lead to proceedings against the insurer.</p></section>
    <ol class="passos">
      <li><h3>Talk to the insurer first</h3><p>Call or use your plan's digital channel and write down the protocol number. ANS asks for it.</p></li>
      <li><h3>Gather your documents</h3><p>CPF, member card number, the insurer's protocol number and anything that proves the problem, such as a doctor's request, a denial or bills.</p></li>
      <li><h3>File with ANS</h3><p>Through the <a href="https://www.gov.br/ans/pt-br/canais_atendimento/canais-de-atendimento-ao-consumidor" rel="noopener">ANS consumer service channels</a> (in Portuguese): online form, Disque ANS (0800 701 9656) or in person by appointment.</p></li>
      <li><h3>Follow the answer</h3><p>ANS forwards the complaint to the insurer, which has a deadline to respond. Afterwards, you can tell ANS whether the problem was resolved. That answer shows up on Planômetro as "said it was resolved".</p></li>
    </ol>
    <p><a class="botao" href="https://www.gov.br/ans/pt-br/canais_atendimento/canais-de-atendimento-ao-consumidor" rel="noopener">Open the ANS channels</a></p>
    <p class="nota">Planômetro does not file complaints or speak for ANS. Check deadlines and rules on the official site.</p>
  </article>`);
}

async function reportar() {
  const q = new URLSearchParams(location.search);
  const registro = /^\d{6}$/.test(q.get("registro") || "") ? q.get("registro") : "";
  const pagina = /^\/(?!\/)[\w\-/]*$/.test(q.get("pagina") || "") ? q.get("pagina").slice(0, 200) : "";
  let nomeOp = "";
  if (registro) { try { nomeOp = (await dados(`op/${registro}.json`)).nome; } catch { /* sem nome */ } }
  main.innerHTML = `<article class="texto">
    <section class="hero"><h1>${T("Reportar um erro", "Report a mistake")}</h1><p>${T("Viu um número estranho, uma operadora faltando ou algo que não funciona? Conte aqui. Cada relato é conferido contra os dados da ANS.", "Seen a strange number, a missing insurer or something that doesn't work? Tell us here. Every report is checked against ANS data.")}</p></section>
    <form id="form-reporte" class="formulario" novalidate>
      ${nomeOp ? `<p class="sub">${T("Sobre", "About")}: <strong>${esc(nomeOp)}</strong></p>` : ""}
      <label for="f-tipo">${T("O que aconteceu?", "What happened?")}</label>
      <select id="f-tipo" name="tipo" required>
        <option value="">${T("Escolha uma opção", "Choose an option")}</option>
        <option value="numero_errado">${T("Um número parece errado", "A number looks wrong")}</option>
        <option value="operadora_faltando">${T("Falta uma operadora", "An insurer is missing")}</option>
        <option value="nome_errado">${T("Nome ou dado de cadastro errado", "Wrong name or registration details")}</option>
        <option value="site_com_problema">${T("O site não está funcionando direito", "The site isn't working properly")}</option>
        <option value="sugestao">${T("Sugestão", "Suggestion")}</option>
        <option value="outro">${T("Outro", "Other")}</option>
      </select>
      <label for="f-msg">${T("Explique o que você viu", "Explain what you saw")}</label>
      <textarea id="f-msg" name="mensagem" rows="6" minlength="10" maxlength="2000" required placeholder="${T("Ex.: na página da operadora X, o número de beneficiários está diferente do que aparece no site da ANS.", "E.g. on insurer X's page, the number of members is different from the ANS website.")}"></textarea>
      <p class="nota">${T(`<span id="f-cont">0</span> de 2.000 caracteres`, `<span id="f-cont">0</span> of 2,000 characters`)}</p>
      <div class="isca" aria-hidden="true"><label for="f-site">${T("Não preencha este campo", "Leave this field empty")}</label><input id="f-site" name="site" tabindex="-1" autocomplete="off"></div>
      <p class="nota">${T("Não pedimos nome, e-mail nem telefone, e não guardamos seu IP. Por isso não conseguimos responder individualmente. Não escreva dados pessoais no texto.", "We don't ask for your name, e-mail or phone, and we don't store your IP. That's why we can't reply individually. Don't include personal data in the text.")}</p>
      <p id="f-erro" class="erro" role="alert" hidden></p>
      <button class="botao" type="submit" id="f-enviar">${T("Enviar relato", "Send report")}</button>
    </form>
    <div id="f-ok" class="sucesso" role="status" hidden><h2>${T("Relato enviado", "Report sent")}</h2><p>${T("Obrigado. Vamos conferir com os dados da ANS e corrigir o que estiver errado.", "Thanks. We'll check it against ANS data and fix anything that's wrong.")}</p><p><a href="${pagina || "/"}">${T("Voltar", "Back")}</a></p></div>
  </article>`;
  const inicioEm = Date.now();
  const form = $("#form-reporte"), erro = $("#f-erro"), msg = $("#f-msg");
  msg.addEventListener("input", () => { $("#f-cont").textContent = nf.format(msg.value.length); erro.hidden = true; });
  $("#f-tipo").addEventListener("change", () => { erro.hidden = true; });
  form.addEventListener("submit", async e => {
    e.preventDefault();
    const tipo = $("#f-tipo").value, mensagem = msg.value.trim();
    if (!tipo) { erro.textContent = T("Escolha o que aconteceu.", "Choose what happened."); erro.hidden = false; $("#f-tipo").focus(); return; }
    if (mensagem.length < 10) { erro.textContent = T("Escreva pelo menos 10 caracteres explicando o que você viu.", "Write at least 10 characters explaining what you saw."); erro.hidden = false; msg.focus(); return; }
    const botao = $("#f-enviar"); botao.disabled = true; botao.textContent = T("Enviando…", "Sending…");
    try {
      const r = await fetch("/api/reportar", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tipo, mensagem, registro, pagina, site: $("#f-site").value, t: Date.now() - inicioEm }) });
      const corpo = await r.json().catch(() => ({}));
      if (!r.ok) {
        const msgEn = { 400: "Check the fields: choose a type and write between 10 and 2,000 characters.", 429: "Too many reports in a short time. Try again later." }[r.status] || "Couldn't send right now. Try again in a few minutes.";
        throw new Error(T(corpo.erro || "Não deu para enviar agora. Tente de novo em alguns minutos.", msgEn));
      }
      form.hidden = true; $("#f-ok").hidden = false; $("#f-ok").focus?.();
    } catch (err) {
      erro.textContent = err.message; erro.hidden = false; botao.disabled = false; botao.textContent = T("Enviar relato", "Send report");
    }
  });
}



// ---------------------------------------------------------------- perguntas frequentes
async function perguntas() {
  const [setor, meta] = await Promise.all([dados("setor.json"), dados("meta.json")]);
  const top = (setor.assuntos || []).slice(0, 5);
  const periodo = T(`de ${mes(meta.nip.janela12[0])} a ${mes(meta.nip.janela12[1])}`, `from ${mes(meta.nip.janela12[0])} to ${mes(meta.nip.janela12[1])}`);
  const itens = [
    {
      id: "reclamacoes-mais-comuns",
      q: T("Quais são as reclamações mais comuns contra os planos de saúde?", "What are the most common complaints against health plans?"),
      a: `<p>${T(`Foram ${int(setor.assuntos_total)} reclamações na ANS ${periodo} contra as operadoras de planos médicos. Os motivos que mais aparecem:`, `There were ${int(setor.assuntos_total)} complaints to ANS ${periodo} against medical health insurers. The most common reasons:`)}</p>
        <ol>${top.map(x => `<li><strong>${esc(x.a.split(" › ").pop())}</strong>: ${um(x.n / setor.assuntos_total * 100)}%</li>`).join("")}</ol>
        <p>${T("Em resumo: a maioria das reclamações é sobre conseguir ser atendido, seja por regra do plano, por algo que o plano diz não cobrir, por falta de médico ou hospital credenciado, por demora ou por reembolso. Cada operadora tem a sua lista na página dela.", "In short: most complaints are about getting care, whether because of plan rules, something the plan says it doesn't cover, a lack of network doctors or hospitals, delays or reimbursement. Each insurer has its own list on its page.")}</p>`,
    },
    {
      id: "saude-mental",
      q: T("Dá para saber quantas reclamações envolvem saúde mental ou psicólogo?", "Can we tell how many complaints involve mental health or psychologists?"),
      a: `<p>${T("Não, com os dados oficiais de hoje. A ANS classifica cada reclamação pelo tipo de problema (cobertura, rede, prazo, reembolso, reajuste…), e não pela especialidade ou pelo tratamento. Então uma consulta com psicólogo negada entra, por exemplo, em \"Rol de Procedimentos e Cobertura Contratual\" ou em \"Prazos Máximos para Atendimento\", junto com todos os outros casos.", "Not with today's official data. ANS classifies each complaint by type of problem (coverage, network, waiting time, reimbursement, price increase…), not by specialty or treatment. So a denied psychologist appointment goes into, for example, \"Procedure list and coverage\" or \"Maximum waiting times\", together with every other case.")}</p>
        <p>${T("Por isso o Planômetro não mostra um número para saúde mental: seria um palpite, e o site só publica dado oficial. Se a ANS passar a publicar esse detalhe, ele entra aqui.", "That's why Planômetro shows no number for mental health: it would be a guess, and the site only publishes official data. If ANS starts publishing that detail, it will be added here.")}</p>`,
    },
    {
      id: "por-100-mil",
      q: T("O que quer dizer \"reclamações por 100 mil beneficiários\"?", "What does \"complaints per 100,000 members\" mean?"),
      a: `<p>${T(`É uma forma de comparar operadoras de tamanhos diferentes. A média do setor é ${um(setor.igr12)} por 100 mil, o mesmo que 1 reclamação por mês a cada ${umACada(setor.igr12)} clientes. Quanto menor a taxa (ou maior esse número de clientes), melhor.`, `It's a way to compare insurers of different sizes. The industry average is ${um(setor.igr12)} per 100,000, the same as 1 complaint per month for every ${umACada(setor.igr12)} members. The lower the rate (or the bigger that number of members), the better.`)}</p>`,
    },
    {
      id: "preco",
      q: T("O preço da busca é o que eu vou pagar?", "Is the price in the search what I will pay?"),
      a: `<p>${T("Não necessariamente. É o valor que a operadora registrou na ANS para cada faixa de idade. O preço de hoje pode ser diferente por reajuste, promoção ou negociação. Use para comparar e confirme sempre com a operadora ou um corretor.", "Not necessarily. It's the value the insurer registered with ANS for each age band. Today's price may differ because of increases, promotions or negotiation. Use it to compare and always confirm with the insurer or a broker.")}</p>`,
    },
    {
      id: "minha-operadora",
      q: T("Por que minha operadora não aparece?", "Why doesn't my insurer show up?"),
      a: `<p>${T("O site mostra as operadoras de planos médicos que têm beneficiários no último índice de reclamações da ANS. Planos só odontológicos ainda ficam de fora. Se a sua devia estar aqui, ", "The site shows medical insurers with members in the latest ANS complaints index. Dental-only plans are not included yet. If yours should be here, ")}<a href="/reportar">${T("avise pelo formulário", "let us know through the form")}</a>.</p>`,
    },
  ];
  main.innerHTML = `<article class="texto">
    <section class="hero"><h1>${T("Perguntas frequentes", "Frequently asked questions")}</h1><p>${T("Respostas curtas, com os mesmos dados oficiais do resto do site.", "Short answers, with the same official data as the rest of the site.")}</p></section>
    ${itens.map(i => `<section class="pergunta" id="${i.id}"><h2>${i.q}</h2>${i.a}</section>`).join("")}
    <p class="nota">${T("Tem outra dúvida? ", "Have another question? ")}<a href="/reportar">${T("Mande pelo formulário", "Send it through the form")}</a>.</p>
  </article>`;
  if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
}

// ---------------------------------------------------------------- busca por preço
const CONTRAT = {
  I: { pt: "Individual ou familiar", en: "Individual or family", quem: ["Qualquer pessoa pode contratar.", "Anyone can buy it."] },
  A: { pt: "Coletivo por adesão", en: "Group (membership)", quem: ["Exige ser de uma entidade de classe, sindicato ou associação.", "Requires belonging to a professional body, union or association."] },
  E: { pt: "Coletivo empresarial", en: "Group (company)", quem: ["Exige CNPJ, inclusive MEI.", "Requires a company registration (CNPJ), including MEI."] },
};
const faixaDaIdade = i => i <= 18 ? 0 : i >= 59 ? 9 : Math.floor((i - 19) / 5) + 1;
const reais = c => new Intl.NumberFormat(LOCALE, { style: "currency", currency: "BRL" }).format(c / 100);
const acomodacaoTxt = a => ({ Individual: T("quarto individual", "private room"), Coletiva: T("enfermaria", "shared ward") }[a] || T("sem internação", "no hospital stay"));
const fatorTxt = f => f === "Ausente" ? T("sem coparticipação", "no co-payment") : ({ "Coparticipação": T("com coparticipação", "with co-payment"), "Franquia": T("com franquia", "with deductible"), "Franquia + Coparticipação": T("com franquia e coparticipação", "with deductible and co-payment") }[f] || f);
const abrangenciaTxt = a => ({ Nacional: T("cobertura nacional", "nationwide coverage"), Estadual: T("cobertura estadual", "statewide coverage"), "Grupo de estados": T("cobertura em grupo de estados", "coverage in a group of states"), Municipal: T("cobertura municipal", "city-only coverage"), "Grupo de municípios": T("cobertura em grupo de municípios", "coverage in a group of cities") }[a] || a);

async function precos() {
  const q = new URLSearchParams(location.search);
  const [municipios, ops, setor] = await Promise.all([dados("precos/municipios.json"), dados("operadoras.json"), dados("setor.json")]);
  const porCod = new Map(municipios.map(m => [m[0], m]));
  const opsPorR = new Map(ops.map(o => [o.r, o]));
  let cidade = porCod.get(+q.get("cidade")) || null;
  const tipos = new Set((q.get("tipos") || "IAE").split("").filter(t => CONTRAT[t]));

  main.innerHTML = `
    <section class="hero">
      <h1>${T("Quanto custa um plano de saúde?", "How much does a health plan cost?")}</h1>
      <p>${T("Diga sua cidade, sua idade e quanto pode pagar. O site mostra os planos à venda até esse valor, com o preço que cada operadora registrou na ANS.", "Tell us your city, your age and how much you can pay. The site lists plans on sale up to that amount, with the price each insurer registered with ANS.")}</p>
    </section>
    <form id="form-preco" class="formulario form-preco" novalidate>
      <div class="busca">
        <label for="p-cidade">${T("Cidade", "City")}</label>
        <input id="p-cidade" type="search" autocomplete="off" placeholder="${T("Ex.: São Paulo, Recife, Campinas", "E.g. São Paulo, Recife, Campinas")}" value="${cidade ? esc(`${cidade[1]} / ${cidade[2]}`) : ""}">
        <ul class="sugestoes" id="p-sug"></ul>
      </div>
      <div class="busca" id="p-rede-campo" hidden>
        <label for="p-rede">${T("Hospital ou bairro que precisa estar na rede (opcional)", "Hospital or neighborhood that must be in the network (optional)")}</label>
        <input id="p-rede" type="search" autocomplete="off" placeholder="${T("Ex.: São Luiz, Einstein, Santo Amaro", "E.g. São Luiz, Einstein, Santo Amaro")}">
        <ul class="sugestoes" id="p-rede-sug"></ul>
      </div>
      <div class="linha-campos">
        <label>${T("Sua idade", "Your age")}<input id="p-idade" type="number" inputmode="numeric" min="0" max="120" value="${esc(q.get("idade") || "")}"></label>
        <label>${T("Até quanto por mês (R$)", "Up to how much per month (R$)")}<input id="p-max" type="number" inputmode="decimal" min="0" step="10" value="${esc(q.get("max") || "")}"></label>
      </div>
      <fieldset class="tipos"><legend>${T("Tipo de contratação", "Type of contract")}</legend>
        ${Object.entries(CONTRAT).map(([k, c]) => `<label class="opcao"><input type="checkbox" name="tipo" value="${k}" ${tipos.has(k) ? "checked" : ""}><span><strong>${T(c.pt, c.en)}</strong><small>${T(...c.quem)}</small></span></label>`).join("")}
      </fieldset>
      <div class="filtros">
        <label>${T("Cobertura", "Coverage")}<select id="p-cob">
          <option value="int">${T("Com internação", "With hospital stay")}</option>
          <option value="amb">${T("Só consultas e exames", "Only appointments and tests")}</option>
          <option value="">${T("Todas", "All")}</option></select></label>
        <label>${T("Quarto", "Room")}<select id="p-quarto">
          <option value="">${T("Tanto faz", "Any")}</option>
          <option value="Coletiva">${T("Enfermaria", "Shared ward")}</option>
          <option value="Individual">${T("Quarto individual", "Private room")}</option></select></label>
        <label>${T("Coparticipação", "Co-payment")}<select id="p-copart">
          <option value="">${T("Tanto faz", "Any")}</option>
          <option value="sem">${T("Sem coparticipação", "No co-payment")}</option>
          <option value="com">${T("Com coparticipação ou franquia", "With co-payment or deductible")}</option></select></label>
      </div>
      <p id="p-erro" class="erro" role="alert" hidden></p>
      <button class="botao" type="submit">${T("Buscar planos", "Find plans")}</button>
    </form>
    <p class="alerta-info">${T("O preço é o valor comercial da mensalidade que a operadora registrou na nota técnica do plano entregue à ANS. Não é uma cotação: o valor de hoje pode ser diferente por reajuste, promoção ou negociação. Confirme sempre com a operadora ou um corretor.", "The price is the monthly commercial value the insurer registered in the plan's technical note filed with ANS. It is not a quote: today's price may differ because of increases, promotions or negotiation. Always confirm with the insurer or a broker.")}</p>
    <div id="p-res" aria-live="polite"></div>`;

  ["cob", "quarto", "copart"].forEach(k => { const v = q.get(k); if (v != null && $(`#p-${k}`).querySelector(`option[value="${CSS.escape(v)}"]`)) $(`#p-${k}`).value = v; });

  // rede hospitalar da cidade (só existe arquivo para cidades com hospital na rede de algum plano)
  let rede = null, escolhaRede = q.get("hosp") ? { tipo: "h", valor: +q.get("hosp") } : q.get("bairro") ? { tipo: "b", valor: q.get("bairro") } : null;
  const nomeEscolha = () => !escolhaRede || !rede ? "" : escolhaRede.tipo === "h" ? (rede.hospitais.find(h => h[0] === escolhaRede.valor) || [, ""])[1] : escolhaRede.valor;
  const prepararRede = async () => {
    rede = null; $("#p-rede-campo").hidden = true;
    if (!cidade) return;
    try { rede = await dados(`precos/rede/${cidade[0]}.json`); } catch { rede = null; }
    if (!rede) { escolhaRede = null; return; }
    rede.bairros = [...new Set(rede.hospitais.map(h => h[2]).filter(Boolean))].sort();
    $("#p-rede-campo").hidden = false;
    $("#p-rede").value = nomeEscolha();
  };
  const inpR = $("#p-rede"), sugR = $("#p-rede-sug");
  inpR.addEventListener("input", () => {
    escolhaRede = null;
    const t = semAcento(inpR.value.trim());
    if (!rede || t.length < 2) { sugR.innerHTML = ""; return; }
    const hs = rede.hospitais.filter(h => semAcento(h[1]).includes(t)).slice(0, 6);
    const bs = rede.bairros.filter(b => semAcento(b).includes(t)).slice(0, 4);
    sugR.innerHTML = hs.map(h => `<li><a href="#" data-h="${h[0]}"><span>${esc(h[1])}</span><small>${esc(h[2] || "")}</small></a></li>`).join("")
      + bs.map(b => `<li><a href="#" data-b="${esc(b)}"><span>${T("Bairro", "Neighborhood")}: ${esc(b)}</span><small>${rede.hospitais.filter(h => h[2] === b).length} ${T("hospitais", "hospitals")}</small></a></li>`).join("")
      || `<li class="sem">${T("Nenhum hospital ou bairro com esse nome na rede dos planos.", "No hospital or neighborhood with that name in the plans' networks.")}</li>`;
  });
  sugR.addEventListener("click", e => {
    const a = e.target.closest("a[data-h], a[data-b]"); if (!a) return;
    e.preventDefault();
    escolhaRede = a.dataset.h ? { tipo: "h", valor: +a.dataset.h } : { tipo: "b", valor: a.dataset.b };
    inpR.value = nomeEscolha(); sugR.innerHTML = "";
  });

  // autocomplete de cidade
  const inp = $("#p-cidade"), sug = $("#p-sug");
  inp.addEventListener("input", () => {
    cidade = null;
    const t = semAcento(inp.value.trim());
    if (t.length < 2) { sug.innerHTML = ""; return; }
    const porTamanho = (a, b) => (b[3] || 0) - (a[3] || 0);
    const achou = municipios.filter(m => semAcento(m[1]).startsWith(t)).sort(porTamanho).concat(municipios.filter(m => !semAcento(m[1]).startsWith(t) && semAcento(m[1]).includes(t)).sort(porTamanho)).slice(0, 8);
    sug.innerHTML = achou.length ? achou.map(m => `<li><a href="#" data-cod="${m[0]}"><span>${esc(m[1])}</span><small>${m[2]}</small></a></li>`).join("") : `<li class="sem">${T("Nenhuma cidade com esse nome.", "No city with that name.")}</li>`;
  });
  sug.addEventListener("click", e => {
    const a = e.target.closest("a[data-cod]"); if (!a) return;
    e.preventDefault(); cidade = porCod.get(+a.dataset.cod); inp.value = `${cidade[1]} / ${cidade[2]}`; sug.innerHTML = ""; escolhaRede = null; prepararRede(); $("#p-idade").focus();
  });

  const erro = $("#p-erro");
  const buscar = async (empurrar) => {
    erro.hidden = true;
    const idade = parseInt($("#p-idade").value, 10), max = parseFloat($("#p-max").value);
    const escolhidos = [...document.querySelectorAll('input[name="tipo"]:checked')].map(x => x.value);
    const falta = !cidade ? T("Escolha a cidade na lista.", "Choose the city from the list.") : !(idade >= 0 && idade <= 120) ? T("Informe sua idade.", "Enter your age.") : !(max > 0) ? T("Informe até quanto pode pagar por mês.", "Enter how much you can pay per month.") : !escolhidos.length ? T("Marque pelo menos um tipo de contratação.", "Tick at least one type of contract.") : "";
    if (falta) { erro.textContent = falta; erro.hidden = false; return; }
    const filtros = { cob: $("#p-cob").value, quarto: $("#p-quarto").value, copart: $("#p-copart").value };
    if (rede && inpR.value.trim() && !escolhaRede) { erro.textContent = T("Escolha o hospital ou o bairro na lista, ou apague o campo.", "Pick the hospital or neighborhood from the list, or clear the field."); erro.hidden = false; return; }
    const params = new URLSearchParams({ cidade: cidade[0], idade, max, tipos: escolhidos.join(""), ...filtros });
    if (rede && escolhaRede) params.set(escolhaRede.tipo === "h" ? "hosp" : "bairro", escolhaRede.valor);
    [...params.keys()].forEach(k => { if (params.get(k) === "") params.delete(k); });
    if (empurrar) history.replaceState(null, "", `/precos?${params}`);
    const res = $("#p-res");
    res.innerHTML = `<p class="carregando">${T("Carregando planos…", "Loading plans…")}</p>`;
    let base;
    try { base = await dados(`precos/uf/${cidade[2]}.json`); } catch { res.innerHTML = `<p class="vazio">${T("Não deu para carregar os planos agora. Tente de novo em alguns segundos.", "Couldn't load the plans right now. Try again in a few seconds.")}</p>`; return; }
    const fx = faixaDaIdade(idade), teto = Math.round(max * 100);
    const atende = i => { const h = rede.hospitais[Math.abs(i) - 1]; return escolhaRede.tipo === "h" ? h[0] === escolhaRede.valor : h[2] === escolhaRede.valor; };
    const listaRede = p => {
      if (!rede) return "";
      const lst = (rede.planos[p[0]] || []).slice();
      if (!lst.length) return `<p class="nota">${T(`A ANS não lista hospitais da rede deste plano em ${esc(cidade[1])}.`, `ANS lists no hospitals in this plan's network in ${esc(cidade[1])}.`)}</p>`;
      if (escolhaRede) lst.sort((a, b) => atende(b) - atende(a));
      return `<details class="rede"><summary>${T(`Hospitais da rede em ${esc(cidade[1])}`, `Network hospitals in ${esc(cidade[1])}`)} (${lst.length})</summary><ul>${lst.map(i => {
        const h = rede.hospitais[Math.abs(i) - 1];
        return `<li${escolhaRede && atende(i) ? ' class="destaque"' : ""}>${esc(h[1])}<small>${esc(h[2] || "")}${i < 0 ? ` · ${T("atende só parte dos serviços", "covers only some services")}` : ""}${h[3] ? ` · ${T("pronto-socorro", "emergency room")}` : ""}</small></li>`;
      }).join("")}</ul></details>`;
    };
    const areas = base.areas.map(a => new Set(a));
    const vende = p => p[12] === -1 || areas[p[12]].has(cidade[0]);
    const lista = base.planos.filter(p => vende(p) && escolhidos.includes(p[4]) && p[11][fx] <= teto
      && (filtros.cob !== "int" || /Hospitalar|Referência/.test(p[5])) && (filtros.cob !== "amb" || p[6] === "Ambulatorial")
      && (!filtros.quarto || p[7] === filtros.quarto)
      && (!filtros.copart || (filtros.copart === "sem" ? p[8] === "Ausente" : p[8] !== "Ausente"))
      && (!rede || !escolhaRede || (rede.planos[p[0]] || []).some(atende)))
      .sort((a, b) => a[11][fx] - b[11][fx] || a[1].localeCompare(b[1]));
    const doisAnos = new Date(); doisAnos.setFullYear(doisAnos.getFullYear() - 2);
    let limite = 30;
    const desenhar = () => {
      res.innerHTML = `<h2>${lista.length ? T(`${nf.format(lista.length)} ${lista.length === 1 ? "plano" : "planos"} até ${reais(teto)} por mês`, `${nf.format(lista.length)} ${lista.length === 1 ? "plan" : "plans"} up to ${reais(teto)} a month`) : T("Nenhum plano encontrado", "No plans found")}</h2>
        <p class="sub">${T(`Para ${idade} anos (faixa ${base.faixas[fx]}), vendidos em ${esc(cidade[1])} / ${cidade[2]}`, `For age ${idade} (band ${base.faixas[fx]}), sold in ${esc(cidade[1])} / ${cidade[2]}`)}${rede && escolhaRede ? T(`, com ${escolhaRede.tipo === "h" ? esc(nomeEscolha()) : `hospital no bairro ${esc(escolhaRede.valor)}`} na rede`, `, with ${escolhaRede.tipo === "h" ? esc(nomeEscolha()) : `a hospital in ${esc(escolhaRede.valor)}`} in the network`) : ""}. ${T("Do mais barato para o mais caro.", "Cheapest first.")}</p>
        ${rede ? `<p class="nota">${T("Rede hospitalar informada pela operadora à ANS. Só hospitais: clínicas, laboratórios e consultórios não entram. Quando o hospital \"atende só parte dos serviços\", confirme com a operadora se cobre o que você precisa.", "Hospital network reported by the insurer to ANS. Hospitals only: clinics, labs and doctors' offices are not included. When a hospital \"covers only some services\", check with the insurer that it covers what you need.")}</p>` : ""}
        ${lista.length ? "" : `<p class="vazio">${T("Tente aumentar o valor, marcar outros tipos de contratação ou mudar os filtros.", "Try a higher amount, more contract types or different filters.")}</p>`}
        <ol class="planos">${lista.slice(0, limite).map(p => {
          const op = opsPorR.get(p[3]), c = CONTRAT[p[4]], s = op ? situacao(op.igr12, setor.igr12) : null;
          const velho = new Date(p[10]) < doisAnos;
          return `<li class="plano">
            <div class="plano-topo"><strong class="preco">${reais(p[11][fx])}<small>/${T("mês", "month")}</small></strong><span class="etiqueta tipo-${p[4]}">${T(c.pt, c.en)}</span></div>
            <h3>${esc(p[1])}</h3>
            <p class="plano-op">${op ? `<a href="/operadora/${p[3]}" target="_blank" rel="noopener">${esc(base.operadoras[p[3]])}<span class="sr">${T(" (abre em nova aba)", " (opens in a new tab)")}</span></a> <span class="selo ${s.cls}">${s.txt}</span>` : esc(base.operadoras[p[3]])}</p>
            <p class="plano-info">${[esc(p[5]), acomodacaoTxt(p[7]), fatorTxt(p[8]), abrangenciaTxt(p[9])].join(", ")}.</p>
            ${listaRede(p)}
            <p class="nota">${T(...c.quem)} ${T(`Preço registrado na ANS em ${new Date(p[10] + "T12:00").toLocaleDateString(LOCALE)}.`, `Price registered with ANS on ${dataLonga(p[10] + "T12:00")}.`)} ${T("Código do plano na ANS", "ANS plan code")}: ${esc(p[2])}.${velho ? ` <span class="aviso">${T("Registro com mais de 2 anos: o preço pode ter mudado.", "Registered over 2 years ago: the price may have changed.")}</span>` : ""}</p>
          </li>`;
        }).join("")}</ol>
        ${lista.length > limite ? `<button class="mais" id="p-mais">${T("Mostrar mais", "Show more")}</button>` : ""}`;
      $("#p-mais")?.addEventListener("click", () => { limite += 50; desenhar(); });
    };
    desenhar();
  };
  $("#form-preco").addEventListener("submit", e => { e.preventDefault(); sug.innerHTML = ""; sugR.innerHTML = ""; buscar(true); });
  await prepararRede();
  if (cidade && q.get("idade") && q.get("max")) buscar(false);
}

// ---------------------------------------------------------------- compartilhar
async function compartilhar(texto) {
  const u = new URL(location.href);
  if (lang === "en") u.searchParams.set("lang", "en");  // quem recebe abre em inglês
  const url = u.toString();
  try {
    if (navigator.share) { await navigator.share({ title: "Planômetro", text: texto, url }); return; }
    await navigator.clipboard.writeText(`${texto} ${url}`);
    alertaBreve(T("Link copiado. É só colar no WhatsApp.", "Link copied. Just paste it anywhere."));
  } catch { /* usuário cancelou */ }
}
function alertaBreve(msg) {
  const el = document.createElement("p");
  el.textContent = msg; el.setAttribute("role", "status"); el.className = "toast";
  document.body.append(el); setTimeout(() => el.remove(), 2600);
}

// ---------------------------------------------------------------- rotas
function navegar(caminho) {
  if (caminho !== location.pathname + location.search) history.pushState(null, "", caminho);
  rota();
}
document.addEventListener("click", e => {
  const a = e.target.closest("a[href^='/']");
  if (!a || a.target || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
  const url = new URL(a.href);
  if (url.pathname.startsWith("/data/") || url.pathname.startsWith("/og/") || url.pathname.startsWith("/api/")) return;
  if (a.closest("#p-sug, #p-rede-sug")) return;
  e.preventDefault();
  navegar(url.pathname + url.search);
});
async function rota() {
  if (location.hash.startsWith("#/")) {  // links antigos com #
    history.replaceState(null, "", location.hash.slice(1).replace(/^\/comparar\/\//, "/comparar/-/"));
  }
  const [p, x, y] = location.pathname.replace(/^\/+|\/+$/g, "").split("/").map(v => v && v !== "-" ? v : undefined);
  document.title = T("Planômetro: como está o seu plano de saúde", "Planômetro: how is your health plan doing?");
  document.querySelectorAll(".topo nav a").forEach(a => a.toggleAttribute("aria-current", new URL(a.href).pathname === `/${p || ""}`));
  try {
    if (p === "operadora" && x) await operadora(x);
    else if (p === "comparar") await comparar(x, y);
    else if (p === "metodologia" || p === "como-funciona") await metodologia();
    else if (p === "sobre") await sobre();
    else if (p === "como-reclamar") await comoReclamar();
    else if (p === "precos") await precos();
    else if (p === "perguntas") await perguntas();
    else if (p === "reportar") await reportar();
    else await inicio();
  } catch (e) {
    console.error(e);
    main.innerHTML = `<p class="vazio">${T("Não deu para carregar os dados agora. Recarregue a página em alguns segundos.", "Couldn't load the data right now. Reload the page in a few seconds.")}</p>`;
  }
  if (p && !location.hash) { window.scrollTo(0, 0); main.focus({ preventScroll: true }); }
}
function rodape() {
  dados("meta.json").then(m => { $("#atualizacao").textContent = T(`Dados da ANS até ${mes(m.igr.ultima_competencia)}. Site gerado em ${dataLonga(m.gerado_em)}.`, `ANS data through ${mes(m.igr.ultima_competencia)}. Site built on ${dataLonga(m.gerado_em)}.`); }).catch(() => {});
}
$("#idioma")?.addEventListener("click", trocarIdioma);
window.addEventListener("popstate", rota);
rota();
rodape();
