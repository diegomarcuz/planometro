// Planômetro: site estático. Lê os JSON gerados por etl/build_data.py.
const $ = (s, el = document) => el.querySelector(s);
const main = $("#conteudo");
const cache = {};
function dados(caminho) {
  if (!cache[caminho]) cache[caminho] = fetch(`/data/${caminho}`).then(r => { if (!r.ok) throw new Error(caminho); return r.json(); });
  return cache[caminho];
}

// ---------------------------------------------------------------- formatação
const nf = new Intl.NumberFormat("pt-BR");
const nf1 = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const nf2 = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const MESES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const mes = c => c ? `${MESES[+c.slice(5, 7) - 1]}/${c.slice(0, 4)}` : "—";
const int = v => v == null ? "—" : nf.format(Math.round(v));
const um = v => v == null ? "—" : nf1.format(v);
const dois = v => v == null ? "—" : nf2.format(v);
const pct = v => v == null ? "—" : `${nf1.format(v)}%`;
const milhoes = v => v >= 1e6 ? `${nf1.format(v / 1e6)} mi` : v >= 1e3 ? `${nf.format(Math.round(v / 1e3))} mil` : int(v);
const esc = s => String(s ?? "").replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
const semAcento = s => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const cnpj = c => /^\d{14}$/.test(c || "") ? c.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5") : (c || "—");
const PORTE = { Grande: "grande", "Médio": "médio", Pequeno: "pequeno" };

function situacao(igr12, mediaSetor) {
  if (igr12 == null || !mediaSetor) return { cls: "nd", txt: "Sem dado suficiente", pos: null };
  const razao = igr12 / mediaSetor;
  const pos = Math.max(2, Math.min(98, razao * 50));
  if (razao < 0.8) return { cls: "bom", txt: "Menos reclamações que a média", pos, razao };
  if (razao <= 1.2) return { cls: "medio", txt: "Perto da média do setor", pos, razao };
  return { cls: "ruim", txt: "Mais reclamações que a média", pos, razao };
}
const termometro = (pos, extra = "") => `
  <div class="termo" role="img" aria-label="Posição em relação à média do setor" ${extra}>
    <span class="media" title="Média do setor"></span>
    ${pos == null ? "" : `<span class="ponto" style="left:${pos}%"></span>`}
  </div>`;
const avisoMeses = o => o.meses12 != null && o.meses12 < 12 ? `<span class="aviso">só ${o.meses12} ${o.meses12 === 1 ? "mês" : "meses"} de dados</span>` : "";

