"""
Planômetro: busca de planos pelo preço.

Cruza três bases abertas da ANS:
  - valor comercial da mensalidade por faixa etária (nota técnica de registro do plano, NTRP);
  - características dos planos (nome, operadora, contratação, cobertura...);
  - área de comercialização (municípios onde o plano é vendido).

Gera em public/data/precos/:
  municipios.json   lista de municípios [código, nome, UF]
  uf/<UF>.json      planos vendidos em algum município da UF, com os 10 preços

Regras:
  - Só planos ATIVOS (em comercialização), médico-hospitalares, com mensalidade
    preestabelecida e com nota técnica publicada. Autogestão fica de fora
    (é fechada para funcionários/associados de uma organização).
  - De cada plano usa a nota técnica mais recente. O preço é o que a operadora
    registrou na ANS; não é estimado nem corrigido.

Uso:  python etl/build_precos.py [--out public/data] [--cache .cache]
"""
from __future__ import annotations

import argparse
import csv
import io
import json
import os
import sys
import zipfile
from array import array
from collections import defaultdict
from datetime import datetime

sys.path.insert(0, os.path.dirname(__file__))
from build_data import BASE, baixar  # noqa: E402

FONTES_PRECO = {
    "vcm": f"{BASE}/nota_tecnica_ntrp_vcm_faixa_etaria/nota_tecnica_vcm_faixa_etaria.zip",
    "planos": f"{BASE}/caracteristicas_produtos_saude_suplementar-008/pda-008-caracteristicas_produtos_saude_suplementar.csv",
    "area": f"{BASE}/area_comercializacao_planos_ntrp/pda_area_comer_plano_ntrp.csv",
}
FAIXAS = ["00 a 18 anos", "19 a 23 anos", "24 a 28 anos", "29 a 33 anos", "34 a 38 anos",
          "39 a 43 anos", "44 a 48 anos", "49 a 53 anos", "54 a 58 anos", "59 anos ou mais"]
CONTRATACAO = {"Individual ou familiar": "I", "Coletivo por adesão": "A", "Coletivo empresarial": "E"}
URL_REDE = "https://github.com/diegomarcuz/planometro/releases/download/rede-atual/rede.tar.gz"
csv.field_size_limit(10**9)


def baixar_para(url, destino):
    import urllib.request
    req = urllib.request.Request(url, headers={"User-Agent": "planometro/1.0"})
    with urllib.request.urlopen(req, timeout=600) as r, open(destino, "wb") as f:
        while True:
            bloco = r.read(1 << 20)
            if not bloco:
                break
            f.write(bloco)


def reg6(v):
    v = "".join(ch for ch in str(v or "") if ch.isdigit())
    return v.zfill(6) if v else ""


def ler_planos(caminho):
    """Planos ativos que entram na busca, por ID_PLANO."""
    planos = {}
    descartes = defaultdict(int)
    with open(caminho, encoding="utf-8", newline="") as f:
        for r in csv.DictReader(f, delimiter=";"):
            if r["SITUACAO_PLANO"] != "Ativo":
                continue
            motivo = None
            if r["COBERTURA"] != "Médico-hospitalar":
                motivo = "odontologico"
            elif r["GR_MODALIDADE"] == "Autogestão":
                motivo = "autogestao"
            elif r["TIPO_FINANCIAMENTO"] != "Preestabelecido":
                motivo = "pos_estabelecido_ou_misto"
            elif r["CONTRATACAO"] not in CONTRATACAO:
                motivo = "contratacao_desconhecida"
            if motivo:
                descartes[motivo] += 1
                continue
            planos[r["ID_PLANO"]] = {
                "nome": r["NM_PLANO"].strip(),
                "cod": r["CD_PLANO"].strip(),
                "r": reg6(r["REGISTRO_OPERADORA"]),
                "razao": r["RAZAO_SOCIAL"].strip(),
                "t": CONTRATACAO[r["CONTRATACAO"]],
                "seg": r["SGMT_ASSISTENCIAL"].strip(),
                "grupo": r["GR_SGMT_ASSISTENCIAL"].strip(),
                "acom": r["ACOMODACAO_HOSPITALAR"].strip(),
                "fator": r["FATOR_MODERADOR"].strip(),
                "abr": r["ABRANGENCIA_COBERTURA"].strip(),
            }
    return planos, dict(descartes)


