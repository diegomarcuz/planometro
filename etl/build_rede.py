"""
Planômetro: rede hospitalar dos planos na cidade de São Paulo, por região.

Cruza três bases oficiais:
  - ANS: hospitais da rede de cada plano (produtos e prestadores hospitalares);
  - Ministério da Saúde: cadastro de estabelecimentos (CNES), para o nome fantasia
    e a localização de cada hospital;
  - Prefeitura de São Paulo (GeoSampa): limites dos 96 distritos, com a região
    (Centro, Leste, Norte, Oeste, Sul) a que cada um pertence.

O arquivo da ANS tem mais de 2 GB, então este script roda no robô mensal do
GitHub (não a cada deploy). O resultado vai para dados/rede/<município>.json,
que fica versionado no repositório e é copiado para o site no build.

Uso:  python etl/build_rede.py --precos public/data/precos/uf/SP.json [--cache .cache-rede] [--out dados/rede]
"""
from __future__ import annotations

import argparse
import csv
import io
import json
import os
import sys
import urllib.request
import zipfile
from datetime import datetime

csv.field_size_limit(10**9)
MUNICIPIO = 355030  # São Paulo (código IBGE de 6 dígitos, como na ANS)
FONTES_REDE = {
    "rede": "https://dadosabertos.ans.gov.br/FTP/PDA/produtos_e_prestadores_hospitalares/produtos_e_prestadores_hospitalares.zip",
    "cnes": "https://s3.sa-east-1.amazonaws.com/ckan.saude.gov.br/CNES/cnes_estabelecimentos_csv.zip",
    "distritos": ("http://wfs.geosampa.prefeitura.sp.gov.br/geoserver/geoportal/wfs?service=WFS&version=1.0.0"
                  "&request=GetFeature&typeName=geoportal:distrito_municipal&outputFormat=application/json&srsName=EPSG:4326"),
}


def baixar(url, destino):
    if not os.path.exists(destino):
        print(f"baixando {url}", file=sys.stderr)
        req = urllib.request.Request(url, headers={"User-Agent": "planometro/1.0 (dados abertos)"})
        with urllib.request.urlopen(req, timeout=1800) as r, open(destino + ".tmp", "wb") as f:
            while True:
                bloco = r.read(1 << 20)
                if not bloco:
                    break
                f.write(bloco)
        os.replace(destino + ".tmp", destino)
    return destino


# ---------------------------------------------------------------- ponto no polígono
def dentro_anel(x, y, anel):
    dentro = False
    j = len(anel) - 1
    for i in range(len(anel)):
        xi, yi = anel[i][0], anel[i][1]
        xj, yj = anel[j][0], anel[j][1]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi) + xi:
            dentro = not dentro
        j = i
    return dentro


def dentro_geometria(x, y, g):
    poligonos = [g["coordinates"]] if g["type"] == "Polygon" else g["coordinates"]
    for p in poligonos:
        if dentro_anel(x, y, p[0]) and not any(dentro_anel(x, y, buraco) for buraco in p[1:]):
            return True
    return False


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--precos", required=True, help="arquivo de preços da UF (para saber quais planos interessam)")
    ap.add_argument("--cache", default=".cache-rede")
    ap.add_argument("--out", default="dados/rede")
    a = ap.parse_args()
    os.makedirs(a.cache, exist_ok=True)

    planos_busca = {p[0] for p in json.load(open(a.precos, encoding="utf-8"))["planos"]}

    # 1. vínculos ativos plano-hospital na cidade
    vinc = {}   # (plano, cnes) -> [parcial?, urgência?]
    nome_ans = {}
    z = zipfile.ZipFile(baixar(FONTES_REDE["rede"], os.path.join(a.cache, "rede.zip")))
    membro = next(n for n in z.namelist() if n.endswith("_SP.csv"))
    with z.open(membro) as bruto:
        for r in csv.DictReader(io.TextIOWrapper(bruto, encoding="latin1", newline=""), delimiter=";"):
            if r["CD_MUNICIPIO"] != str(MUNICIPIO) or r["DT_VINCULO_FIM"].strip():
                continue
            pid = r["ID_PLANO"].strip()
            if pid not in planos_busca:
                continue
            cnes = r["CD_CNES"].strip()
            if not cnes.isdigit():
                continue
            chave = (pid, int(cnes))
            parcial = r["DE_DISPONIBILIDADE"].strip().lower() != "total"
            urg = r["LG_URGENCIA_EMERGENCIA"].strip() == "1"
            atual = vinc.get(chave)
            vinc[chave] = [parcial and (atual[0] if atual else True), urg or (atual[1] if atual else False)]
            nome_ans[int(cnes)] = r["NM_ESTABELECIMENTO_SAUDE"].strip()
    print(f"vínculos ativos: {len(vinc)}; hospitais: {len(nome_ans)}", file=sys.stderr)

    # 2. nome fantasia e coordenadas no CNES
    cad = {}
    z = zipfile.ZipFile(baixar(FONTES_REDE["cnes"], os.path.join(a.cache, "cnes.zip")))
    with z.open(z.namelist()[0]) as bruto:
        for r in csv.DictReader(io.TextIOWrapper(bruto, encoding="latin1", newline=""), delimiter=";"):
            try:
                c = int(r["CO_CNES"])
            except ValueError:
                continue
            if c in nome_ans:
                try:
                    lat, lon = float(r["NU_LATITUDE"]), float(r["NU_LONGITUDE"])
                except ValueError:
                    lat = lon = None
                cad[c] = {"fantasia": r["NO_FANTASIA"].strip(), "lat": lat, "lon": lon}

    # 3. distrito e região de cada hospital
    distritos = json.load(open(baixar(FONTES_REDE["distritos"], os.path.join(a.cache, "distritos.json")), encoding="utf-8"))["features"]
    urgencia = {c for (_, c), v in vinc.items() if v[1]}
    hospitais, indice, sem_local = [], {}, 0
    for c in sorted(nome_ans):
        info = cad.get(c, {})
        distrito = regiao = None
        if info.get("lat") and info.get("lon"):
            for f in distritos:
                if dentro_geometria(info["lon"], info["lat"], f["geometry"]):
                    distrito = f["properties"]["nm_distrito_municipal"]
                    regiao = f["properties"]["nm_regiao_05"]
                    break
        if regiao is None:
            sem_local += 1
        indice[c] = len(hospitais)
        hospitais.append([c, info.get("fantasia") or nome_ans[c], distrito, regiao, 1 if c in urgencia else 0])
    print(f"hospitais sem região identificada: {sem_local}", file=sys.stderr)

    planos = {}
    for (pid, c), (parcial, _) in vinc.items():
        i = indice[c] + 1
        planos.setdefault(pid, []).append(-i if parcial else i)  # negativo = atendimento parcial
    for v in planos.values():
        v.sort(key=abs)

    os.makedirs(a.out, exist_ok=True)
    regioes = sorted({h[3] for h in hospitais if h[3]})
    with open(os.path.join(a.out, f"{MUNICIPIO}.json"), "w", encoding="utf-8") as f:
        json.dump({"municipio": MUNICIPIO, "gerado_em": datetime.now().isoformat(timespec="seconds"),
                   "fontes": FONTES_REDE, "regioes": regioes,
                   "campos_hospital": ["cnes", "nome", "distrito", "regiao", "urgencia"],
                   "hospitais": hospitais, "planos": planos},
                  f, ensure_ascii=False, separators=(",", ":"))
    print(f"ok: {len(planos)} planos, {len(hospitais)} hospitais, regiões {regioes}", file=sys.stderr)


if __name__ == "__main__":
    main()
