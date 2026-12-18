"""
Planômetro: gera uma página HTML por operadora (com título e prévia próprios para
WhatsApp/redes), as imagens de prévia (1200x630), sitemap.xml e robots.txt.

Roda depois de build_data.py. Se o Pillow não estiver instalado, as páginas são
geradas mesmo assim, só sem as imagens de prévia por operadora.

Uso:  python etl/build_pages.py [--public public] [--site https://...]
"""
from __future__ import annotations

import argparse
import html
import json
import os
import re
import sys
import urllib.request

_GF = "ofl/atkinsonhyperlegible/AtkinsonHyperlegible-{}.ttf"
FONTES_TTF = {
    peso: [f"https://raw.githubusercontent.com/google/fonts/main/{_GF.format(arq)}",
           f"https://github.com/google/fonts/raw/main/{_GF.format(arq)}"]
    for peso, arq in (("bold", "Bold"), ("regular", "Regular"))
}
FONTES_SISTEMA = {
    "bold": ["/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", "/usr/share/fonts/dejavu/DejaVuSans-Bold.ttf"],
    "regular": ["/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", "/usr/share/fonts/dejavu/DejaVuSans.ttf"],
}
TINTA, TINTA2, PAPEL = (14, 59, 67), (78, 98, 104), (244, 247, 246)
MENTA, AMBAR, SINAL = (46, 158, 135), (227, 162, 26), (216, 71, 58)


def br(v, casas=1):
    if v is None:
        return "—"
    s = f"{v:,.{casas}f}"
    return s.replace(",", "X").replace(".", ",").replace("X", ".")


def situacao(igr12, media):
    if igr12 is None or not media:
        return None, "Sem dado suficiente"
    razao = igr12 / media
    if razao < 0.8:
        return razao, "Menos reclamações que a média"
    if razao <= 1.2:
        return razao, "Perto da média do setor"
    return razao, "Mais reclamações que a média"


def meta_html(titulo, descricao, url, imagem):
    t, d = html.escape(titulo), html.escape(descricao)
    return f"""<!--meta:start-->
<title>{t}</title>
<meta name="description" content="{d}">
<link rel="canonical" href="{url}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Planômetro">
<meta property="og:title" content="{t}">
<meta property="og:description" content="{d}">
<meta property="og:url" content="{url}">
<meta property="og:image" content="{imagem}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:locale" content="pt_BR">
<meta name="twitter:card" content="summary_large_image">
<!--meta:end-->"""


def trocar_meta(template, bloco):
    return re.sub(r"<!--meta:start-->.*?<!--meta:end-->", lambda _: bloco, template, flags=re.S)


# ---------------------------------------------------------------- imagens
def carregar_fontes(cache):
    """Fonte com acentos é obrigatória: sem ela as imagens de prévia não são geradas."""
    try:
        from PIL import ImageFont
    except ImportError:
        return None
    os.makedirs(cache, exist_ok=True)
    caminhos = {}
    for peso, urls in FONTES_TTF.items():
        destino = os.path.join(cache, urls[0].rsplit("/", 1)[-1])
        for url in urls:
            if os.path.exists(destino):
                break
            try:
                with urllib.request.urlopen(url, timeout=60) as r, open(destino, "wb") as f:
                    f.write(r.read())
            except Exception as e:
                print(f"aviso: não baixei a fonte {url}: {e}", file=sys.stderr)
        if not os.path.exists(destino):
            destino = next((p for p in FONTES_SISTEMA[peso] if os.path.exists(p)), None)
        if not destino:
            print("aviso: nenhuma fonte com acentos disponível; imagens de prévia não serão geradas", file=sys.stderr)
            return None
        caminhos[peso] = destino

    def fonte(peso, tamanho):
        return ImageFont.truetype(caminhos[peso], tamanho)
    return fonte


def quebrar(draw, texto, fonte, largura, max_linhas):
    palavras, linhas, atual = texto.split(), [], ""
    for p in palavras:
        teste = f"{atual} {p}".strip()
        if draw.textlength(teste, font=fonte) <= largura:
            atual = teste
        else:
            if atual:
                linhas.append(atual)
            atual = p
    if atual:
        linhas.append(atual)
    if len(linhas) > max_linhas:
        linhas = linhas[:max_linhas]
        while draw.textlength(linhas[-1] + "…", font=fonte) > largura and " " in linhas[-1]:
            linhas[-1] = linhas[-1].rsplit(" ", 1)[0]
        linhas[-1] += "…"
    return linhas