// ---------------------------------------------------------------- gráficos (SVG simples)
function linhas(series, { altura = 220, formato = um } = {}) {
  const todos = series.flatMap(s => s.pontos.filter(p => p.y != null));
  if (!todos.length) return `<p class="vazio">Sem dados para o gráfico.</p>`;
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
  return `<svg class="grafico" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(series.map(s => s.nome).join(" e "))}">${ticks}${rotX}${paths}${rotulo}</svg>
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
      ? res.map(o => `<li><a href="/operadora/${o.r}" data-r="${o.r}"><span>${esc(o.nome)}<small class="local">${[o.cidade, o.uf].filter(Boolean).map(esc).join(" / ") || "sede não informada"}, registro ${o.r}</small></span><small>${milhoes(o.ben)} beneficiários</small></a></li>`).join("")
      : `<li class="sem">Nenhuma operadora com esse nome. Tente parte do nome ou o número de registro na ANS.</li>`;
  };
  input.addEventListener("input", render);
  if (aoEscolher) lista.addEventListener("click", e => { const a = e.target.closest("a[data-r]"); if (a) { e.preventDefault(); e.stopPropagation(); aoEscolher(a.dataset.r); } });
}

// ---------------------------------------------------------------- páginas
async function inicio() {
  const [ops, setor, meta] = await Promise.all([dados("operadoras.json"), dados("setor.json"), dados("meta.json")]);
  const ultimo = setor.serie.at(-1);
  main.innerHTML = `
    <section class="hero">
      <h1>Como está o seu plano de saúde?</h1>
      <p>Reclamações, nota da ANS e reajuste das ${nf.format(ops.length)} operadoras de planos médicos do Brasil. Tudo com dado público e oficial.</p>
      <div class="busca">
        <label for="q" class="sub">Digite o nome do seu plano</label>
        <input id="q" type="search" placeholder="Ex.: Bradesco, Amil, Unimed, Hapvida" autocomplete="off">
        <ul class="sugestoes" id="sug"></ul>
      </div>
    </section>

    <div class="fatos">
      <div><strong>${milhoes(meta.total_beneficiarios)}</strong><span>beneficiários de planos médicos (${mes(meta.igr.competencia_beneficiarios)})</span></div>
      <div><strong>${int(ultimo.rec)}</strong><span>reclamações na ANS em ${mes(ultimo.c)}</span></div>
      <div><strong>${um(setor.igr12)}</strong><span>reclamações por mês a cada 100 mil beneficiários, média do setor de ${mes(meta.igr.janela12[0])} a ${mes(meta.igr.janela12[1])}</span></div>
    </div>

    <h2>Reclamações no setor, mês a mês</h2>
    <p class="sub">Reclamações registradas na ANS para cada 100 mil beneficiários (IGR), somando todas as operadoras.</p>
    ${linhas([{ nome: "Setor inteiro", cor: "var(--tinta)", pontos: setor.serie.map(p => ({ x: p.c, y: p.igr })) }])}

    ${setor.assuntos ? `<h2>O que mais gera reclamação</h2>
    <p class="sub">Assuntos das ${int(setor.assuntos_total)} reclamações registradas na ANS de ${mes(meta.nip.janela12[0])} a ${mes(meta.nip.janela12[1])}, contra as operadoras desta lista. A porcentagem é sobre esse total.</p>
    ${barras(setor.assuntos.slice(0, 8), a => a.a, a => a.n, setor.assuntos_total)}` : ""}

    <h2>Ranking das operadoras</h2>
    <p class="sub">Ordenado pela taxa de reclamações dos últimos 12 meses. Quanto menor, menos reclamações por beneficiário.</p>
    <div class="filtros">
      <label>Tamanho<select id="f-porte"><option value="Grande">Grandes</option><option value="Médio">Médias</option><option value="Pequeno">Pequenas</option><option value="">Todas</option></select></label>
      <label>Tipo<select id="f-mod"><option value="">Todos</option>${[...new Set(ops.map(o => o.mod).filter(Boolean))].sort().map(m => `<option>${esc(m)}</option>`).join("")}</select></label>
      <label>Estado da sede<select id="f-uf"><option value="">Todos</option>${[...new Set(ops.map(o => o.uf).filter(Boolean))].sort().map(u => `<option>${u}</option>`).join("")}</select></label>
      <label>Ordem<select id="f-ordem"><option value="menos">Menos reclamações primeiro</option><option value="mais">Mais reclamações primeiro</option><option value="ben">Mais beneficiários</option><option value="idss">Maior nota ANS (IDSS ${meta.idss.ano_atual})</option><option value="reaj">Menor reajuste (${meta.reajuste.ciclo_atual})</option></select></label>
    </div>
    <ol class="ranking" id="ranking"></ol>
    <button class="mais" id="mais" hidden>Mostrar mais</button>
    <p class="nota">Operadoras pequenas variam muito de um mês para o outro: poucas reclamações já mudam bastante a taxa. Por isso o ranking começa pelas grandes. Quem tem menos de 12 meses de dados aparece com aviso. Quem não tem o dado da coluna escolhida vai para o fim da lista.</p>`;

  ligarBusca($("#q"), $("#sug"), ops);
  let limite = 30;
  const desenhar = () => {
    const porte = $("#f-porte").value, mod = $("#f-mod").value, uf = $("#f-uf").value, ordem = $("#f-ordem").value;
    const l = ops.filter(o => (!porte || o.porte === porte) && (!mod || o.mod === mod) && (!uf || o.uf === uf));
    const semNulo = (k, dir) => (a, b) => (a[k] == null) - (b[k] == null) || dir * ((a[k] ?? 0) - (b[k] ?? 0));
    const ord = { menos: semNulo("igr12", 1), mais: semNulo("igr12", -1), ben: semNulo("ben", -1), idss: semNulo("idss", -1), reaj: semNulo("reajuste", 1) }[ordem];
    l.sort(ord);
    const col = ordem === "idss" ? o => [dois(o.idss), `IDSS ${meta.idss.ano_atual}`] : ordem === "reaj" ? o => [pct(o.reajuste), `reajuste ${meta.reajuste.ciclo_atual}`] : o => [um(o.igr12), "por 100 mil"];
    $("#ranking").innerHTML = l.slice(0, limite).map((o, i) => {
      const s = situacao(o.igr12, setor.igr12);
      const [v, rot] = col(o);
      return `<li><a class="linha" href="/operadora/${o.r}">
        <span class="pos">${i + 1}</span>
        <span><span class="nome">${esc(o.nome)}</span><span class="info">${milhoes(o.ben)} beneficiários${o.mod ? `, ${esc(o.mod.toLowerCase())}` : ""}${o.uf ? `, ${o.uf}` : ""}</span>${avisoMeses(o)}${o.ativa ? "" : `<span class="aviso">fora da lista de operadoras ativas da ANS</span>`}</span>
        <span class="termo-col">${termometro(s.pos)}</span>
        <span class="igr">${v}<small>${rot}</small></span>
      </a></li>`;
    }).join("") || `<li class="vazio">Nenhuma operadora com esses filtros. Tente "Todas" em tamanho.</li>`;
    $("#mais").hidden = l.length <= limite;
  };
  ["#f-porte", "#f-mod", "#f-uf", "#f-ordem"].forEach(id => $(id).addEventListener("change", () => { limite = 30; desenhar(); }));
  $("#mais").addEventListener("click", () => { limite += 50; desenhar(); });
  desenhar();
}

async function operadora(r) {
  const [setor, meta] = await Promise.all([dados("setor.json"), dados("meta.json")]);
  let o;
  try { o = await dados(`op/${r}.json`); } catch { main.innerHTML = `<p class="vazio">Não achamos a operadora com registro ${esc(r)}. <a href="/">Voltar para a busca</a>.</p>`; return; }
  const s = situacao(o.igr12, setor.igr12);
  document.title = `${o.nome}: reclamações e nota na ANS | Planômetro`;
  const mediaPorte = o.porte ? setor.porte_igr12?.[o.porte] : null;
  const tendencia = o.igr12_ant != null
    ? (o.igr12 < o.igr12_ant ? `Nos 12 meses anteriores, a taxa era ${um(o.igr12_ant)}: caiu.` : o.igr12 > o.igr12_ant ? `Nos 12 meses anteriores, a taxa era ${um(o.igr12_ant)}: subiu.` : "A taxa ficou igual à dos 12 meses anteriores.")
    : "";
  const setorMap = Object.fromEntries(setor.serie.map(p => [p.c, p.igr]));
  const nip = o.nip;
  const reajAtual = (o.reajuste_serie || []).filter(x => x.ciclo === meta.reajuste.ciclo_atual);
  const idssTxt = o.idss != null
    ? `<strong>${dois(o.idss)}</strong><span>nota ANS (IDSS ${meta.idss.ano_atual}, ano-base ${meta.idss.ano_base}), de 0 a 1. Maior é melhor.</span>`
    : `<strong>—</strong><span>sem IDSS ${meta.idss.ano_atual}${o.idss_ultimo ? `. Último publicado: ${dois(o.idss_ultimo.idss)} (IDSS ${o.idss_ultimo.ano})` : ""}</span>`;
  main.innerHTML = `
    <article class="ficha">
      <p class="sub"><a href="/">Operadoras</a></p>
      <h1>${esc(o.nome)}</h1>
      <p class="razao">${esc(o.razao)}, registro ANS ${o.r}${o.mod ? `, ${esc(o.mod.toLowerCase())}` : ""}${o.porte ? `, porte ${PORTE[o.porte] || esc(o.porte.toLowerCase())}` : ""}</p>
      ${o.ativa ? "" : `<p class="alerta">Esta operadora não aparece na lista de operadoras ativas da ANS publicada hoje, mas ainda tem beneficiários no último IGR.</p>`}

      <section class="veredito">
        <span class="selo ${s.cls}">${s.txt}</span> ${avisoMeses(o)}
        <div class="grande" style="margin-top:14px">${um(o.igr12)}</div>
        <p class="frase">reclamações por mês para cada 100 mil beneficiários, de ${mes(meta.igr.janela12[0])} a ${mes(meta.igr.janela12[1])}${o.meses12 != null && o.meses12 < 12 ? ` (conta feita com os ${o.meses12} meses que a operadora tem nesse período)` : ""}. Média do setor: ${um(setor.igr12)}.${mediaPorte != null ? ` Média das operadoras de porte ${PORTE[o.porte]}: ${um(mediaPorte)}.` : ""} ${tendencia}</p>
        ${termometro(null, 'id="termo-op"')}
        <div class="termo-legenda"><span>menos reclamações</span><span>média do setor</span><span>mais reclamações</span></div>
        <div class="indicadores">
          <div><strong>${milhoes(o.ben)}</strong><span>beneficiários (${mes(o.igr_serie.at(-1)?.cb)})</span></div>
          <div><strong>${int(o.rec12)}</strong><span>reclamações no IGR em 12 meses</span></div>
          <div><strong>${pct(o.resolvido_pct)}</strong><span>${o.resolvido_pct == null ? "poucas respostas para calcular quantos disseram que foi resolvido" : `disseram à ANS que o problema foi resolvido (${int(o.respostas)} responderam)`}</span></div>
          <div>${idssTxt}</div>
          <div><strong>${reajAtual.length ? pct(reajAtual[0].unico) : "—"}</strong><span>${reajAtual.length ? `reajuste ${meta.reajuste.ciclo_atual} dos planos coletivos com menos de 30 vidas` : `sem reajuste de agrupamento publicado para ${meta.reajuste.ciclo_atual}`}</span></div>
        </div>
        <div class="acoes">
          <a class="botao" href="/comparar/${o.r}">Comparar com outra</a>
          <button class="botao sec" id="compartilhar">Compartilhar</button>
          <a class="botao sec" href="/como-reclamar">Como reclamar na ANS</a>
        </div>
        <p class="nota" style="margin-top:14px"><a href="/reportar?registro=${o.r}&pagina=/operadora/${o.r}">Achou algum erro nesta página? Avise</a></p>
      </section>

      <h2>Reclamações mês a mês</h2>
      <p class="sub">Taxa de reclamações por 100 mil beneficiários (IGR) publicada pela ANS, comparada com o setor.</p>
      ${linhas([
        { nome: o.nome, cor: "var(--sinal)", pontos: o.igr_serie.slice(-36).map(p => ({ x: p.c, y: p.igr })) },
        { nome: "Média do setor", cor: "var(--tinta)", tracejado: true, espessura: 1.5, pontos: o.igr_serie.slice(-36).map(p => ({ x: p.c, y: setorMap[p.c] ?? null })) },
      ])}

      ${nip && nip.total ? `
      <h2>Do que as pessoas reclamam</h2>
      <p class="sub">${int(nip.total)} reclamações na base NIP da ANS entre ${mes(nip.janela[0])} e ${mes(nip.janela[1])}, por assunto. A NIP tem uma linha por reclamação e é uma base diferente do IGR, por isso o total pode não bater exatamente com o número acima.</p>
      ${barras(nip.assuntos.slice(0, 8), a => a.a, a => a.n, nip.total)}
      <h3>Estado de quem reclamou</h3>
      ${barras(nip.ufs.slice(0, 8), u => u.uf === "NI" ? "Não informado" : u.uf, u => u.n, nip.total)}
      ${nip.resolvido && (nip.resolvido.sim + nip.resolvido.nao) ? `<h3>O problema foi resolvido?</h3>
      <p class="sub">Resposta do próprio beneficiário à ANS depois da mediação. Muita gente não responde.</p>
      ${barras([{ r: "Sim, resolvido", n: nip.resolvido.sim }, { r: "Não resolvido", n: nip.resolvido.nao }], x => x.r, x => x.n, nip.resolvido.sim + nip.resolvido.nao)}` : ""}` : ""}

      ${o.reajuste_serie?.length ? `<h2>Reajuste dos planos coletivos com menos de 30 vidas</h2>
      <p class="sub">A ANS obriga a operadora a juntar todos os contratos coletivos com menos de 30 pessoas e aplicar um reajuste único a eles. Este é o percentual informado à ANS em cada ciclo.</p>
      ${(() => { const unicos = o.reajuste_serie.filter(x => x.unico != null); return unicos.length > 1 ? linhas([{ nome: "Reajuste único", cor: "var(--sinal)", pontos: unicos.map(x => ({ x: String(x.ciclo), y: x.unico })) }], { formato: v => `${nf1.format(v)}%` }) : ""; })()}
      <div class="tabela-rolar"><table class="tabela-simples">
        <thead><tr><th scope="col">Ciclo</th><th scope="col">Reajuste único</th><th scope="col">Ambulatorial</th><th scope="col">Hospitalar sem obstetrícia</th><th scope="col">Hospitalar com obstetrícia</th><th scope="col">Contratos</th><th scope="col">Beneficiários</th></tr></thead>
        <tbody>${o.reajuste_serie.slice().reverse().map(x => `<tr><th scope="row">${x.ciclo}</th><td>${pct(x.unico)}</td><td>${pct(x.ambulatorial)}</td><td>${pct(x.hosp_sem_obst)}</td><td>${pct(x.hosp_com_obst)}</td><td>${int(x.contratos)}</td><td>${int(x.beneficiarios)}</td></tr>`).join("")}</tbody>
      </table></div>` : ""}

      ${o.idss_serie.length ? `<h2>Nota da ANS ao longo dos anos</h2>
      <p class="sub">IDSS: índice de desempenho que a ANS publica todo ano, de 0 a 1. Quanto maior, melhor. O eixo mostra o ano do programa.</p>
      ${linhas([{ nome: "IDSS", cor: "var(--menta)", pontos: o.idss_serie.map(p => ({ x: String(p.ano), y: p.idss })) }], { formato: dois })}` : ""}

      ${o.cadastro ? `<h2>Dados de cadastro na ANS</h2>
      <dl class="cadastro">
        <dt>CNPJ</dt><dd>${esc(cnpj(o.cadastro.cnpj))}</dd>
        <dt>Sede</dt><dd>${esc(o.cadastro.cidade)}${o.cadastro.uf ? ` / ${o.cadastro.uf}` : ""}</dd>
        <dt>Na ANS desde</dt><dd>${o.cadastro.registro_ans_desde ? esc(o.cadastro.registro_ans_desde.split("-").reverse().join("/")) : "—"}</dd>
      </dl>` : ""}

      <h3>Ver em outros lugares</h3>
      <p><a href="https://www.consumidor.gov.br/" rel="noopener">Consumidor.gov.br</a>, <a href="https://www.reclameaqui.com.br/busca/?q=${encodeURIComponent(o.nome)}" rel="noopener">Reclame Aqui</a> e a <a href="https://www.gov.br/ans/pt-br/assuntos/informacoes-e-avaliacoes-de-operadoras" rel="noopener">página de avaliações da ANS</a>.</p>
      <p class="nota">Esses sites não fazem parte dos números desta página.</p>
    </article>`;
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const termo = $("#termo-op");
    if (termo && s.pos != null) { termo.insertAdjacentHTML("beforeend", `<span class="ponto" style="left:0%"></span>`); requestAnimationFrame(() => { $(".ponto", termo).style.left = `${s.pos}%`; }); }
  }));
  $("#compartilhar").addEventListener("click", () => compartilhar(`${o.nome}: ${um(o.igr12)} reclamações por mês a cada 100 mil beneficiários (média do setor: ${um(setor.igr12)}). Dados oficiais da ANS no Planômetro:`));
}

async function comparar(a, b) {
  const [ops, setor, meta] = await Promise.all([dados("operadoras.json"), dados("setor.json"), dados("meta.json")]);
  const [A, B] = await Promise.all([a ? dados(`op/${a}.json`).catch(() => null) : null, b ? dados(`op/${b}.json`).catch(() => null) : null]);
  const lado = (o, id) => `<div class="lado">
      <div class="busca"><label class="sub" for="${id}">${o ? "Trocar operadora" : "Escolha uma operadora"}</label><input id="${id}" type="search" placeholder="Nome do plano" autocomplete="off"><ul class="sugestoes" id="${id}-sug"></ul></div>
      ${o ? `<h3>${esc(o.nome)}</h3><span class="selo ${situacao(o.igr12, setor.igr12).cls}">${situacao(o.igr12, setor.igr12).txt}</span> ${avisoMeses(o)}` : `<p class="vazio">Nenhuma escolhida ainda.</p>`}
    </div>`;
  const linhasTab = [
    ["Reclamações por 100 mil (média de 12 meses)", o => o.igr12, um, -1],
    [`Reclamações por 100 mil (${mes(meta.igr.ultima_competencia)})`, o => o.igr, um, -1],
    ["Reclamações no IGR em 12 meses", o => o.rec12, int, 0],
    ["Beneficiários", o => o.ben, int, 0],
    ["Disseram que foi resolvido", o => o.resolvido_pct, pct, 1],
    [`Nota ANS (IDSS ${meta.idss.ano_atual})`, o => o.idss, dois, 1],
    [`Reajuste coletivos com menos de 30 vidas (${meta.reajuste.ciclo_atual})`, o => o.reajuste, pct, -1],
    ["Assunto mais reclamado", o => o.top_assunto, v => esc(v ?? "—"), 0],
  ];
  main.innerHTML = `
    <section class="hero"><h1>Compare dois planos</h1><p>Lado a lado, com os mesmos números oficiais da ANS.</p></section>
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
      <h2>Reclamações mês a mês</h2>
      ${(() => {
        const cs = [...new Set([...A.igr_serie, ...B.igr_serie].map(p => p.c))].sort().slice(-24);
        const m = o => Object.fromEntries(o.igr_serie.map(p => [p.c, p.igr]));
        const ma = m(A), mb = m(B);
        return linhas([
          { nome: A.nome, cor: "var(--sinal)", pontos: cs.map(c => ({ x: c, y: ma[c] ?? null })) },
          { nome: B.nome, cor: "var(--foco)", pontos: cs.map(c => ({ x: c, y: mb[c] ?? null })) },
        ]);
      })()}
      <div class="acoes"><button class="botao" id="compartilhar">Compartilhar comparação</button></div>
      <p class="nota">✓ marca o melhor resultado em cada linha que dá para comparar. Período: ${mes(meta.igr.janela12[0])} a ${mes(meta.igr.janela12[1])}.</p>` : ""}`;
  ligarBusca($("#qa"), $("#qa-sug"), ops, r => navegar(`/comparar/${r}${b ? `/${b}` : ""}`));
  ligarBusca($("#qb"), $("#qb-sug"), ops, r => navegar(`/comparar/${a || "-"}/${r}`));
  if (A && B) $("#compartilhar").addEventListener("click", () => compartilhar(`${A.nome} x ${B.nome}: ${um(A.igr12)} contra ${um(B.igr12)} reclamações por mês a cada 100 mil beneficiários. Compare no Planômetro:`));
}