def ler_vcm(caminho, ids):
    """Para cada plano, os 10 valores da nota técnica mais recente."""
    melhor = {}   # id -> (data, cd_nota)
    valores = defaultdict(dict)  # (id, cd_nota) -> {faixa: valor}
    with zipfile.ZipFile(caminho) as z:
        for nome in sorted(z.namelist()):
            if not nome.lower().endswith(".csv"):
                continue
            with z.open(nome) as bruto:
                for r in csv.DictReader(io.TextIOWrapper(bruto, encoding="latin1", newline=""), delimiter=";"):
                    pid = r["ID_PLANO"]
                    if pid not in ids:
                        continue
                    data = datetime.strptime(r["DT_NTRP"], "%d/%m/%Y").date()
                    nota = int(r["CD_NOTA"])
                    chave = (data, nota)
                    if pid not in melhor or chave > melhor[pid]:
                        melhor[pid] = chave
                    if chave == melhor[pid]:
                        v = r["VL_COMERCIAL_MENSALIDADE"].strip()
                        valores[(pid, nota)][r["FAIXA_ETARIA"].strip()] = float(v) if v else None
    saida = {}
    incompletos = 0
    for pid, (data, nota) in melhor.items():
        fx = valores[(pid, nota)]
        precos = [fx.get(f) for f in FAIXAS]
        if any(p is None or p <= 0 for p in precos):
            incompletos += 1
            continue
        saida[pid] = {"data": data.isoformat(), "precos": [round(p * 100) for p in precos]}  # centavos
    return saida, incompletos