def termometro(draw, x, y, w, h, pos):
    """Barra com gradiente menta → âmbar → vermelho, traço da média no meio e o ponto."""
    def mistura(a, b, t):
        return tuple(round(a[i] + (b[i] - a[i]) * t) for i in range(3))
    for i in range(w):
        t = i / (w - 1)
        if t < 0.3:
            cor = MENTA
        elif t < 0.5:
            cor = mistura(MENTA, AMBAR, (t - 0.3) / 0.2)
        elif t < 0.72:
            cor = mistura(AMBAR, SINAL, (t - 0.5) / 0.22)
        else:
            cor = SINAL
        draw.line([(x + i, y), (x + i, y + h)], fill=cor)
    meio = x + w // 2
    draw.rectangle([meio - 2, y - 10, meio + 2, y + h + 10], fill=TINTA)
    if pos is not None:
        cx, cy, r = x + round(w * pos), y + h // 2, 20
        draw.ellipse([cx - r, cy - r, cx + r, cy + r], fill=(255, 255, 255), outline=TINTA, width=7)


def card_operadora(fonte, op, media, periodo, site):
    from PIL import Image, ImageDraw
    img = Image.new("RGB", (1200, 630), PAPEL)
    d = ImageDraw.Draw(img)
    d.text((72, 56), "Planômetro", font=fonte("bold", 34), fill=TINTA)
    d.text((72, 98), "Reclamações de planos de saúde na ANS", font=fonte("regular", 26), fill=TINTA2)
    y = 170
    for linha in quebrar(d, op["nome"] or "", fonte("bold", 58), 1056, 2):
        d.text((72, y), linha, font=fonte("bold", 58), fill=TINTA)
        y += 68
    y += 18
    numero = br(op["igr12"])
    d.text((72, y), numero, font=fonte("bold", 104), fill=TINTA)
    nx = 72 + d.textlength(numero, font=fonte("bold", 104)) + 24
    d.text((nx, y + 22), "reclamações por mês a cada 100 mil beneficiários", font=fonte("regular", 28), fill=TINTA2)
    meses = f", {op['meses12']} meses com dados" if op.get("meses12") and op["meses12"] < 12 else ""
    d.text((nx, y + 58), f"{periodo}{meses}. Média do setor: {br(media)}", font=fonte("regular", 28), fill=TINTA2)
    razao, rotulo = situacao(op["igr12"], media)
    pos = None if razao is None else max(0.02, min(0.98, razao / 2))
    termometro(d, 72, 500, 1056, 18, pos)
    d.text((72, 548), rotulo, font=fonte("bold", 30), fill=TINTA)
    texto_site = site.replace("https://", "")
    d.text((1128 - d.textlength(texto_site, font=fonte("regular", 26)), 552), texto_site, font=fonte("regular", 26), fill=TINTA2)
    return img


def card_inicio(fonte, meta, setor, site):
    from PIL import Image, ImageDraw
    img = Image.new("RGB", (1200, 630), PAPEL)
    d = ImageDraw.Draw(img)
    d.text((72, 56), "Planômetro", font=fonte("bold", 34), fill=TINTA)
    y = 150
    for linha in quebrar(d, "Como está o seu plano de saúde?", fonte("bold", 84), 1056, 2):
        d.text((72, y), linha, font=fonte("bold", 84), fill=TINTA)
        y += 96
    d.text((72, y + 20), f"Reclamações, nota da ANS e reajuste de {meta['total_operadoras']} operadoras.", font=fonte("regular", 32), fill=TINTA2)
    d.text((72, y + 62), "Só dado oficial e público.", font=fonte("regular", 32), fill=TINTA2)
    termometro(d, 72, 520, 1056, 18, None)
    texto_site = site.replace("https://", "")
    d.text((72, 562), texto_site, font=fonte("regular", 26), fill=TINTA2)
    return img