async function metodologia() {
  const meta = await dados("meta.json");
  main.innerHTML = `<article class="texto">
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
    <h2>Atualização e histórico</h2>
    <p>Um robô baixa os arquivos da ANS nos dias 12 e 20 de cada mês, refaz e confere todas as contas e, quando há mês novo, reconstrói o site. Se alguma conferência falhar, o site continua com a versão anterior.</p>
    <p>Cada carga é gravada num banco de dados que não apaga nada: se a ANS alterar um número antigo, a versão anterior continua guardada, com a data em que mudou. Os arquivos originais da ANS também ficam arquivados, com a impressão digital (SHA-256) de cada um, e os números publicados em cada mês ficam salvos no repositório do projeto. Assim dá para provar o que o site mostrava e de onde veio, mesmo se a ANS mudar ou apagar os dados depois.</p>
    <p>Dados deste site gerados em ${new Date(meta.gerado_em).toLocaleDateString("pt-BR")}, direto do portal de dados abertos da ANS.</p>
  </article>`;
}

async function sobre() {
  main.innerHTML = `<article class="texto">
    <section class="hero"><h1>Sobre o Planômetro</h1><p>Um jeito simples de ver como cada plano de saúde se comporta, com os números que a ANS já publica e quase ninguém consegue ler.</p></section>
    <h2>Por que existe</h2>
    <p>A ANS publica todo mês quantas reclamações cada operadora recebe, a nota de desempenho e os reajustes. Esses dados são públicos, mas ficam espalhados em planilhas enormes. O Planômetro junta tudo num lugar só, para qualquer pessoa entender em dois cliques antes de escolher, trocar ou cobrar o seu plano.</p>
    <h2>Independência</h2>
    <p>É um projeto independente, sem vínculo com operadoras, corretoras, hospitais, partidos ou com a própria ANS. Nenhuma empresa paga para aparecer ou para sair. Os números são mostrados como a ANS publica, mesmo quando são ruins para alguém.</p>
    <h2>Código aberto</h2>
    <p>Todo o código que baixa os dados, faz as contas e monta o site vai ficar aberto, para qualquer pessoa conferir como cada número foi calculado. A <a href="/metodologia">metodologia</a> explica cada conta.</p>
    <h2>Achou um erro?</h2>
    <p>Os números podem ser conferidos nas fontes oficiais listadas na <a href="/metodologia">metodologia</a>. Se algo não bater, <a href="/reportar">use o formulário de reportar erro</a>. Não pedimos nenhum dado pessoal.</p>
  </article>`;
}