def ler_area(caminho, ids):
    """Municípios de venda de cada plano, e o cadastro de municípios."""
    por_plano = defaultdict(lambda: defaultdict(lambda: array("i")))  # id -> uf -> [municípios]
    municipios = {}
    with open(caminho, encoding="utf-8", errors="replace", newline="") as f:
        for r in csv.DictReader(f, delimiter=";"):
            cod = r["CD_MUNICIPIO"].strip()
            uf = r["SG_UF"].strip()
            if not cod.isdigit() or len(uf) != 2:
                continue
            municipios.setdefault(int(cod), (r["NM_MUNICIPIO_X"].strip(), uf))
            pid = r["ID_PLANO"]
            if pid in ids:
                por_plano[pid][uf].append(int(cod))
    return por_plano, municipios


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="public/data")
    ap.add_argument("--cache", default=".cache")
    a = ap.parse_args()

    planos, descartes = ler_planos(baixar(FONTES_PRECO["planos"], a.cache))
    print(f"planos ativos na busca: {len(planos)}; fora: {descartes}", file=sys.stderr)
    vcm, incompletos = ler_vcm(baixar(FONTES_PRECO["vcm"], a.cache), set(planos))
    print(f"com nota técnica completa: {len(vcm)}; incompletos: {incompletos}", file=sys.stderr)
    area, municipios = ler_area(baixar(FONTES_PRECO["area"], a.cache), set(vcm))
    print(f"com área de venda: {len(area)}; municípios: {len(municipios)}", file=sys.stderr)

    # nome da operadora como está na nossa lista (IGR/cadop); se não estiver, a razão social do cadastro do plano
    nomes_op = {}
    try:
        for o in json.load(open(os.path.join(a.out, "operadoras.json"), encoding="utf-8")):
            nomes_op[o["r"]] = o["nome"]
    except FileNotFoundError:
        pass

    total_uf = defaultdict(int)
    for _, uf in municipios.values():
        total_uf[uf] += 1

    pasta = os.path.join(a.out, "precos", "uf")
    os.makedirs(pasta, exist_ok=True)
    por_uf = defaultdict(list)
    for pid, ufs in area.items():
        p, v = planos[pid], vcm[pid]
        base = [pid, p["nome"], p["cod"], p["r"], p["t"], p["seg"], p["grupo"], p["acom"], p["fator"], p["abr"], v["data"], v["precos"]]
        for uf, lista in ufs.items():
            por_uf[uf].append((base, tuple(sorted(set(lista)))))

    for uf, itens in por_uf.items():
        # muitos planos da mesma operadora são vendidos no mesmo conjunto de cidades:
        # cada conjunto é gravado uma vez e o plano aponta para ele (-1 = toda a UF)
        areas, indice, lista = [], {}, []
        for base, mun in itens:
            if len(mun) >= total_uf[uf]:
                ref = -1
            else:
                if mun not in indice:
                    indice[mun] = len(areas)
                    areas.append(list(mun))
                ref = indice[mun]
            lista.append(base + [ref])
        lista.sort(key=lambda x: x[11][3])
        ops = {x[3]: nomes_op.get(x[3]) or planos[x[0]]["razao"] for x in lista}
        with open(os.path.join(pasta, f"{uf}.json"), "w", encoding="utf-8") as f:
            json.dump({"uf": uf, "faixas": FAIXAS,
                       "campos": ["id", "nome", "codigo", "registro", "contratacao", "segmentacao", "grupo",
                                  "acomodacao", "fator_moderador", "abrangencia", "data_nota", "precos_centavos", "area"],
                       "operadoras": ops, "areas": areas, "planos": lista}, f, ensure_ascii=False, separators=(",", ":"))

    # quantos planos são vendidos em cada município (ordena a busca de cidades: as maiores primeiro)
    qtd = defaultdict(int)
    for ufs in area.values():
        for lista in ufs.values():
            for m in set(lista):
                qtd[m] += 1
    with open(os.path.join(a.out, "precos", "municipios.json"), "w", encoding="utf-8") as f:
        json.dump(sorted([[c, n, u, qtd[c]] for c, (n, u) in municipios.items()], key=lambda x: (x[2], x[1])),
                  f, ensure_ascii=False, separators=(",", ":"))

    # rede hospitalar: gerada pelo robô mensal (arquivo da ANS com mais de 2 GB) e
    # publicada no Release "rede-atual"; aqui só baixamos e abrimos
    destino = os.path.join(a.out, "precos", "rede")
    try:
        import tarfile
        caminho = os.path.join(a.cache, "rede.tar.gz")
        if os.path.exists(caminho):
            os.remove(caminho)
        baixar_para(URL_REDE, caminho)
        os.makedirs(destino, exist_ok=True)
        with tarfile.open(caminho) as t:
            for m in t.getmembers():
                if m.isfile() and m.name.endswith(".json") and "/" not in m.name.strip("./"):
                    with t.extractfile(m) as src, open(os.path.join(destino, os.path.basename(m.name)), "wb") as dst:
                        dst.write(src.read())
        print(f"rede hospitalar: {len(os.listdir(destino))} municípios", file=sys.stderr)
    except Exception as e:  # sem rede o site funciona, só sem o filtro de hospital
        print(f"AVISO: rede hospitalar indisponível ({e})", file=sys.stderr)

    meta = {"gerado_em": datetime.now().isoformat(timespec="seconds"), "planos": len(area),
            "fora": descartes, "sem_nota_completa": incompletos, "faixas": FAIXAS,
            "fontes": FONTES_PRECO}
    with open(os.path.join(a.out, "precos", "meta.json"), "w", encoding="utf-8") as f:
        json.dump(meta, f, ensure_ascii=False, indent=1)
    print(f"ok: {len(area)} planos em {len(por_uf)} UFs", file=sys.stderr)


if __name__ == "__main__":
    main()
