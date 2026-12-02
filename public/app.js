// Planômetro — site estático. Lê os JSON gerados por etl/build_data.py.
const $ = (s, el = document) => el.querySelector(s);
const main = $("#conteudo");
const cache = {};
async function dados(caminho) {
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
const milhoes = v => v >= 1e6 ? `${nf1.format(v / 1e6)} mi` : v >= 1e3 ? `${nf.format(Math.round(v / 1e3))} mil` : int(v);
const esc = s => String(s ?? "").replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
const semAcento = s => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

// posição de uma operadora em relação à média do setor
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

// ---------------------------------------------------------------- gráficos (SVG simples)
function linhas(series, { altura = 220, formato = um } = {}) {
  const todos = series.flatMap(s => s.pontos.filter(p => p.y != null));
  if (!todos.length) return `<p class="vazio">Sem dados para o gráfico.</p>`;
  const xs = series[0].pontos.map(p => p.x);
  const W = 640, H = altura, m = { t: 12, r: 12, b: 26, l: 44 };
  const max = Math.max(...todos.map(p => p.y)) * 1.1 || 1;
  const X = i => m.l + (i / Math.max(1, xs.length - 1)) * (W - m.l - m.r);
  const Y = v => H - m.b - (v / max) * (H - m.t - m.b);
  const ticks = [0, max / 2, max].map(v => `<line class="eixo" x1="${m.l}" x2="${W - m.r}" y1="${Y(v)}" y2="${Y(v)}"/><text x="${m.l - 6}" y="${Y(v) + 4}" text-anchor="end">${formato(v)}</text>`).join("");
  const passo = Math.ceil(xs.length / 6);
  const rotX = xs.map((x, i) => i % passo === 0 || i === xs.length - 1 ? `<text x="${X(i)}" y="${H - 6}" text-anchor="middle">${mes(x)}</text>` : "").join("");
  const paths = series.map(s => {
    let d = "", caneta = false;
    s.pontos.forEach((p, i) => { if (p.y == null) { caneta = false; return; } d += `${caneta ? "L" : "M"}${X(i).toFixed(1)},${Y(p.y).toFixed(1)}`; caneta = true; });
    return `<path d="${d}" fill="none" stroke="${s.cor}" stroke-width="${s.espessura || 2.5}" ${s.tracejado ? 'stroke-dasharray="5 5"' : ""} stroke-linejoin="round"/>`;
  }).join("");
  const ult = series[0].pontos.at(-1);
  const rotulo = ult?.y != null ? `<text x="${X(xs.length - 1)}" y="${Y(ult.y) - 8}" text-anchor="end" style="fill:${series[0].cor};font-weight:700">${formato(ult.y)}</text>` : "";
  return `<svg class="grafico" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(series.map(s => s.nome).join(" e "))} por mês">${ticks}${rotX}${paths}${rotulo}</svg>
    <div class="legenda-graf">${series.map(s => `<span><i style="background:${s.cor}"></i>${esc(s.nome)}</span>`).join("")}</div>`;
}
function barras(itens, rotulo, valor, total) {
  const max = Math.max(...itens.map(valor), 1);
  return `<ul class="barras">${itens.map(it => {
    const v = valor(it);
    const pct = total ? ` · ${um(v / total * 100)}%` : "";
    return `<li><span class="rot">${esc(rotulo(it))}</span><span class="val">${int(v)}<span class="nota">${pct}</span></span><span class="b"><i style="width:${(v / max * 100).toFixed(1)}%"></i></span></li>`;
  }).join("")}</ul>`;
}

// ---------------------------------------------------------------- busca
function ligarBusca(input, lista, ops, aoEscolher) {
  const render = () => {
    const q = semAcento(input.value.trim());
    if (q.length < 2) { lista.innerHTML = ""; return; }
    const res = ops.filter(o => semAcento(`${o.nome} ${o.razao} ${o.r}`).includes(q)).slice(0, 8);
    lista.innerHTML = res.length
      ? res.map(o => `<li><a href="#/operadora/${o.r}" data-r="${o.r}">${esc(o.nome)}<small>${milhoes(o.ben)} beneficiários</small></a></li>`).join("")
      : `<li><a href="#/">Nenhuma operadora com esse nome. Tente parte do nome ou o registro ANS.</a></li>`;
  };
  input.addEventListener("input", render);
  if (aoEscolher) lista.addEventListener("click", e => { const a = e.target.closest("a[data-r]"); if (a) { e.preventDefault(); aoEscolher(a.dataset.r); } });
}

// ---------------------------------------------------------------- páginas
async function inicio() {
  const [ops, setor, meta] = await Promise.all([dados("operadoras.json"), dados("setor.json"), dados("meta.json")]);
  const ultimo = setor.serie.at(-1);
  main.innerHTML = `
    <section class="hero">
      <h1>Como está o seu plano de saúde?</h1>
      <p>Reclamações, nota oficial e o que mais dá problema em cada uma das ${nf.format(ops.length)} operadoras de assistência médica do Brasil. Tudo com dado público da ANS.</p>
      <div class="busca">
        <label for="q" class="sub">Digite o nome do seu plano</label>
        <input id="q" type="search" placeholder="Ex.: Bradesco, Amil, Unimed, Hapvida" autocomplete="off">
        <ul class="sugestoes" id="sug"></ul>
      </div>
    </section>

    <div class="fatos">
      <div><strong>${milhoes(meta.total_beneficiarios)}</strong><span>beneficiários de planos médicos (${mes(meta.igr.competencia_beneficiarios)})</span></div>
      <div><strong>${int(ultimo.rec)}</strong><span>reclamações na ANS em ${mes(ultimo.c)}</span></div>
      <div><strong>${um(setor.igr12)}</strong><span>reclamações por 100 mil beneficiários, média do setor nos últimos 12 meses</span></div>
    </div>

    <h2>Reclamações no setor, mês a mês</h2>
    <p class="sub">Reclamações registradas na ANS para cada 100 mil beneficiários (IGR).</p>
    ${linhas([{ nome: "Setor inteiro", cor: "var(--tinta)", pontos: setor.serie.map(p => ({ x: p.c, y: p.igr })) }])}

    ${setor.assuntos ? `<h2>O que mais gera reclamação</h2>
    <p class="sub">Assuntos das reclamações feitas na ANS de ${mes(meta.nip.janela12[0])} a ${mes(meta.nip.janela12[1])}.</p>
    ${barras(setor.assuntos.slice(0, 8), a => a.a, a => a.n, setor.assuntos.reduce((s, a) => s + a.n, 0))}` : ""}

    <h2>Ranking das operadoras</h2>
    <p class="sub">Ordenado pela taxa de reclamações dos últimos 12 meses. Quanto menor, menos reclamações por beneficiário.</p>
    <div class="filtros">
      <label>Tamanho<select id="f-porte"><option value="Grande">Grandes</option><option value="Médio">Médias</option><option value="Pequeno">Pequenas</option><option value="">Todas</option></select></label>
      <label>Tipo<select id="f-mod"><option value="">Todos</option>${[...new Set(ops.map(o => o.mod).filter(Boolean))].sort().map(m => `<option>${esc(m)}</option>`).join("")}</select></label>
      <label>Estado da sede<select id="f-uf"><option value="">Todos</option>${[...new Set(ops.map(o => o.uf).filter(Boolean))].sort().map(u => `<option>${u}</option>`).join("")}</select></label>
      <label>Ordem<select id="f-ordem"><option value="menos">Menos reclamações primeiro</option><option value="mais">Mais reclamações primeiro</option><option value="ben">Mais beneficiários</option><option value="idss">Maior nota ANS (IDSS)</option></select></label>
    </div>
    <ol class="ranking" id="ranking"></ol>
    <button class="mais" id="mais" hidden>Mostrar mais</button>
    <p class="nota">Operadoras pequenas variam muito de um mês para o outro: poucas reclamações já mudam bastante a taxa. Por isso o ranking começa pelas grandes.</p>`;

  ligarBusca($("#q"), $("#sug"), ops);
  let limite = 30;
  const desenhar = () => {
    const porte = $("#f-porte").value, mod = $("#f-mod").value, uf = $("#f-uf").value, ordem = $("#f-ordem").value;
    let l = ops.filter(o => (!porte || o.porte === porte) && (!mod || o.mod === mod) && (!uf || o.uf === uf));
    const semNulo = (k, dir) => (a, b) => (a[k] == null) - (b[k] == null) || dir * ((a[k] ?? 0) - (b[k] ?? 0));
    l.sort(ordem === "menos" ? semNulo("igr12", 1) : ordem === "mais" ? semNulo("igr12", -1) : ordem === "ben" ? semNulo("ben", -1) : semNulo("idss", -1));
    $("#ranking").innerHTML = l.slice(0, limite).map((o, i) => {
      const s = situacao(o.igr12, setor.igr12);
      return `<li><a class="linha" href="#/operadora/${o.r}">
        <span class="pos">${i + 1}</span>
        <span><span class="nome">${esc(o.nome)}</span><span class="info">${milhoes(o.ben)} beneficiários${o.mod ? ` · ${esc(o.mod)}` : ""}${o.uf ? ` · ${o.uf}` : ""}</span></span>
        <span class="termo-col">${termometro(s.pos)}</span>
        <span class="igr">${um(o.igr12)}<small>por 100 mil</small></span>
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
  try { o = await dados(`op/${r}.json`); } catch { main.innerHTML = `<p class="vazio">Não achamos a operadora com registro ${esc(r)}. <a href="#/">Voltar para a busca</a>.</p>`; return; }
  const s = situacao(o.igr12, setor.igr12);
  document.title = `${o.nome} — Planômetro`;
  const tendencia = o.igr12 != null && o.igr12_ant != null
    ? (o.igr12 < o.igr12_ant ? `caiu de ${um(o.igr12_ant)} para ${um(o.igr12)} em relação aos 12 meses anteriores` : o.igr12 > o.igr12_ant ? `subiu de ${um(o.igr12_ant)} para ${um(o.igr12)} em relação aos 12 meses anteriores` : "ficou igual aos 12 meses anteriores")
    : null;
  const setorMap = Object.fromEntries(setor.serie.map(p => [p.c, p.igr]));
  const nip = o.nip;
  main.innerHTML = `
    <article class="ficha">
      <p class="sub"><a href="#/">Operadoras</a></p>
      <h1>${esc(o.nome)}</h1>
      <p class="razao">${esc(o.razao)} · registro ANS ${o.r}${o.mod ? ` · ${esc(o.mod)}` : ""}${o.porte ? ` · porte ${esc(o.porte.toLowerCase())}` : ""}</p>

      <section class="veredito">
        <span class="selo ${s.cls}">${s.txt}</span>
        <div class="grande" style="margin-top:14px">${um(o.igr12)}</div>
        <p class="frase">reclamações por mês para cada 100 mil beneficiários, na média de ${mes(meta.igr.janela12[0])} a ${mes(meta.igr.janela12[1])}. A média do setor é ${um(setor.igr12)}.${tendencia ? ` A taxa ${tendencia}.` : ""}</p>
        ${termometro(null, 'id="termo-op"')}
        <div class="termo-legenda"><span>menos reclamações</span><span>média do setor</span><span>mais reclamações</span></div>
        <div class="indicadores">
          <div><strong>${milhoes(o.ben)}</strong><span>beneficiários (${mes(o.igr_serie.at(-1)?.cb)})</span></div>
          <div><strong>${int(o.rec12)}</strong><span>reclamações na ANS em 12 meses</span></div>
          <div><strong>${o.resolvido_pct == null ? "—" : `${um(o.resolvido_pct)}%`}</strong><span>${o.resolvido_pct == null ? "poucas respostas para calcular o % resolvido" : `disseram que o problema foi resolvido (de ${int(o.respostas)} que responderam)`}</span></div>
          <div><strong>${o.idss == null ? "—" : dois(o.idss)}</strong><span>nota ANS (IDSS ${o.idss_ano ?? ""}), de 0 a 1</span></div>
        </div>
        <div class="acoes">
          <a class="botao" href="#/comparar/${o.r}">Comparar com outra</a>
          <button class="botao sec" id="compartilhar">Compartilhar</button>
        </div>
      </section>

      <h2>Reclamações mês a mês</h2>
      <p class="sub">Taxa de reclamações por 100 mil beneficiários (IGR), comparada com o setor.</p>
      ${linhas([
        { nome: o.nome, cor: "var(--sinal)", pontos: o.igr_serie.slice(-36).map(p => ({ x: p.c, y: p.igr })) },
        { nome: "Média do setor", cor: "var(--tinta)", tracejado: true, espessura: 1.5, pontos: o.igr_serie.slice(-36).map(p => ({ x: p.c, y: setorMap[p.c] ?? null })) },
      ])}

      ${nip && nip.total ? `
      <h2>Do que as pessoas reclamam</h2>
      <p class="sub">${int(nip.total)} reclamações na ANS entre ${mes(nip.janela[0])} e ${mes(nip.janela[1])}, por assunto.</p>
      ${barras(nip.assuntos.slice(0, 8), a => a.a, a => a.n, nip.total)}
      <h3>De onde vêm as reclamações</h3>
      ${barras(nip.ufs.slice(0, 8), u => u.uf === "NI" ? "Não informado" : u.uf, u => u.n, nip.total)}
      ${nip.resposta_beneficiario.length ? `<h3>O problema foi resolvido?</h3>
      <p class="sub">Resposta do próprio beneficiário à ANS depois da mediação. Muita gente não responde.</p>
      ${barras(nip.resposta_beneficiario.slice(0, 5), x => x.r, x => x.n)}` : ""}` : ""}

      ${o.idss_serie.length ? `<h2>Nota da ANS ao longo dos anos</h2>
      <p class="sub">IDSS: índice de desempenho que a ANS calcula todo ano, de 0 a 1. Quanto maior, melhor.</p>
      ${linhas([{ nome: "IDSS", cor: "var(--menta)", pontos: o.idss_serie.map(p => ({ x: `${p.ano}-01`, y: p.idss })) }], { formato: dois })}` : ""}

      ${o.cadastro ? `<h2>Dados de cadastro</h2>
      <dl class="cadastro">
        <dt>CNPJ</dt><dd>${esc(o.cadastro.cnpj)}</dd>
        <dt>Sede</dt><dd>${esc(o.cadastro.cidade)}${o.cadastro.uf ? ` / ${o.cadastro.uf}` : ""}</dd>
        <dt>Na ANS desde</dt><dd>${o.cadastro.registro_ans_desde ? esc(o.cadastro.registro_ans_desde.split("-").reverse().join("/")) : "—"}</dd>
      </dl>` : ""}

      <h3>Ver em outros lugares</h3>
      <p><a href="https://www.consumidor.gov.br/pages/principal/?1" rel="noopener">Consumidor.gov.br</a> · <a href="https://www.reclameaqui.com.br/busca/?q=${encodeURIComponent(o.nome)}" rel="noopener">Reclame Aqui</a> · <a href="https://www.gov.br/ans/pt-br/assuntos/informacoes-e-avaliacoes-de-operadoras" rel="noopener">Página de avaliações da ANS</a></p>
      <p class="nota">Esses sites não fazem parte dos números desta página.</p>
    </article>`;
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const termo = $("#termo-op");
    if (termo && s.pos != null) { termo.insertAdjacentHTML("beforeend", `<span class="ponto" style="left:0%"></span>`); requestAnimationFrame(() => { $(".ponto", termo).style.left = `${s.pos}%`; }); }
  }));
  $("#compartilhar").addEventListener("click", () => compartilhar(`${o.nome}: ${um(o.igr12)} reclamações por 100 mil beneficiários (média do setor: ${um(setor.igr12)}). Veja no Planômetro:`));
}

async function comparar(a, b) {
  const [ops, setor, meta] = await Promise.all([dados("operadoras.json"), dados("setor.json"), dados("meta.json")]);
  const [A, B] = await Promise.all([a ? dados(`op/${a}.json`).catch(() => null) : null, b ? dados(`op/${b}.json`).catch(() => null) : null]);
  const lado = (o, id) => `<div class="lado">
      <div class="busca"><label class="sub" for="${id}">${o ? "Trocar operadora" : "Escolha uma operadora"}</label><input id="${id}" type="search" placeholder="Nome do plano" autocomplete="off"><ul class="sugestoes" id="${id}-sug"></ul></div>
      ${o ? `<h3>${esc(o.nome)}</h3><span class="selo ${situacao(o.igr12, setor.igr12).cls}">${situacao(o.igr12, setor.igr12).txt}</span>` : `<p class="vazio">Nenhuma escolhida ainda.</p>`}
    </div>`;
  const linhasTab = [
    ["Reclamações por 100 mil (12 meses)", o => o.igr12, um, -1],
    ["Reclamações por 100 mil (último mês)", o => o.igr, um, -1],
    ["Reclamações na ANS em 12 meses", o => o.rec12, int, 0],
    ["Beneficiários", o => o.ben, int, 0],
    ["Disseram que foi resolvido", o => o.resolvido_pct, v => v == null ? "—" : `${um(v)}%`, 1],
    ["Nota ANS (IDSS)", o => o.idss, dois, 1],
    ["Assunto mais reclamado", o => o.top_assunto, v => esc(v ?? "—"), 0],
  ];
  main.innerHTML = `
    <section class="hero"><h1>Compare dois planos</h1><p>Lado a lado, com os mesmos números oficiais.</p></section>
    <div class="duelo">${lado(A, "qa")}${lado(B, "qb")}</div>
    ${A && B ? `
      <table class="tabela-duelo">
        <thead><tr><th></th><th scope="col">${esc(A.nome)}</th><th scope="col">${esc(B.nome)}</th></tr></thead>
        <tbody>${linhasTab.map(([rot, f, fmt, dir]) => {
          const va = f(A), vb = f(B);
          const melhorA = dir && va != null && vb != null && dir * (va - vb) > 0, melhorB = dir && va != null && vb != null && dir * (vb - va) > 0;
          return `<tr><th scope="row">${rot}</th><td class="${melhorA ? "melhor" : ""}">${fmt(va)}</td><td class="${melhorB ? "melhor" : ""}">${fmt(vb)}</td></tr>`;
        }).join("")}</tbody>
      </table>
      <h2>Reclamações mês a mês</h2>
      ${(() => {
        const cs = [...new Set([...A.igr_serie, ...B.igr_serie].map(p => p.c))].sort().slice(-24);
        const m = (o) => Object.fromEntries(o.igr_serie.map(p => [p.c, p.igr]));
        const ma = m(A), mb = m(B);
        return linhas([
          { nome: A.nome, cor: "var(--sinal)", pontos: cs.map(c => ({ x: c, y: ma[c] ?? null })) },
          { nome: B.nome, cor: "var(--foco)", pontos: cs.map(c => ({ x: c, y: mb[c] ?? null })) },
        ]);
      })()}
      <div class="acoes"><button class="botao" id="compartilhar">Compartilhar comparação</button></div>
      <p class="nota">✓ marca o melhor resultado em cada linha. Dados de ${mes(meta.igr.janela12[0])} a ${mes(meta.igr.janela12[1])}.</p>` : ""}`;
  ligarBusca($("#qa"), $("#qa-sug"), ops, r => location.hash = `#/comparar/${r}${b ? `/${b}` : ""}`);
  ligarBusca($("#qb"), $("#qb-sug"), ops, r => location.hash = `#/comparar/${a || ""}/${r}`);
  if (A && B) $("#compartilhar").addEventListener("click", () => compartilhar(`${A.nome} x ${B.nome}: ${um(A.igr12)} contra ${um(B.igr12)} reclamações por 100 mil beneficiários. Compare no Planômetro:`));
}

async function sobre() {
  const meta = await dados("meta.json");
  main.innerHTML = `<article class="sobre">
    <section class="hero"><h1>Como funciona</h1><p>O Planômetro só mostra números publicados pela ANS. Nada é estimado. Quando a ANS não publica um dado, aparece um traço.</p></section>
    <h2>De onde vêm os números</h2>
    <ul>
      <li><strong>Reclamações por 100 mil beneficiários (IGR).</strong> Índice Geral de Reclamações, calculado pela própria ANS todo mês. É o número de reclamações recebidas pela agência dividido pelo número de beneficiários da operadora, vezes 100 mil. Quanto maior, pior. Último mês publicado: ${mes(meta.igr.ultima_competencia)}.</li>
      <li><strong>Média de 12 meses.</strong> Soma das reclamações dos últimos 12 meses dividida pela soma dos beneficiários no mesmo período, vezes 100 mil. É a mesma conta do IGR, só que num período maior, para um mês ruim não distorcer tudo.</li>
      <li><strong>Assuntos, estados e "foi resolvido?".</strong> Vêm da base de reclamações da ANS (NIP), uma linha por reclamação. O % resolvido só aparece quando pelo menos 30 beneficiários responderam.</li>
      <li><strong>Nota ANS (IDSS).</strong> Índice de Desempenho da Saúde Suplementar, que a ANS publica uma vez por ano, de 0 a 1.</li>
      <li><strong>Cadastro.</strong> Lista de operadoras ativas da ANS, atualizada diariamente.</li>
    </ul>
    <h2>Comparação com a média</h2>
    <p>O termômetro compara a taxa de 12 meses da operadora com a média do setor. Até 20% abaixo ou acima da média conta como "perto da média". Abaixo disso, menos reclamações. Acima, mais.</p>
    <h2>Limites dos dados</h2>
    <ul>
      <li>Os dados são da operadora, não do hospital, do produto ou da rede credenciada.</li>
      <li>Só entram reclamações feitas na ANS. Quem reclama só na operadora, no Procon ou na Justiça não aparece.</li>
      <li>Operadoras pequenas oscilam muito: poucas reclamações já mudam bastante a taxa.</li>
      <li>Só planos de assistência médica. Planos exclusivamente odontológicos ficam de fora por enquanto.</li>
    </ul>
    <h2>Fontes e atualização</h2>
    <ul>${Object.entries(meta.fontes).map(([k, u]) => `<li><a href="${esc(u.replace("{ano}", meta.igr.ultima_competencia.slice(0, 4)))}" rel="noopener">${esc(u.split("/").slice(-2).join("/").replace("{ano}", "ANO"))}</a></li>`).join("")}</ul>
    <p>Os dados são baixados de novo todo mês, direto do portal de dados abertos da ANS. Última atualização deste site: ${new Date(meta.gerado_em).toLocaleDateString("pt-BR")}.</p>
    <p>Achou um erro? Os números podem ser conferidos nas fontes acima. O código será aberto para qualquer pessoa revisar.</p>
  </article>`;
}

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
  el.textContent = msg; el.setAttribute("role", "status");
  el.style.cssText = "position:fixed;left:50%;bottom:24px;transform:translateX(-50%);background:var(--tinta);color:#fff;padding:12px 18px;border-radius:10px;margin:0;z-index:20";
  document.body.append(el); setTimeout(() => el.remove(), 2600);
}

// ---------------------------------------------------------------- rotas
async function rota() {
  const [p, x, y] = location.hash.replace(/^#\/?/, "").split("/").map(v => v || undefined);
  document.title = "Planômetro — como está o seu plano de saúde";
  document.querySelectorAll(".topo nav a").forEach(a => a.removeAttribute("aria-current"));
  const atual = p === "comparar" ? "#/comparar" : p === "sobre" ? "#/sobre" : "#/";
  document.querySelector(`.topo nav a[href="${atual}"]`)?.setAttribute("aria-current", "page");
  try {
    if (p === "operadora" && x) await operadora(x);
    else if (p === "comparar") await comparar(x, y);
    else if (p === "sobre") await sobre();
    else await inicio();
  } catch (e) {
    console.error(e);
    main.innerHTML = `<p class="vazio">Não deu para carregar os dados agora. Recarregue a página em alguns segundos.</p>`;
  }
  if (p) { window.scrollTo(0, 0); main.focus({ preventScroll: true }); }
}
window.addEventListener("hashchange", rota);
rota();
dados("meta.json").then(m => { $("#atualizacao").textContent = `Dados da ANS até ${mes(m.igr.ultima_competencia)}. Atualizado em ${new Date(m.gerado_em).toLocaleDateString("pt-BR")}.`; }).catch(() => {});