async function comoReclamar() {
  main.innerHTML = `<article class="texto">
    <section class="hero"><h1>Como reclamar do seu plano na ANS</h1><p>Toda reclamação registrada na ANS entra nos números deste site e pode virar processo contra a operadora.</p></section>
    <ol class="passos">
      <li><h3>Fale primeiro com a operadora</h3><p>Ligue ou use o canal digital do seu plano e anote o número de protocolo. A ANS pede esse protocolo.</p></li>
      <li><h3>Separe os documentos</h3><p>CPF, número da carteirinha, o protocolo da operadora e o que comprovar o problema, como pedido médico, negativa ou boletos.</p></li>
      <li><h3>Registre na ANS</h3><p>Pelos <a href="https://www.gov.br/ans/pt-br/canais_atendimento/canais-de-atendimento-ao-consumidor" rel="noopener">canais de atendimento ao consumidor da ANS</a>: formulário na internet, Disque ANS (0800 701 9656) ou atendimento presencial com agendamento.</p></li>
      <li><h3>Acompanhe a resposta</h3><p>A ANS manda a reclamação para a operadora, que tem prazo para responder. Depois, você pode dizer à ANS se o problema foi resolvido. Essa resposta aparece no Planômetro como "disseram que foi resolvido".</p></li>
    </ol>
    <p><a class="botao" href="https://www.gov.br/ans/pt-br/canais_atendimento/canais-de-atendimento-ao-consumidor" rel="noopener">Abrir os canais da ANS</a></p>
    <p class="nota">O Planômetro não registra reclamações nem fala em nome da ANS. Confira prazos e regras no site oficial.</p>
  </article>`;
}

