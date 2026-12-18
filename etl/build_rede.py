"""
Planômetro: rede hospitalar dos planos, por município.

Cruza duas bases oficiais:
  - ANS: hospitais da rede de cada plano (produtos e prestadores hospitalares);
  - Ministério da Saúde: cadastro de estabelecimentos (CNES), para o nome fantasia
    e o bairro de cada hospital.

Não usamos a latitude/longitude do CNES: em vários hospitais ela está errada
(ex.: InCor cairia na Zona Leste). O bairro do endereço cadastrado é usado como está.

O arquivo da ANS tem mais de 2 GB, então este script roda no robô mensal do
GitHub (não a cada deploy). O resultado (um JSON por município) é compactado e
publicado no Release "rede-atual" do repositório; o build do site baixa de lá.

Uso:  python etl/build_rede.py --precos public/data/precos/uf [--cache .cache-rede] [--out /tmp/rede-saida]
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
FONTES_REDE = {
    "rede": "https://dadosabertos.ans.gov.br/FTP/PDA/produtos_e_prestadores_hospitalares/produtos_e_prestadores_hospitalares.zip",
    "cnes": "https://s3.sa-east-1.amazonaws.com/ckan.saude.gov.br/CNES/cnes_estabelecimentos_csv.zip",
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


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--precos", required=True, help="pasta com os arquivos de preços por UF (precos/uf)")
    ap.add_argument("--cache", default=".cache-rede")
    ap.add_argument("--out", default="/tmp/rede-saida")
    a = ap.parse_args()
    os.makedirs(a.cache, exist_ok=True)
    os.makedirs(a.out, exist_ok=True)

    # planos que estão na busca por preço (os únicos que interessam)
    planos_busca = set()
    for nome in os.listdir(a.precos):
        planos_busca.update(p[0] for p in json.load(open(os.path.join(a.precos, nome), encoding="utf-8"))["planos"])

    # nome fantasia e bairro de todos os estabelecimentos do CNES
    cad = {}
    z = zipfile.ZipFile(baixar(FONTES_REDE["cnes"], os.path.join(a.cache, "cnes.zip")))
    with z.open(z.namelist()[0]) as bruto:
        for r in csv.DictReader(io.TextIOWrapper(bruto, encoding="latin1", newline=""), delimiter=";"):
            try:
                cad[int(r["CO_CNES"])] = (r["NO_FANTASIA"].strip(), r["NO_BAIRRO"].strip())
            except ValueError:
                continue

    z = zipfile.ZipFile(baixar(FONTES_REDE["rede"], os.path.join(a.cache, "rede.zip")))
    total_mun = total_vinc = 0
    for membro in sorted(n for n in z.namelist() if n.lower().endswith(".csv")):
        # vínculos ativos plano-hospital, agrupados por município (cada UF num arquivo)
        por_mun = {}
        nome_ans = {}
        with z.open(membro) as bruto:
            for r in csv.DictReader(io.TextIOWrapper(bruto, encoding="latin1", newline=""), delimiter=";"):
                if r["DT_VINCULO_FIM"].strip():
                    continue
                pid = r["ID_PLANO"].strip()
                if pid not in planos_busca:
                    continue
                cnes, mun = r["CD_CNES"].strip(), r["CD_MUNICIPIO"].strip()
                if not cnes.isdigit() or not mun.isdigit():
                    continue
                c = int(cnes)
                vinc = por_mun.setdefault(int(mun), {})
                parcial = r["DE_DISPONIBILIDADE"].strip().lower() != "total"
                urg = r["LG_URGENCIA_EMERGENCIA"].strip() == "1"
                atual = vinc.get((pid, c))
                vinc[(pid, c)] = (parcial and (atual[0] if atual else True), urg or (atual[1] if atual else False))
                nome_ans[c] = r["NM_ESTABELECIMENTO_SAUDE"].strip()

        for mun, vinc in por_mun.items():
            nomes = {c: (cad.get(c, ("", ""))[0] or nome_ans[c]) for (_, c) in vinc}
            urgencia = {c for (_, c), v in vinc.items() if v[1]}
            hospitais, indice = [], {}
            for c in sorted(nomes, key=lambda c: nomes[c]):
                indice[c] = len(hospitais)
                hospitais.append([c, nomes[c], cad.get(c, ("", ""))[1] or None, 1 if c in urgencia else 0])
            planos = {}
            for (pid, c), (parcial, _) in vinc.items():
                i = indice[c] + 1
                planos.setdefault(pid, []).append(-i if parcial else i)  # negativo = atendimento parcial
            for v in planos.values():
                v.sort(key=abs)
            with open(os.path.join(a.out, f"{mun}.json"), "w", encoding="utf-8") as f:
                json.dump({"municipio": mun, "gerado_em": datetime.now().isoformat(timespec="seconds"),
                           "fontes": FONTES_REDE, "campos_hospital": ["cnes", "nome", "bairro", "urgencia"],
                           "hospitais": hospitais, "planos": planos},
                          f, ensure_ascii=False, separators=(",", ":"))
            total_mun += 1
            total_vinc += len(vinc)
        print(f"{membro}: {len(por_mun)} municípios", file=sys.stderr)
    print(f"ok: {total_mun} municípios, {total_vinc} vínculos", file=sys.stderr)


if __name__ == "__main__":
    main()