# ---------------------------------------------------------------- principal
MESES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"]


def mes(c):
    return f"{MESES[int(c[5:7]) - 1]}/{c[:4]}" if c else "—"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--public", default="public")
    ap.add_argument("--site", default=os.environ.get("SITE_URL", "https://planometro.vercel.app"))
    ap.add_argument("--cache", default="/tmp/planometro-fontes")
    args = ap.parse_args()
    pub, site = args.public, args.site.rstrip("/")

    dados = os.path.join(pub, "data")
    ops = json.load(open(os.path.join(dados, "operadoras.json"), encoding="utf-8"))
    setor = json.load(open(os.path.join(dados, "setor.json"), encoding="utf-8"))
    meta = json.load(open(os.path.join(dados, "meta.json"), encoding="utf-8"))
    template = open(os.path.join(pub, "index.html"), encoding="utf-8").read()
    media = setor.get("igr12")
    comp = mes(meta["igr"]["ultima_competencia"])
    j = meta["igr"]["janela12"]
    periodo = f"{mes(j[0])} a {mes(j[1])}"

    fonte = carregar_fontes(args.cache)
    if fonte is None:
        print("aviso: Pillow não instalado, páginas sem imagem de prévia própria", file=sys.stderr)
    os.makedirs(os.path.join(pub, "og"), exist_ok=True)
    if fonte:
        card_inicio(fonte, meta, setor, site).save(os.path.join(pub, "og", "inicio.png"), optimize=True)

    # página inicial com metadados completos
    open(os.path.join(pub, "index.html"), "w", encoding="utf-8").write(trocar_meta(template, meta_html(
        "Planômetro: como está o seu plano de saúde",
        f"Reclamações, nota da ANS e reajuste das {meta['total_operadoras']} operadoras de planos médicos do Brasil. Só dado oficial e público.",
        f"{site}/", f"{site}/og/inicio.png?v={meta['igr']['ultima_competencia']}")))

    urls = [f"{site}/", f"{site}/metodologia", f"{site}/sobre", f"{site}/como-reclamar", f"{site}/comparar", f"{site}/precos", f"{site}/perguntas"]
    for op in ops:
        r = op["r"]
        _, rotulo = situacao(op["igr12"], media)
        titulo = f"{op['nome']}: reclamações e nota na ANS | Planômetro"
        if op["igr12"] is not None:
            desc = (f"{br(op['igr12'])} reclamações por 100 mil beneficiários por mês (média do setor: {br(media)}). "
                    f"{rotulo}. Dados oficiais da ANS até {comp}.")
        else:
            desc = f"Reclamações, nota e reajuste da {op['nome']} com dados oficiais da ANS até {comp}."
        imagem = f"{site}/og/inicio.png?v={meta['igr']['ultima_competencia']}"
        if fonte:
            card_operadora(fonte, op, media, periodo, site).save(os.path.join(pub, "og", f"{r}.png"), optimize=True)
            imagem = f"{site}/og/{r}.png?v={meta['igr']['ultima_competencia']}"  # mês novo = endereço novo, o WhatsApp não reaproveita a imagem velha
        pasta = os.path.join(pub, "operadora", r)
        os.makedirs(pasta, exist_ok=True)
        open(os.path.join(pasta, "index.html"), "w", encoding="utf-8").write(
            trocar_meta(template, meta_html(titulo, desc, f"{site}/operadora/{r}", imagem)))
        urls.append(f"{site}/operadora/{r}")

    hoje = meta["gerado_em"][:10]
    with open(os.path.join(pub, "sitemap.xml"), "w", encoding="utf-8") as f:
        f.write('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n')
        for u in urls:
            f.write(f"  <url><loc>{u}</loc><lastmod>{hoje}</lastmod></url>\n")
        f.write("</urlset>\n")
    with open(os.path.join(pub, "robots.txt"), "w", encoding="utf-8") as f:
        f.write(f"User-agent: *\nAllow: /\nSitemap: {site}/sitemap.xml\n")
    print(f"{len(ops)} páginas de operadora geradas; imagens de prévia: {'sim' if fonte else 'não'}")


if __name__ == "__main__":
    main()