async function reportar() {
  const q = new URLSearchParams(location.search);
  const registro = /^\d{6}$/.test(q.get("registro") || "") ? q.get("registro") : "";
  const pagina = /^\/(?!\/)[\w\-/]*$/.test(q.get("pagina") || "") ? q.get("pagina").slice(0, 200) : "";
  let nomeOp = "";
  if (registro) { try { nomeOp = (await dados(`op/${registro}.json`)).nome; } catch { /* sem nome */ } }
  main.innerHTML = `<article class="texto">
    <section class="hero"><h1>Reportar um erro</h1><p>Viu um número estranho, uma operadora faltando ou algo que não funciona? Conte aqui. Cada relato é conferido contra os dados da ANS.</p></section>
    <form id="form-reporte" class="formulario" novalidate>
      ${nomeOp ? `<p class="sub">Sobre: <strong>${esc(nomeOp)}</strong></p>` : ""}
      <label for="f-tipo">O que aconteceu?</label>
      <select id="f-tipo" name="tipo" required>
        <option value="">Escolha uma opção</option>
        <option value="numero_errado">Um número parece errado</option>
        <option value="operadora_faltando">Falta uma operadora</option>
        <option value="nome_errado">Nome ou dado de cadastro errado</option>
        <option value="site_com_problema">O site não está funcionando direito</option>
        <option value="sugestao">Sugestão</option>
        <option value="outro">Outro</option>
      </select>
      <label for="f-msg">Explique o que você viu</label>
      <textarea id="f-msg" name="mensagem" rows="6" minlength="10" maxlength="2000" required placeholder="Ex.: na página da operadora X, o número de beneficiários está diferente do que aparece no site da ANS."></textarea>
      <p class="nota"><span id="f-cont">0</span> de 2.000 caracteres</p>
      <div class="isca" aria-hidden="true"><label for="f-site">Não preencha este campo</label><input id="f-site" name="site" tabindex="-1" autocomplete="off"></div>
      <p class="nota">Não pedimos nome, e-mail nem telefone, e não guardamos seu IP. Por isso não conseguimos responder individualmente. Não escreva dados pessoais no texto.</p>
      <p id="f-erro" class="erro" role="alert" hidden></p>
      <button class="botao" type="submit" id="f-enviar">Enviar relato</button>
    </form>
    <div id="f-ok" class="sucesso" role="status" hidden><h2>Relato enviado</h2><p>Obrigado. Vamos conferir com os dados da ANS e corrigir o que estiver errado.</p><p><a href="${pagina || "/"}">Voltar</a></p></div>
  </article>`;
  const inicioEm = Date.now();
  const form = $("#form-reporte"), erro = $("#f-erro"), msg = $("#f-msg");
  msg.addEventListener("input", () => { $("#f-cont").textContent = nf.format(msg.value.length); erro.hidden = true; });
  $("#f-tipo").addEventListener("change", () => { erro.hidden = true; });
  form.addEventListener("submit", async e => {
    e.preventDefault();
    const tipo = $("#f-tipo").value, mensagem = msg.value.trim();
    if (!tipo) { erro.textContent = "Escolha o que aconteceu."; erro.hidden = false; $("#f-tipo").focus(); return; }
    if (mensagem.length < 10) { erro.textContent = "Escreva pelo menos 10 caracteres explicando o que você viu."; erro.hidden = false; msg.focus(); return; }
    const botao = $("#f-enviar"); botao.disabled = true; botao.textContent = "Enviando…";
    try {
      const r = await fetch("/api/reportar", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tipo, mensagem, registro, pagina, site: $("#f-site").value, t: Date.now() - inicioEm }) });
      const corpo = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(corpo.erro || "Não deu para enviar agora. Tente de novo em alguns minutos.");
      form.hidden = true; $("#f-ok").hidden = false; $("#f-ok").focus?.();
    } catch (err) {
      erro.textContent = err.message; erro.hidden = false; botao.disabled = false; botao.textContent = "Enviar relato";
    }
  });
}

// ---------------------------------------------------------------- compartilhar
async function compartilhar(texto) {
  const url = location.href;
  try {
    if (navigator.share) { await navigator.share({ title: "Planômetro", text: texto, url }); return; }
    await navigator.clipboard.writeText(`${texto} ${url}`);
    alertaBreve("Link copiado. É só colar no WhatsApp.");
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
  e.preventDefault();
  navegar(url.pathname + url.search);
});
async function rota() {
  if (location.hash.startsWith("#/")) {  // links antigos com #
    history.replaceState(null, "", location.hash.slice(1).replace(/^\/comparar\/\//, "/comparar/-/"));
  }
  const [p, x, y] = location.pathname.replace(/^\/+|\/+$/g, "").split("/").map(v => v && v !== "-" ? v : undefined);
  document.title = "Planômetro: como está o seu plano de saúde";
  document.querySelectorAll(".topo nav a").forEach(a => a.toggleAttribute("aria-current", new URL(a.href).pathname === `/${p || ""}`));
  try {
    if (p === "operadora" && x) await operadora(x);
    else if (p === "comparar") await comparar(x, y);
    else if (p === "metodologia" || p === "como-funciona") await metodologia();
    else if (p === "sobre") await sobre();
    else if (p === "como-reclamar") await comoReclamar();
    else if (p === "reportar") await reportar();
    else await inicio();
  } catch (e) {
    console.error(e);
    main.innerHTML = `<p class="vazio">Não deu para carregar os dados agora. Recarregue a página em alguns segundos.</p>`;
  }
  if (p) { window.scrollTo(0, 0); main.focus({ preventScroll: true }); }
}
window.addEventListener("popstate", rota);
rota();
dados("meta.json").then(m => { $("#atualizacao").textContent = `Dados da ANS até ${mes(m.igr.ultima_competencia)}. Site gerado em ${new Date(m.gerado_em).toLocaleDateString("pt-BR")}.`; }).catch(() => {});
